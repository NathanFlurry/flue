import { D as toHttpResponse, E as parseJsonBody, n as InvalidRequestError, u as RunStoreUnavailableError } from "./errors-BgJQChy2.mjs";
import { C as DirectAgentPayloadSchema, a as isBufferedRunEvent, f as clampLimit, l as ensureFlueSchemaVersion, o as isStreamExcludedEvent } from "./run-store-JMdzJZmu.mjs";
import * as v from "valibot";
import { ulid } from "ulidx";
//#region src/runtime/event-stream-store.ts
/**
* Durable event stream store — async interface and SQLite implementation.
*
* Stores append-only JSON event streams. Each stream is identified by a path
* (e.g. `agents/my-agent/instance-1` or `runs/run_01JX...`). Events get
* monotonically increasing integer offsets formatted as `<readSeq>_<seq>` —
* two 16-digit zero-padded integers separated by an underscore, matching the
* DS reference server's offset format. The first component is always `0`
* (Flue has no file segments); the second is the sequence number.
*
* The interface is fully async (returns Promises) so that adapters backed by
* async databases (Postgres, MongoDB, etc.) can implement it naturally. The
* only exception is {@link EventStreamStore.subscribe}, which is an in-memory
* listener registration and stays synchronous.
*/
const COMPONENT_PAD = 16;
const ZERO_COMPONENT = "0".repeat(COMPONENT_PAD);
/**
* Format an integer sequence number as a DS-compatible offset string.
*
* Produces `<readSeq>_<seq>` with both components zero-padded to 16 digits,
* matching the DS reference server's offset format. The first component is
* always `0` (Flue uses integer sequences, not segmented files).
*/
function formatOffset(seq) {
	if (seq === -1) return "-1";
	return `${ZERO_COMPONENT}_${String(seq).padStart(COMPONENT_PAD, "0")}`;
}
/**
* Parse a DS offset string back to an integer sequence number.
* Accepts the `<readSeq>_<seq>` format and extracts the second component.
* Returns -1 for the sentinel `"-1"`. Throws on any other format.
*/
function parseOffset(offset) {
	if (offset === "-1") return -1;
	const sequence = /^\d+_(\d+)$/.exec(offset)?.[1];
	if (!sequence) throw new Error(`[flue] Invalid stream offset: "${offset}".`);
	return parseInt(sequence, 10);
}
function agentStreamPath(agentName, instanceId) {
	return `agents/${agentName}/${instanceId}`;
}
function runStreamPath(runId) {
	return `runs/${runId}`;
}
const CREATE_STREAMS_TABLE = `
CREATE TABLE IF NOT EXISTS flue_event_streams (
  path         TEXT PRIMARY KEY,
  next_offset  INTEGER NOT NULL DEFAULT 0,
  closed       INTEGER NOT NULL DEFAULT 0
)`;
const CREATE_ENTRIES_TABLE = `
CREATE TABLE IF NOT EXISTS flue_event_stream_entries (
  path    TEXT NOT NULL,
  seq     INTEGER NOT NULL,
  data    TEXT NOT NULL,
  PRIMARY KEY (path, seq)
)`;
const DEFAULT_READ_LIMIT = 100;
const MAX_READ_LIMIT = 1e3;
/**
* SQLite-backed {@link EventStreamStore}.
*
* Works with both `node:sqlite` (via the {@link SqlStorage} adapter) and
* Cloudflare DO SQLite. Tables are created in the constructor — no separate
* migration step required. The constructor stamps a fresh database with the
* current schema version and throws when the database records an unknown or
* newer version.
*
* All methods are `async` to satisfy the interface contract but resolve
* synchronously since SQLite operations are synchronous.
*/
var SqliteEventStreamStore = class {
	sql;
	listeners = /* @__PURE__ */ new Map();
	constructor(sql) {
		this.sql = sql;
		ensureFlueSchemaVersion(sql);
		sql.exec(CREATE_STREAMS_TABLE);
		sql.exec(CREATE_ENTRIES_TABLE);
	}
	async createStream(path) {
		this.sql.exec(`INSERT OR IGNORE INTO flue_event_streams (path) VALUES (?)`, path);
	}
	async appendEvent(path, event) {
		const data = JSON.stringify(event);
		const updated = this.sql.exec(`UPDATE flue_event_streams
				 SET next_offset = next_offset + 1
				 WHERE path = ? AND closed = 0
				 RETURNING next_offset`, path).toArray();
		if (updated.length === 0) {
			if (!await this.getStreamMeta(path)) throw new Error(`[flue] Event stream "${path}" does not exist.`);
			throw new Error(`[flue] Event stream "${path}" is closed.`);
		}
		const [updatedRow] = updated;
		if (!updatedRow) throw new Error(`[flue] Event stream "${path}" could not be updated.`);
		const offset = updatedRow.next_offset - 1;
		this.sql.exec(`INSERT INTO flue_event_stream_entries (path, seq, data) VALUES (?, ?, ?)`, path, offset, data);
		this.notifyListeners(path);
		return formatOffset(offset);
	}
	async readEvents(path, opts) {
		const meta = await this.getStreamMeta(path);
		if (!meta) return {
			events: [],
			nextOffset: formatOffset(-1),
			upToDate: true,
			closed: false
		};
		const rawOffset = opts?.offset ?? "-1";
		const limit = clampLimit(opts?.limit, 100, MAX_READ_LIMIT);
		let startAfter;
		if (rawOffset === "-1") startAfter = -1;
		else if (rawOffset === "now") return {
			events: [],
			nextOffset: meta.nextOffset,
			upToDate: true,
			closed: meta.closed
		};
		else startAfter = parseOffset(rawOffset);
		const rows = this.sql.exec(`SELECT seq, data FROM flue_event_stream_entries
					 WHERE path = ? AND seq > ?
					 ORDER BY seq ASC
					 LIMIT ?`, path, startAfter, limit + 1).toArray();
		const page = rows.slice(0, limit);
		const events = page.map((row) => ({
			data: JSON.parse(row.data),
			offset: formatOffset(row.seq)
		}));
		const lastRow = page.at(-1);
		const lastSeq = lastRow ? lastRow.seq : -1;
		const upToDate = rows.length <= limit;
		return {
			events,
			nextOffset: events.length > 0 ? formatOffset(lastSeq) : formatOffset(startAfter),
			upToDate,
			closed: meta.closed
		};
	}
	async closeStream(path) {
		this.sql.exec(`UPDATE flue_event_streams SET closed = 1 WHERE path = ?`, path);
		this.notifyListeners(path);
	}
	async getStreamMeta(path) {
		const [row] = this.sql.exec(`SELECT next_offset, closed FROM flue_event_streams WHERE path = ?`, path).toArray();
		if (!row) return null;
		const writeHead = row.next_offset;
		return {
			nextOffset: formatOffset(writeHead - 1),
			closed: row.closed === 1
		};
	}
	subscribe(path, listener) {
		let bucket = this.listeners.get(path);
		if (!bucket) {
			bucket = /* @__PURE__ */ new Set();
			this.listeners.set(path, bucket);
		}
		bucket.add(listener);
		const subscribedBucket = bucket;
		return () => {
			subscribedBucket.delete(listener);
			if (subscribedBucket.size === 0) this.listeners.delete(path);
		};
	}
	notifyListeners(path) {
		const bucket = this.listeners.get(path);
		if (bucket) for (const listener of [...bucket]) try {
			listener();
		} catch {}
	}
};
//#endregion
//#region src/runtime/ids.ts
/**
* Workflow run ids are opaque: nothing may parse structure out of them. The
* owning workflow is resolved through the run registry (`runId` →
* `workflowName`).
*/
function generateWorkflowRunId() {
	return `run_${ulid()}`;
}
function generateSessionAffinityKey() {
	return `aff_${ulid()}`;
}
function generateOperationId() {
	return `op_${ulid()}`;
}
function generateTurnId() {
	return `turn_${ulid()}`;
}
//#endregion
//#region src/runtime/handle-agent.ts
/** Shared per-agent HTTP dispatcher for the Node and Cloudflare targets. */
function assertAgentDispatchAdmissionInput(input) {
	if (!isDispatchInput(input)) throw new Error("[flue] Internal dispatch admission received an invalid payload.");
}
function isDispatchInput(value) {
	if (!value || typeof value !== "object") return false;
	const input = value;
	return typeof input.dispatchId === "string" && input.dispatchId.trim() !== "" && typeof input.agent === "string" && input.agent.trim() !== "" && typeof input.id === "string" && input.id.trim() !== "" && input.input !== void 0 && typeof input.acceptedAt === "string" && input.acceptedAt.trim() !== "";
}
function parseDirectAgentPayload(payload) {
	const parsed = v.safeParse(DirectAgentPayloadSchema, payload);
	if (parsed.success) return parsed.output;
	throw new InvalidRequestError({ reason: parsed.issues.find((issue) => issue.type === "max_length")?.message ?? "Direct agent requests must use JSON object body { \"message\": string, \"images\"?: image[] }." });
}
/**
* Derive the absolute DS stream URL advertised in invocation responses from
* the incoming request URL (query stripped). Agent prompts stream at the
* request URL itself; workflow runs stream at the sibling `/runs/:runId`
* route under the same mount prefix as the admitting `/workflows/:name`
* route.
*/
function invocationStreamUrl(request, runId) {
	const url = new URL(request.url);
	url.search = "";
	if (runId !== void 0) {
		const index = url.pathname.lastIndexOf("/workflows/");
		url.pathname = `${index > 0 ? url.pathname.slice(0, index) : ""}/runs/${encodeURIComponent(runId)}`;
	}
	return url.toString();
}
/**
* Build the 202 admission response shared by agent and workflow invocation.
* The stream coordinates are mirrored as `Location` and `Stream-Next-Offset`
* headers, matching the Durable Streams stream-creation convention.
*/
function admissionResponse(body, streamUrl, offset) {
	return new Response(JSON.stringify(body), {
		status: 202,
		headers: {
			"content-type": "application/json",
			Location: streamUrl,
			"Stream-Next-Offset": offset
		}
	});
}
/**
* Handle one attached `/agents/:name/:id` prompt interaction.
*
* Returns accepted stream coordinates by default, or a synchronous JSON
* result when `?wait=result` is requested. Events are available via the DS
* stream read endpoint (GET on the same URL).
*/
async function handleAgentRequest(opts) {
	const { request, id } = opts;
	try {
		const payload = parseDirectAgentPayload(await parseJsonBody(request));
		const directOptions = {
			payload,
			admitAttachedSubmission: opts.admitAttachedSubmission
		};
		const streamUrl = invocationStreamUrl(request);
		const streamPath = agentStreamPath(opts.agentName, id);
		const offset = (await opts.eventStreamStore.getStreamMeta(streamPath))?.nextOffset ?? "-1";
		if (new URL(request.url).searchParams.get("wait") === "result") return runDirectSyncMode(directOptions, streamUrl, offset);
		return admissionResponse({
			streamUrl,
			offset,
			submissionId: (await opts.admitAttachedSubmission(payload, void 0, false)).submissionId
		}, streamUrl, offset);
	} catch (err) {
		return toHttpResponse(err);
	}
}
async function handleWorkflowRequest(opts) {
	const { request, workflowName, handler, createContext, runStore, eventStreamStore } = opts;
	const startWorkflowAdmission = opts.startWorkflowAdmission ?? defaultStartWorkflowAdmission;
	const runId = opts.runId ?? generateWorkflowRunId();
	try {
		const payload = await parseJsonBody(request);
		const wait = new URL(request.url).searchParams.get("wait");
		const execution = await prepareWorkflowExecution({
			workflowName,
			id: runId,
			runId,
			handler,
			payload,
			request,
			createContext,
			startWorkflowAdmission,
			runStore,
			eventStreamStore
		});
		if (wait === "result") return await runSyncMode(execution);
		return await runWorkflowAdmissionMode(execution);
	} catch (err) {
		return toHttpResponse(err);
	}
}
async function prepareWorkflowExecution(opts) {
	const { workflowName, id, runId, handler, payload, request, createContext, startWorkflowAdmission, runStore, eventStreamStore } = opts;
	if (!runStore) throw new RunStoreUnavailableError();
	const lifecycle = await createWorkflowRunLifecycle({
		workflowName,
		id,
		runId,
		payload,
		request,
		createContext,
		runStore,
		eventStreamStore,
		requirePersistedAdmission: true
	});
	const offset = (await eventStreamStore.getStreamMeta(runStreamPath(runId)))?.nextOffset ?? "-1";
	return {
		runId,
		streamUrl: invocationStreamUrl(request, runId),
		offset,
		runStore,
		lifecycle,
		startWorkflowAdmission,
		handler
	};
}
function startWorkflowExecution(execution) {
	if (execution.completion) return execution.completion;
	const { runId, lifecycle, handler, startWorkflowAdmission } = execution;
	let didRun = false;
	const run = async () => {
		didRun = true;
		return await withWorkflowRunLifecycle(lifecycle, async () => {
			return await handler(lifecycle.ctx);
		});
	};
	let scheduled;
	try {
		scheduled = startWorkflowAdmission(runId, run);
	} catch (error) {
		execution.completion = emitRunEnd(lifecycle, {
			isError: true,
			error
		}).then(() => Promise.reject(error));
		execution.completion.catch(() => void 0);
		throw error;
	}
	execution.completion = scheduled.catch(async (error) => {
		if (!didRun) await emitRunEnd(lifecycle, {
			isError: true,
			error
		});
		throw error;
	});
	return execution.completion;
}
async function runWorkflowAdmissionMode(execution) {
	try {
		startWorkflowExecution(execution);
	} catch (error) {
		await execution.completion?.catch(() => void 0);
		throw error;
	}
	execution.completion?.catch((error) => {
		console.error("[flue] Workflow run failed:", execution.runId, error);
	});
	return admissionResponse({
		runId: execution.runId,
		streamUrl: execution.streamUrl,
		offset: execution.offset
	}, execution.streamUrl, execution.offset);
}
async function failRecoveredRun(opts) {
	const events = await readRecoveryEvents(opts);
	const terminalEvent = findTerminalRunEvent(events);
	const run = await opts.runStore?.getRun(opts.runId);
	if (terminalEvent || run && run.status !== "active") {
		await reconcileTerminalRun(opts, run, terminalEvent);
		return;
	}
	const meta = await opts.eventStreamStore.getStreamMeta(runStreamPath(opts.runId));
	const initialEventIndex = meta ? parseOffset(meta.nextOffset) + 1 : 0;
	const startedAt = run?.startedAt ?? (/* @__PURE__ */ new Date()).toISOString();
	const startedAtMs = Date.parse(startedAt);
	const startEvent = events.find((event) => event.type === "run_start");
	const payload = run?.payload !== void 0 ? run.payload : startEvent?.payload;
	if (!run) await safeRunStore("createRun(recovery)", () => opts.runStore?.createRun({
		runId: opts.runId,
		workflowName: opts.workflowName,
		startedAt,
		payload
	}));
	await opts.eventStreamStore.createStream(runStreamPath(opts.runId));
	const lifecycle = {
		...opts,
		payload,
		ctx: opts.createContext(opts.id, opts.runId, payload, opts.request, initialEventIndex),
		startedAt,
		startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : Date.now()
	};
	const flushFanout = subscribeRunFanout(lifecycle);
	emitRunResume(lifecycle);
	await flushFanout();
	await emitRunEnd(lifecycle, {
		isError: true,
		error: opts.error
	});
}
async function readRecoveryEvents(opts) {
	const streamPath = runStreamPath(opts.runId);
	const events = [];
	let offset = "-1";
	while (true) {
		const result = await opts.eventStreamStore.readEvents(streamPath, { offset });
		for (const e of result.events) events.push(e.data);
		if (result.upToDate || result.events.length === 0) break;
		offset = result.nextOffset;
	}
	return events;
}
async function reconcileTerminalRun(opts, run, terminalEvent) {
	const isError = terminalEvent?.isError ?? run?.isError ?? false;
	const result = terminalEvent?.result !== void 0 ? terminalEvent.result : run?.result;
	const error = terminalEvent?.error !== void 0 ? terminalEvent.error : run?.error;
	const endedAt = terminalEvent?.timestamp ?? run?.endedAt ?? (/* @__PURE__ */ new Date()).toISOString();
	const durationMs = terminalEvent?.durationMs ?? run?.durationMs ?? 0;
	if (terminalEvent && !run) await safeRunStore("createRun(recovery)", () => opts.runStore?.createRun({
		runId: opts.runId,
		workflowName: opts.workflowName,
		startedAt: endedAt,
		payload: void 0
	}));
	if (terminalEvent && (!run || run.status === "active")) await opts.runStore?.endRun({
		runId: opts.runId,
		endedAt,
		isError,
		durationMs,
		result,
		error
	});
	await opts.eventStreamStore.closeStream(runStreamPath(opts.runId));
}
function findTerminalRunEvent(events) {
	return [...events].reverse().find((event) => event.type === "run_end");
}
async function runDirectSyncMode(opts, streamUrl, offset) {
	const receipt = await invokeDirectAttached(opts);
	return new Response(JSON.stringify({
		result: receipt.result === void 0 ? null : receipt.result,
		streamUrl,
		offset,
		submissionId: receipt.submissionId
	}), { headers: { "content-type": "application/json" } });
}
async function invokeDirectAttached(opts) {
	return opts.admitAttachedSubmission(opts.payload, opts.onEvent);
}
async function runSyncMode(execution) {
	let result;
	try {
		result = await startWorkflowExecution(execution);
	} catch (error) {
		await execution.completion?.catch(() => void 0);
		throw error;
	}
	return new Response(JSON.stringify({
		result: result === void 0 ? null : result,
		runId: execution.runId,
		streamUrl: execution.streamUrl,
		offset: execution.offset
	}), { headers: { "content-type": "application/json" } });
}
async function invokeWorkflowAttached(opts) {
	const lifecycle = await createWorkflowRunLifecycle({
		workflowName: opts.workflowName,
		id: opts.id,
		runId: opts.runId,
		payload: opts.payload,
		request: opts.request,
		createContext: opts.createContext,
		runStore: opts.runStore,
		eventStreamStore: opts.eventStreamStore
	});
	const { ctx } = lifecycle;
	if (opts.onEvent) ctx.setEventCallback(opts.onEvent);
	try {
		const result = await withWorkflowRunLifecycle(lifecycle, async () => {
			return await opts.handler(ctx);
		});
		return {
			runId: opts.runId,
			result
		};
	} finally {
		ctx.setEventCallback(void 0);
	}
}
async function createWorkflowRunLifecycle(options) {
	const startedAtMs = Date.now();
	const startedAt = new Date(startedAtMs).toISOString();
	const ctx = options.createContext(options.id, options.runId, options.payload, options.request);
	const runStore = options.runStore;
	const workflowName = options.workflowName;
	try {
		if (runStore) await persistRunAdmission("createRun", options.requirePersistedAdmission === true, () => runStore.createRun({
			runId: options.runId,
			workflowName,
			startedAt,
			payload: options.payload
		}));
	} catch (error) {
		console.error("[flue] Workflow admission error:", {
			workflowName,
			runId: options.runId,
			operation: "createRun",
			outcome: "admission_failed"
		}, error);
		throw error;
	}
	await options.eventStreamStore.createStream(runStreamPath(options.runId));
	return {
		...options,
		ctx,
		startedAt,
		startedAtMs
	};
}
/**
* Wrap all workflow invocation modes with the same run-start/run-end envelope.
*/
async function withWorkflowRunLifecycle(lifecycle, body) {
	const flushFanout = subscribeRunFanout(lifecycle);
	emitRunStart(lifecycle);
	let didFlushFanout = false;
	let result;
	try {
		result = await body();
		await flushFanout();
		didFlushFanout = true;
	} catch (error) {
		if (!didFlushFanout) try {
			await flushFanout();
		} catch {}
		await emitRunEnd(lifecycle, {
			isError: true,
			error
		});
		throw error;
	}
	await emitRunEnd(lifecycle, {
		result,
		isError: false
	});
	return result;
}
function emitRunStart(lifecycle) {
	lifecycle.ctx.emitEvent({
		type: "run_start",
		runId: lifecycle.runId,
		workflowName: lifecycle.workflowName,
		startedAt: lifecycle.startedAt,
		payload: lifecycle.payload
	});
}
function emitRunResume(lifecycle) {
	lifecycle.ctx.emitEvent({
		type: "run_resume",
		runId: lifecycle.runId,
		workflowName: lifecycle.workflowName,
		startedAt: lifecycle.startedAt
	});
}
/**
* Emit `run_end` and finalize the run.
*
* Terminal ordering: append `run_end` to the event stream store and close it,
* then persist the terminal record to the run store.
*/
async function emitRunEnd(lifecycle, input) {
	const endedAtMs = Date.now();
	const endedAt = new Date(endedAtMs).toISOString();
	const durationMs = endedAtMs - lifecycle.startedAtMs;
	const result = input.isError ? void 0 : input.result;
	const error = input.isError ? serializeError(input.error) : void 0;
	const normalizedResult = result === void 0 ? null : result;
	const { runStore, eventStreamStore, runId } = lifecycle;
	const decorated = lifecycle.ctx.emitEvent({
		type: "run_end",
		runId,
		result: normalizedResult,
		isError: input.isError,
		error,
		durationMs
	});
	try {
		await eventStreamStore.appendEvent(runStreamPath(runId), decorated);
	} catch (e) {
		console.error("[flue:event-stream] appendEvent(run_end) failed:", e);
	}
	try {
		await eventStreamStore.closeStream(runStreamPath(runId));
	} catch (e) {
		console.error("[flue:event-stream] closeStream failed:", e);
	}
	if (runStore) await safeRunStore("endRun", () => runStore.endRun({
		runId,
		endedAt,
		isError: input.isError,
		durationMs,
		result: input.isError ? result : normalizedResult,
		error
	}));
}
const BUFFERED_EVENT_FLUSH_INTERVAL_MS = 3e3;
/**
* Persist non-terminal events to the event stream store.
* `run_end` is handled separately by {@link emitRunEnd}.
*
* Other events are appended immediately. Per-chunk streaming events (see
* {@link isBufferedRunEvent}) are buffered and flushed at most once per
* {@link BUFFERED_EVENT_FLUSH_INTERVAL_MS} to avoid
* issuing one durable storage write per streamed chunk.
*
* Because `emitEvent` dispatches to subscribers synchronously (fire-and-forget),
* async `appendEvent` calls produce floating promises. We collect them in a
* buffer and drain at the returned flush function, which is awaited by
* {@link withWorkflowRunLifecycle} after the workflow body completes.
*/
function subscribeRunFanout(lifecycle) {
	const { ctx, eventStreamStore, runId } = lifecycle;
	const streamPath = runStreamPath(runId);
	const pending = [];
	let bufferedEvents = [];
	let bufferTimer;
	function flushBufferedEvents() {
		if (bufferedEvents.length === 0) return;
		const batch = bufferedEvents;
		bufferedEvents = [];
		for (const event of batch) pending.push(eventStreamStore.appendEvent(streamPath, event).then(() => {}, (error) => {
			console.error("[flue:event-stream] appendEvent failed:", error);
		}));
	}
	function scheduleBufferFlush() {
		if (bufferTimer !== void 0) return;
		bufferTimer = setTimeout(() => {
			bufferTimer = void 0;
			flushBufferedEvents();
		}, BUFFERED_EVENT_FLUSH_INTERVAL_MS);
	}
	const unsubscribe = ctx.subscribeEvent((event) => {
		if (event.type === "run_end") return;
		if (isStreamExcludedEvent(event)) return;
		if (isBufferedRunEvent(event)) {
			bufferedEvents.push(event);
			scheduleBufferFlush();
			return;
		}
		flushBufferedEvents();
		pending.push(eventStreamStore.appendEvent(streamPath, event).then(() => {}, (error) => {
			console.error("[flue:event-stream] appendEvent failed:", error);
		}));
	});
	return async () => {
		unsubscribe();
		if (bufferTimer !== void 0) {
			clearTimeout(bufferTimer);
			bufferTimer = void 0;
		}
		flushBufferedEvents();
		await Promise.all(pending);
	};
}
async function persistRunAdmission(label, required, fn) {
	try {
		await fn();
		return true;
	} catch (error) {
		console.error(`[flue:run-store] ${label} failed:`, error);
		if (required) throw error;
		return false;
	}
}
async function safeRunStore(label, fn) {
	return persistRunAdmission(label, false, fn);
}
function serializeError(error) {
	if (error instanceof Error) return {
		name: error.name,
		message: error.message
	};
	return error;
}
/**
* Default background workflow runner: invoke `run()` directly so the workflow
* executes in the current process. Used by the Node target. The Cloudflare
* target overrides this with a `runFiber` wrapper for crash-recoverable
* execution across DO hibernation.
*/
const defaultStartWorkflowAdmission = (_runId, run) => Promise.resolve().then(run);
//#endregion
export { runStreamPath as _, invokeDirectAttached as a, generateSessionAffinityKey as c, DEFAULT_READ_LIMIT as d, MAX_READ_LIMIT as f, parseOffset as g, formatOffset as h, handleWorkflowRequest as i, generateTurnId as l, agentStreamPath as m, failRecoveredRun as n, invokeWorkflowAttached as o, SqliteEventStreamStore as p, handleAgentRequest as r, generateOperationId as s, assertAgentDispatchAdmissionInput as t, generateWorkflowRunId as u };
