import { h as InvalidRequestError, v as PersistedSchemaVersionError } from "./errors-ka5QGsR9.mjs";
import * as v from "valibot";
//#region src/runtime/schemas.ts
const MAX_IMAGE_DATA_LENGTH = 14 * 1024 * 1024;
/** Attachment shape for a `DeliveredMessage`'s `attachments`. */
const DeliveredAttachmentSchema = v.object({
	type: v.literal("image"),
	data: v.pipe(v.string(), v.maxLength(MAX_IMAGE_DATA_LENGTH, `Image data exceeds the ${MAX_IMAGE_DATA_LENGTH} character limit.`)),
	mimeType: v.string(),
	filename: v.optional(v.string())
});
const DeliveredUserMessageSchema = v.object({
	kind: v.literal("user"),
	body: v.string(),
	attachments: v.optional(v.array(DeliveredAttachmentSchema))
});
const DeliveredSignalMessageSchema = v.object({
	kind: v.literal("signal"),
	type: v.pipe(v.string(), v.nonEmpty("Signal message \"type\" must not be empty.")),
	body: v.string(),
	attributes: v.optional(v.record(v.string(), v.string())),
	tagName: v.optional(v.pipe(v.string(), v.regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "Signal message \"tagName\" must be a valid XML tag name (letters, digits, \"_\", \"-\", \".\"; must not start with a digit, \"-\", or \".\").")))
});
/**
* The single validated shape for a message delivered into an agent's
* session, whether it arrives through `dispatch()` or a direct HTTP prompt
* (whose wire body is this shape verbatim).
*/
const DeliveredMessageSchema = v.variant("kind", [DeliveredUserMessageSchema, DeliveredSignalMessageSchema]);
/**
* Validate a raw value as a {@link DeliveredMessage}. Shared by `dispatch()`
* admission and the direct HTTP route so both transports produce the same
* structured {@link InvalidRequestError} on bad input.
*/
function parseDeliveredMessage(value) {
	const parsed = v.safeParse(DeliveredMessageSchema, value);
	if (parsed.success) return parsed.output;
	throw new InvalidRequestError({ reason: parsed.issues.find((issue) => issue.type === "max_length" || issue.type === "regex")?.message ?? "Delivered messages must be { kind: \"user\", body: string, attachments?: attachment[] } or { kind: \"signal\", type: string, body: string, attributes?: Record<string, string>, tagName?: string }." });
}
const WorkflowRouteParamSchema = v.object({ name: v.string() });
/** `?wait` query contract for the workflow invocation route. */
const InvocationQuerySchema = v.object({ wait: v.optional(v.literal("result")) });
const AgentRouteParamSchema = v.object({
	name: v.string(),
	id: v.string()
});
//#endregion
//#region src/persisted-images.ts
const IMAGE_DATA_CHUNK_LENGTH = 256 * 1024;
const markerPrefix = "__flue_image_chunks__:";
/**
* Operation entry points (prompt/skill/task) call this before any history
* mutation so oversized images are rejected identically across session store
* adapters, instead of failing later inside SQL persistence and leaving an
* unsaveable entry in in-memory history. The check inside
* `extractImageBlocks` remains as a persistence-layer invariant.
*/
function assertImagesWithinLimit(images) {
	for (const image of images ?? []) if (image.data.length > 14680064) throw new Error(`[flue] Image data exceeds the ${MAX_IMAGE_DATA_LENGTH} character limit.`);
}
/**
* Attachments are a property of the delivered message, not the transport:
* this extracts and chunks a `kind: 'user'` message's attachments for
* oversized-row-safe persistence, regardless of whether the submission
* arrived as a direct HTTP prompt or a `dispatch()` call. A `kind: 'signal'`
* message never carries attachments (deferred — see the phase 2 plan), so
* this is a no-op passthrough for it.
*/
function extractSubmissionAttachments(input) {
	if (input.message.kind !== "user") return {
		value: input,
		chunks: []
	};
	const extracted = extractImageArray(input.message.attachments);
	return {
		value: {
			...input,
			message: {
				...input.message,
				...extracted.value === void 0 ? {} : { attachments: extracted.value }
			}
		},
		chunks: extracted.chunks
	};
}
function hydrateSubmissionAttachments(input, imageData) {
	if (input.message.kind !== "user" || input.message.attachments === void 0) {
		assertExactImageGroups([], imageData);
		return input;
	}
	assertExactImageGroups(markerIds(input.message.attachments), imageData);
	return {
		...input,
		message: {
			...input.message,
			attachments: hydrateImageArray(input.message.attachments, imageData)
		}
	};
}
function extractImageArray(images) {
	if (images === void 0) return {
		value: void 0,
		chunks: []
	};
	return extractImageBlocks(images);
}
function extractImageBlocks(blocks) {
	const chunks = [];
	let imageIndex = 0;
	return {
		value: blocks.map((block) => {
			if (!isImageBlock(block)) return block;
			if (block.data.length > 14680064) throw new Error(`[flue] Image data exceeds the ${MAX_IMAGE_DATA_LENGTH} character limit.`);
			const imageId = String(imageIndex++);
			const count = Math.max(1, Math.ceil(block.data.length / IMAGE_DATA_CHUNK_LENGTH));
			for (let index = 0; index < count; index++) chunks.push({
				imageId,
				index,
				count,
				data: block.data.slice(index * IMAGE_DATA_CHUNK_LENGTH, (index + 1) * IMAGE_DATA_CHUNK_LENGTH)
			});
			return {
				...block,
				data: `${markerPrefix}${imageId}`
			};
		}),
		chunks
	};
}
function markerIds(content) {
	if (!Array.isArray(content)) return [];
	return content.flatMap((block) => {
		if (!isImageBlock(block) || !block.data.startsWith(markerPrefix)) return [];
		return [block.data.slice(22)];
	});
}
function assertExactImageGroups(markerImageIds, imageData) {
	const markers = new Set(markerImageIds);
	if (markers.size !== markerImageIds.length || markers.size !== imageData.size) throw new Error("[flue] Persisted image chunks do not match persisted image markers.");
	for (const imageId of imageData.keys()) if (!markers.has(imageId)) throw new Error("[flue] Persisted image chunks do not match persisted image markers.");
}
function hydrateImageArray(blocks, imageData) {
	return blocks.map((block) => {
		if (!isImageBlock(block) || !block.data.startsWith(markerPrefix)) return block;
		const data = imageData.get(block.data.slice(22));
		if (data === void 0) throw new Error("[flue] Persisted image chunks are missing.");
		return {
			...block,
			data
		};
	});
}
function isImageBlock(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const block = value;
	return block.type === "image" && typeof block.data === "string";
}
//#endregion
//#region src/persisted-image-placement.ts
function submissionChunkOwner(submissionId) {
	return {
		kind: "submission",
		id: submissionId,
		part: ""
	};
}
/**
* Extract and chunk a submission's attachments (present only on a `kind:
* 'user'` message) for oversized-row-safe storage. Applies to both direct
* and dispatch submissions — attachments are a property of the message, not
* the transport.
*/
function prepareSubmissionAttachments(input) {
	return extractSubmissionAttachments(input);
}
function hydratePersistedSubmissionAttachments(input, rows) {
	return hydrateSubmissionAttachments(input, reassemblePersistedChunks(rows));
}
function matchesPersistedSubmissionAttachments(input, persistedInput, rows) {
	try {
		return JSON.stringify(hydratePersistedSubmissionAttachments(persistedInput, rows)) === JSON.stringify(input);
	} catch {
		return false;
	}
}
function reassemblePersistedChunks(rows) {
	const grouped = /* @__PURE__ */ new Map();
	for (const row of rows) {
		const imageRows = grouped.get(row.imageId) ?? [];
		imageRows.push(row);
		grouped.set(row.imageId, imageRows);
	}
	const data = /* @__PURE__ */ new Map();
	for (const [imageId, imageRows] of grouped) {
		const ordered = imageRows.toSorted((left, right) => left.index - right.index);
		const expectedCount = ordered[0]?.count;
		if (expectedCount === void 0 || expectedCount < 1 || ordered.length !== expectedCount || ordered.some((row, index) => row.count !== expectedCount || row.index !== index)) throw new Error("[flue] Persisted image chunks are missing or malformed.");
		data.set(imageId, ordered.map((row) => row.data).join(""));
	}
	return data;
}
function samePersistedChunks(left, right) {
	if (left.length !== right.length) return false;
	const rightByKey = new Map(right.map((chunk) => [chunkKey(chunk), chunk]));
	return left.every((chunk) => {
		const other = rightByKey.get(chunkKey(chunk));
		return other !== void 0 && chunk.count === other.count && chunk.data === other.data;
	});
}
function chunkKey(chunk) {
	return `${chunk.imageId}\u0000${chunk.index}`;
}
//#endregion
//#region src/session-identity.ts
const TASK_SESSION_PREFIX = "task:";
const ACTION_SCOPE_PREFIX = "action:";
const SESSION_STORAGE_PREFIX = "agent-session:";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isUuid(value) {
	return UUID_PATTERN.test(value);
}
function isTaskSessionName(name) {
	return name.startsWith(TASK_SESSION_PREFIX);
}
function isActionScopeName(name) {
	return name.startsWith(ACTION_SCOPE_PREFIX);
}
function isPublicSessionName(name) {
	return !isTaskSessionName(name) && !isActionScopeName(name);
}
function assertPublicSessionName(name) {
	if (isTaskSessionName(name)) throw new Error("[flue] Session names beginning with \"task:\" are reserved for delegated tasks.");
	if (isActionScopeName(name)) throw new Error("[flue] Session names beginning with \"action:\" are reserved for Actions.");
}
function createTaskSessionName(parentSession, taskId) {
	return `${TASK_SESSION_PREFIX}${parentSession}:${taskId}`;
}
function createSessionStorageKey(instanceId, harness, session) {
	return `${SESSION_STORAGE_PREFIX}${JSON.stringify([
		instanceId,
		harness,
		session
	])}`;
}
function createActionScopeName(invocationId) {
	return `${ACTION_SCOPE_PREFIX}${invocationId}`;
}
function parseSessionStorageKey(storageKey) {
	if (!storageKey.startsWith(SESSION_STORAGE_PREFIX)) return void 0;
	let value;
	try {
		value = JSON.parse(storageKey.slice(14));
	} catch {
		return;
	}
	if (!Array.isArray(value) || value.length !== 3 || value.some((part) => typeof part !== "string")) return;
	return {
		instanceId: value[0],
		harness: value[1],
		session: value[2]
	};
}
//#endregion
//#region src/adapter-helpers.ts
/**
* Shared helpers for persistence adapter implementations.
*
* These pure functions are consumed by the built-in SQLite adapter, the
* Postgres adapter (`@flue/postgres`), and any future community adapters
* via `@flue/runtime/adapter`.
*
* All functions operate on plain values — no database driver types.
*/
/**
* Agent-mode submissions (HTTP and dispatch) always target the
* default harness. Named harnesses exist for multi-harness workflows
* (for example, named internal scopes), but external submissions do
* not select a harness — they implicitly use `'default'`.
*
* Exported for adapter implementations that construct session storage keys.
*/
const SUBMISSION_HARNESS_NAME = "default";
/**
* Agent-mode submissions always target the default session of the
* default harness; external submissions cannot select a session.
*
* Exported for adapter implementations that construct session storage keys.
*/
const SUBMISSION_SESSION_NAME = "default";
/**
* Validate that a parsed JSON payload matches the expected submission shape.
*
* Used after `JSON.parse(payload)` to verify the deserialized object is a
* well-formed `AgentSubmissionInput` that is consistent with the stored
* submission metadata. Both dispatch and direct payloads carry the same
* `message: DeliveredMessage` field — validated identically here regardless
* of transport `kind`.
*/
function isSubmissionPayload(input, ctx) {
	if (!input || typeof input !== "object") return false;
	const value = input;
	if (value.kind !== ctx.kind || value.submissionId !== ctx.submissionId) return false;
	if (!v.safeParse(DeliveredMessageSchema, value.message).success) return false;
	return typeof value.agent === "string" && typeof value.id === "string" && createSessionStorageKey(value.id, "default", "default") === ctx.sessionKey && typeof value.acceptedAt === "string" && Date.parse(value.acceptedAt) === ctx.acceptedAt;
}
/**
* Run a maybe-async continuation without forcing a promise: when `value` is a
* plain value the continuation runs synchronously, so a fully synchronous
* backend (e.g. Durable Object SQLite inside `transactionSync`) completes the
* whole admission without ever yielding to the microtask queue.
*/
function chain(value, next) {
	return value instanceof Promise ? value.then(next) : next(value);
}
/**
* Shared submission admission algorithm for row-oriented backends:
* dispatch-receipt check → prepare attachments → insert-or-ignore →
* read-back → payload compare (idempotent replay vs. conflict) →
* attachment-chunk adoption or comparison.
*
* The caller owns transaction scoping — invoke this inside one transaction
* and pass callbacks bound to it. When every callback is synchronous the
* result is returned synchronously, so the algorithm also fits synchronous
* transaction wrappers such as Durable Object `transactionSync`.
*/
function admitSubmissionWithBackend(input, backend) {
	const { kind, submissionId } = input;
	const prepared = prepareSubmissionAttachments(input);
	const payload = JSON.stringify(prepared.value);
	const acceptedAt = parseAcceptedAt(input.acceptedAt, `${kind} admission`);
	const sessionKey = createSessionStorageKey(input.id, SUBMISSION_HARNESS_NAME, SUBMISSION_SESSION_NAME);
	const owner = submissionChunkOwner(submissionId);
	const adopt = (row) => {
		if (row.kind !== kind) return { kind: "conflict" };
		if (row.payload !== payload) return chain(backend.readChunks(owner), (persistedChunks) => {
			if (typeof row.payload !== "string" || !matchesPersistedSubmissionAttachments(input, JSON.parse(row.payload), persistedChunks)) return { kind: "conflict" };
			return {
				kind: "submission",
				submission: backend.parseSubmission(row, persistedChunks)
			};
		});
		return chain(backend.readChunks(owner), (persistedChunks) => {
			if (persistedChunks.length === 0 && prepared.chunks.length > 0) return chain(backend.replaceChunks(owner, prepared.chunks), () => ({
				kind: "submission",
				submission: backend.parseSubmission(row, prepared.chunks)
			}));
			if (!samePersistedChunks(persistedChunks, prepared.chunks)) return { kind: "conflict" };
			return {
				kind: "submission",
				submission: backend.parseSubmission(row, prepared.chunks)
			};
		});
	};
	const admit = () => chain(backend.insertIfAbsent({
		submissionId,
		sessionKey,
		kind,
		payload,
		acceptedAt
	}), () => chain(backend.getExisting(submissionId), (row) => {
		if (!row) throw new Error(`[flue] Durable ${kind} admission did not create a submission row.`);
		return adopt(row);
	}));
	if (kind !== "dispatch") return admit();
	return chain(backend.getDispatchReceipt(submissionId), (receipt) => receipt ? {
		kind: "retained_receipt",
		receipt
	} : admit());
}
/**
* Parse an ISO timestamp string into epoch milliseconds.
* Throws with a `[flue]` error if the value is not a finite number.
*/
function parseAcceptedAt(value, label) {
	const acceptedAt = Date.parse(value);
	if (!Number.isFinite(acceptedAt)) throw new Error(`[flue] Internal ${label} received an invalid acceptedAt timestamp.`);
	return acceptedAt;
}
/**
* Clamp a caller-supplied page/chunk limit to a safe range.
*
* Invalid, non-finite, and non-positive values fall back to `defaultLimit`;
* valid values are capped at `maxLimit`. Used by run listings
* (`DEFAULT_LIST_LIMIT`/`MAX_LIST_LIMIT`) and event stream reads
* (`DEFAULT_READ_LIMIT`/`MAX_READ_LIMIT`).
*/
function clampLimit(limit, defaultLimit, maxLimit) {
	if (!limit || !Number.isFinite(limit) || limit <= 0) return defaultLimit;
	return Math.min(limit, maxLimit);
}
//#endregion
//#region src/schema-version.ts
/**
* Persisted-store schema versioning.
*
* Every persisted Flue store durably records the schema/format version it was
* created with, and refuses to open a store recorded with an unknown or newer
* version. This is a storage-agnostic obligation of the
* {@link PersistenceAdapter} contract: the built-in SQL backends implement it
* with a one-row `flue_meta` key/value table; non-SQL adapters implement the
* same obligation natively (a key, a meta document, etc.).
*/
/**
* Current schema/format version of Flue's built-in persisted stores.
*
* Bump this when a persisted format changes incompatibly. Pre-1.0 stores with
* another version are rejected and must be cleared.
*/
const FLUE_SCHEMA_VERSION = 5;
/**
* Throw {@link PersistedSchemaVersionError} unless the stored version matches
* the current {@link FLUE_SCHEMA_VERSION}.
*
* Adapters call this with the version value they recorded at store creation.
* A version greater than the current one means the store was written by a
* newer Flue version and must not be read; any other mismatch means the
* version marker is unrecognized.
*/
function assertSupportedFlueSchemaVersion(storedVersion) {
	if (storedVersion === String(5)) return;
	throw new PersistedSchemaVersionError({
		storedVersion,
		supportedVersion: 5
	});
}
function migrateFlueSqlSchema(sql, ensureCurrentSchema) {
	sql.exec(`CREATE TABLE IF NOT EXISTS flue_meta (
		 key TEXT PRIMARY KEY,
		 value TEXT NOT NULL
		)`);
	const stored = sql.exec(`SELECT value FROM flue_meta WHERE key = 'schema_version'`).toArray()[0]?.value;
	if (stored !== void 0 && stored !== null) assertSupportedFlueSchemaVersion(String(stored));
	else if (sql.exec(`SELECT name FROM sqlite_master
				 WHERE type = 'table' AND name LIKE 'flue_%' AND name <> 'flue_meta'
				 LIMIT 1`).toArray()[0]) throw new PersistedSchemaVersionError({
		storedVersion: "unversioned",
		supportedVersion: 5
	});
	ensureCurrentSchema();
	sql.exec(`INSERT INTO flue_meta (key, value) VALUES ('schema_version', ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`, String(5));
	const persisted = sql.exec(`SELECT value FROM flue_meta WHERE key = 'schema_version'`).toArray()[0]?.value;
	assertSupportedFlueSchemaVersion(String(persisted));
}
//#endregion
//#region src/runtime/run-store.ts
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 1e3;
function encodeRunCursor(pointer) {
	return base64UrlEncode(JSON.stringify({
		s: pointer.startedAt,
		r: pointer.runId
	}));
}
function decodeRunCursor(cursor) {
	if (!cursor) return void 0;
	try {
		const decoded = JSON.parse(base64UrlDecode(cursor));
		if (typeof decoded?.s === "string" && typeof decoded?.r === "string") return {
			startedAt: decoded.s,
			runId: decoded.r
		};
	} catch {}
}
function base64UrlEncode(value) {
	const bytes = new TextEncoder().encode(value);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64UrlDecode(value) {
	const b64 = (value + "=".repeat((4 - value.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/");
	const binary = atob(b64);
	return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}
/**
* Per-chunk streaming events that are buffered before persistence.
* These events are flushed at most once per interval (~3 s) to avoid
* starting one storage write per streamed chunk during generation.
*/
const BUFFERED_RUN_EVENT_TYPES = new Set([
	"text_delta",
	"thinking_start",
	"thinking_delta",
	"thinking_end"
]);
function isBufferedRunEvent(event) {
	return BUFFERED_RUN_EVENT_TYPES.has(event.type);
}
/**
* Events excluded from durable streams entirely: never persisted and never
* served over HTTP, on agent streams and run streams alike. In-process
* delivery is unaffected — `observe()` subscribers and exporters such as
* `@flue/opentelemetry` receive these events with full fidelity.
*
* `turn_request` re-serializes the full system prompt, the entire message
* history, and all tool schemas on every model turn; persisting it grows
* stream storage quadratically with conversation length and exposes full
* prompts to every stream reader. Production prompt forensics belongs to an
* exporter-side content-export opt-in, not the primary database.
*/
const STREAM_EXCLUDED_EVENT_TYPES = new Set(["turn_request"]);
function isStreamExcludedEvent(event) {
	return STREAM_EXCLUDED_EVENT_TYPES.has(event.type);
}
//#endregion
export { InvocationQuerySchema as A, hydratePersistedSubmissionAttachments as C, submissionChunkOwner as D, samePersistedChunks as E, parseDeliveredMessage as M, assertImagesWithinLimit as O, parseSessionStorageKey as S, prepareSubmissionAttachments as T, createActionScopeName as _, isBufferedRunEvent as a, isPublicSessionName as b, assertSupportedFlueSchemaVersion as c, SUBMISSION_SESSION_NAME as d, admitSubmissionWithBackend as f, assertPublicSessionName as g, parseAcceptedAt as h, encodeRunCursor as i, WorkflowRouteParamSchema as j, AgentRouteParamSchema as k, migrateFlueSqlSchema as l, isSubmissionPayload as m, MAX_LIST_LIMIT as n, isStreamExcludedEvent as o, clampLimit as p, decodeRunCursor as r, FLUE_SCHEMA_VERSION as s, DEFAULT_LIST_LIMIT as t, SUBMISSION_HARNESS_NAME as u, createSessionStorageKey as v, matchesPersistedSubmissionAttachments as w, isUuid as x, createTaskSessionName as y };
