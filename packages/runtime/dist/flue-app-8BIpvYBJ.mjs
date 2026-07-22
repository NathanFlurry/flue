import { D as toHttpResponse, O as validateAgentRequest, T as configureErrorRendering, _ as StreamNotFoundError, c as RouteNotFoundError, k as validateWorkflowRequest, l as RunNotFoundError, n as InvalidRequestError, r as MethodNotAllowedError, u as RunStoreUnavailableError } from "./errors-BgJQChy2.mjs";
import { C as DirectAgentPayloadSchema, D as WorkflowAdmissionResponseSchema, O as WorkflowInvocationResponseSchema, S as AgentRouteParamSchema, T as InvocationQuerySchema, b as AgentAdmissionResponseSchema, k as WorkflowRouteParamSchema, w as ErrorEnvelopeSchema, x as AgentInvocationResponseSchema } from "./run-store-JMdzJZmu.mjs";
import { _ as runStreamPath, g as parseOffset, h as formatOffset, i as handleWorkflowRequest, m as agentStreamPath, r as handleAgentRequest, u as generateWorkflowRunId } from "./handle-agent-KLVhslaW.mjs";
import { toJsonSchema } from "@valibot/to-json-schema";
import { Hono } from "hono";
import { describeRoute, openAPIRouteHandler, resolver, validator } from "hono-openapi";
//#region src/runtime/dispatch.ts
async function enqueueDispatch(options) {
	const agent = options.request.agent;
	const input = validateAndCloneDispatchRequest(options.request, agent, options.rt);
	return options.dispatchQueue.enqueue({
		dispatchId: crypto.randomUUID(),
		agent,
		id: options.request.id,
		input,
		acceptedAt: (/* @__PURE__ */ new Date()).toISOString()
	});
}
function validateAndCloneDispatchRequest(request, agent, rt) {
	if (typeof agent !== "string" || agent.trim() === "") throw new Error("[flue] dispatch() requires a non-empty target agent.");
	if (typeof request.id !== "string" || request.id.trim() === "") throw new Error("[flue] dispatch() requires a non-empty \"id\" target agent instance id.");
	if (request.input === void 0) throw new Error("[flue] dispatch() requires an \"input\" payload. Use null for an intentional empty payload.");
	if (!agentExists(rt, agent)) throw new Error(`[flue] dispatch() target agent "${agent}" is not registered.`);
	return cloneJsonSerializable(request.input, "dispatch().input");
}
function agentExists(rt, agentName) {
	return (rt.manifest?.agents ?? []).some((agent) => agent.name === agentName);
}
function cloneJsonSerializable(value, label) {
	assertJsonLike(value, label, /* @__PURE__ */ new WeakSet());
	let json;
	try {
		json = JSON.stringify(value);
	} catch (error) {
		throw new Error(`[flue] ${label} must be JSON-serializable: ${error instanceof Error ? error.message : String(error)}`);
	}
	return JSON.parse(json);
}
function assertJsonLike(value, path, seen) {
	if (value === null) return;
	const type = typeof value;
	if (type === "string" || type === "number" || type === "boolean") {
		if (type === "number" && !Number.isFinite(value)) throw new Error(`[flue] ${path} must not contain non-finite numbers.`);
		return;
	}
	if (type === "undefined" || type === "function" || type === "symbol" || type === "bigint") throw new Error(`[flue] ${path} must not contain ${type} values.`);
	if (typeof value !== "object") return;
	if (seen.has(value)) throw new Error(`[flue] ${path} must not contain circular references.`);
	seen.add(value);
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) assertJsonLike(value[i], `${path}[${i}]`, seen);
		seen.delete(value);
		return;
	}
	if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error(`[flue] ${path} must contain only plain JSON objects, arrays, strings, numbers, booleans, or null.`);
	for (const [key, child] of Object.entries(value)) assertJsonLike(child, `${path}.${key}`, seen);
	seen.delete(value);
}
//#endregion
//#region src/runtime/handle-stream-routes.ts
/**
* Durable Streams protocol read endpoints.
*
* Implements DS-compliant GET (catch-up, long-poll, SSE) and HEAD on any
* {@link EventStreamStore} path. These are read-only — writes are internal
* side-effects of agent execution and workflow lifecycle.
*
* @see https://github.com/durable-streams/durable-streams/blob/main/PROTOCOL.md
*/
const LONG_POLL_TIMEOUT_MS = 3e4;
const SSE_HEARTBEAT_MS = 15e3;
const STREAM_NEXT_OFFSET = "Stream-Next-Offset";
const STREAM_UP_TO_DATE = "Stream-Up-To-Date";
const STREAM_CLOSED = "Stream-Closed";
const STREAM_CURSOR = "Stream-Cursor";
const SECURITY_HEADERS = {
	"X-Content-Type-Options": "nosniff",
	"Cross-Origin-Resource-Policy": "cross-origin"
};
const SSE_OFFSET_FIELD = "streamNextOffset";
const SSE_CURSOR_FIELD = "streamCursor";
const SSE_CLOSED_FIELD = "streamClosed";
const SSE_UP_TO_DATE_FIELD = "upToDate";
const CURSOR_EPOCH_MS = 1728432e6;
const CURSOR_INTERVAL_MS = 2e4;
function maxBigInt(left, right) {
	return left > right ? left : right;
}
function generateCursor(clientCursor) {
	const currentInterval = Math.floor((Date.now() - CURSOR_EPOCH_MS) / CURSOR_INTERVAL_MS);
	if (!clientCursor) return String(currentInterval);
	const clientInterval = parseInt(clientCursor, 10);
	if (!Number.isFinite(clientInterval) || clientInterval < currentInterval) return String(currentInterval);
	const jitter = Math.floor(Math.random() * 180) + 1;
	return String(clientInterval + jitter);
}
function generateETag(path, startOffset, endOffset, closed) {
	return `"${typeof Buffer !== "undefined" ? Buffer.from(path).toString("base64") : btoa(String.fromCharCode(...new TextEncoder().encode(path)))}:${startOffset}:${endOffset}${closed ? ":c" : ""}"`;
}
function encodeSseData(payload) {
	return `${payload.split(/\r\n|\r|\n/).map((line) => `data:${line}`).join("\n")}\n\n`;
}
/**
* DS-compliant HEAD: returns stream metadata without a body.
* 404 if the stream does not exist.
*/
async function handleStreamHead(store, path) {
	const meta = await store.getStreamMeta(path);
	if (!meta) {
		const error = streamErrorResponse(streamNotFoundError(path));
		return new Response(null, {
			status: error.status,
			headers: error.headers
		});
	}
	const headers = {
		"content-type": "application/json",
		...SECURITY_HEADERS,
		[STREAM_NEXT_OFFSET]: meta.nextOffset,
		[STREAM_UP_TO_DATE]: "true",
		"cache-control": "no-store"
	};
	if (meta.closed) headers[STREAM_CLOSED] = "true";
	headers.etag = generateETag(path, "-1", meta.nextOffset, meta.closed);
	return new Response(null, {
		status: 200,
		headers
	});
}
/**
* DS-compliant GET: catch-up, long-poll, or SSE mode based on `?live=` param.
* 404 if the stream does not exist.
*/
async function handleStreamRead(opts) {
	const { store, path, request } = opts;
	const url = new URL(request.url);
	const offsetValues = url.searchParams.getAll("offset");
	const offsetParam = offsetValues[0] ?? "-1";
	const tailValues = url.searchParams.getAll("tail");
	const liveRaw = url.searchParams.get("live");
	const cursor = url.searchParams.get("cursor") ?? void 0;
	if (offsetValues.length > 1) return streamErrorResponse(new InvalidRequestError({ reason: "Duplicate offset parameters are not allowed." }));
	if (tailValues.length > 1) return streamErrorResponse(new InvalidRequestError({ reason: "Duplicate tail parameters are not allowed." }));
	const tailParam = tailValues[0];
	if (tailParam !== void 0 && !/^[1-9]\d*$/.test(tailParam)) return streamErrorResponse(new InvalidRequestError({ reason: "Tail must be an integer greater than or equal to 1." }));
	if (liveRaw !== null && offsetValues.length === 0) return streamErrorResponse(new InvalidRequestError({ reason: "Offset is required for live mode." }));
	if (liveRaw !== null && liveRaw !== "long-poll" && liveRaw !== "sse") return streamErrorResponse(new InvalidRequestError({ reason: "Invalid live mode. Use \"long-poll\" or \"sse\"." }));
	const live = liveRaw;
	if (offsetParam !== "-1" && offsetParam !== "now" && !/^\d+_\d+$/.test(offsetParam)) return streamErrorResponse(new InvalidRequestError({ reason: "Invalid offset format." }));
	const meta = await store.getStreamMeta(path);
	if (!meta) return streamErrorResponse(streamNotFoundError(path));
	const readOffset = offsetParam === "now" && live !== null ? meta.nextOffset : offsetParam === "-1" && tailParam !== void 0 ? formatOffset(Number(maxBigInt(-1n, BigInt(parseOffset(meta.nextOffset)) - BigInt(tailParam)))) : offsetParam;
	if (live === "sse") return handleSseMode(store, path, readOffset, request.signal);
	const result = await store.readEvents(path, { offset: readOffset });
	if (live === "long-poll") return handleLongPollMode(store, path, readOffset, readOffset, cursor, result, request.signal);
	return handleCatchUpMode(request, path, readOffset, result);
}
function streamErrorResponse(error) {
	return toHttpResponse(error);
}
/** Run streams 404 as "run not found"; agent streams get the accurate label. */
function streamNotFoundError(path) {
	return path.startsWith("runs/") ? new RunNotFoundError({ runId: path.slice(5) }) : new StreamNotFoundError({ path });
}
function handleCatchUpMode(request, path, offsetParam, result) {
	const isClosed = result.closed && result.upToDate;
	const etag = offsetParam === "now" ? void 0 : generateETag(path, offsetParam, result.nextOffset, isClosed);
	const conditional = etag ? checkConditional(request, etag) : null;
	if (conditional) return conditional;
	const body = JSON.stringify(result.events.map((e) => e.data));
	const headers = {
		"content-type": "application/json",
		[STREAM_NEXT_OFFSET]: result.nextOffset,
		"cache-control": "no-store",
		...SECURITY_HEADERS
	};
	if (etag) headers.etag = etag;
	if (result.upToDate) headers[STREAM_UP_TO_DATE] = "true";
	if (isClosed) headers[STREAM_CLOSED] = "true";
	return new Response(body, {
		status: 200,
		headers
	});
}
async function handleLongPollMode(store, path, readOffset, requestOffset, clientCursor, result, signal) {
	if (result.events.length > 0) return longPollDataResponse(result, path, requestOffset, clientCursor);
	if (result.closed && result.upToDate) return longPollEmptyResponse(result.nextOffset, clientCursor, true);
	const waitResult = await waitForStreamData(store, path, signal, async () => {
		const reread = await store.readEvents(path, { offset: readOffset });
		return reread.events.length > 0 || reread.closed && reread.upToDate;
	});
	if (waitResult === "aborted") return new Response(null, {
		status: 499,
		headers: SECURITY_HEADERS
	});
	if (waitResult === "timeout") {
		const closed = (await store.getStreamMeta(path))?.closed ?? false;
		return longPollEmptyResponse(result.nextOffset, clientCursor, closed);
	}
	const freshResult = await store.readEvents(path, { offset: readOffset });
	if (freshResult.events.length > 0) return longPollDataResponse(freshResult, path, requestOffset, clientCursor);
	const closed = (await store.getStreamMeta(path))?.closed ?? false;
	return longPollEmptyResponse(result.nextOffset, clientCursor, closed);
}
/** Build a 200 long-poll response with event data. */
function longPollDataResponse(result, path, offsetParam, clientCursor) {
	const isClosed = result.closed && result.upToDate;
	const headers = {
		"content-type": "application/json",
		"cache-control": "no-store",
		...SECURITY_HEADERS,
		[STREAM_NEXT_OFFSET]: result.nextOffset,
		[STREAM_CURSOR]: generateCursor(clientCursor)
	};
	if (result.upToDate) headers[STREAM_UP_TO_DATE] = "true";
	if (isClosed) headers[STREAM_CLOSED] = "true";
	if (offsetParam !== "now") headers.etag = generateETag(path, offsetParam, result.nextOffset, isClosed);
	return new Response(JSON.stringify(result.events.map((e) => e.data)), {
		status: 200,
		headers
	});
}
/** Build a 204 long-poll response (no new data). */
function longPollEmptyResponse(nextOffset, clientCursor, closed) {
	const headers = {
		...SECURITY_HEADERS,
		[STREAM_NEXT_OFFSET]: nextOffset,
		[STREAM_UP_TO_DATE]: "true",
		[STREAM_CURSOR]: generateCursor(clientCursor)
	};
	if (closed) headers[STREAM_CLOSED] = "true";
	return new Response(null, {
		status: 204,
		headers
	});
}
function waitForStreamData(store, path, signal, recheck) {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve("aborted");
			return;
		}
		let settled = false;
		const settle = (result) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(result);
		};
		const unsub = store.subscribe(path, () => settle("data"));
		const timer = setTimeout(() => settle("timeout"), LONG_POLL_TIMEOUT_MS);
		if (recheck) recheck().then((hasData) => {
			if (hasData) settle("data");
		}).catch(() => {});
		const onAbort = () => settle("aborted");
		signal.addEventListener("abort", onAbort, { once: true });
		function cleanup() {
			unsub();
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
		}
	});
}
function handleSseMode(store, path, offsetParam, signal) {
	const encoder = new TextEncoder();
	let isConnected = true;
	let heartbeatTimer;
	let resolveCapacity;
	const stream = new ReadableStream({
		start(controller) {
			signal.addEventListener("abort", () => {
				isConnected = false;
				resolveCapacity?.();
				resolveCapacity = void 0;
				cleanup();
				try {
					controller.close();
				} catch {}
			}, { once: true });
			heartbeatTimer = setInterval(() => {
				if (!isConnected) return;
				try {
					controller.enqueue(encoder.encode(": heartbeat\n\n"));
				} catch {
					isConnected = false;
					cleanup();
				}
			}, SSE_HEARTBEAT_MS);
			runSseLoop(store, path, offsetParam, controller, encoder, signal, () => isConnected, () => {
				if (controller.desiredSize === null || controller.desiredSize > 0) return Promise.resolve();
				return new Promise((resolve) => {
					resolveCapacity = resolve;
				});
			}).then(() => {
				cleanup();
				try {
					controller.close();
				} catch {}
			}, (error) => {
				console.error(`[flue] SSE stream read failed for ${path}:`, error);
				cleanup();
				try {
					controller.error(error);
				} catch {}
			});
		},
		pull() {
			resolveCapacity?.();
			resolveCapacity = void 0;
		},
		cancel() {
			isConnected = false;
			resolveCapacity?.();
			resolveCapacity = void 0;
			cleanup();
		}
	});
	function cleanup() {
		if (heartbeatTimer !== void 0) {
			clearInterval(heartbeatTimer);
			heartbeatTimer = void 0;
		}
	}
	return new Response(stream, {
		status: 200,
		headers: {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			...SECURITY_HEADERS
		}
	});
}
async function runSseLoop(store, path, offsetParam, controller, encoder, signal, isConnected, waitForCapacity) {
	let currentOffset = offsetParam;
	while (isConnected()) {
		await waitForCapacity();
		if (!isConnected()) return;
		const result = await store.readEvents(path, { offset: currentOffset });
		if (result.events.length > 0) {
			const sseData = `event: data\n${encodeSseData(JSON.stringify(result.events.map((e) => e.data)))}`;
			try {
				controller.enqueue(encoder.encode(sseData));
			} catch {
				return;
			}
		}
		const clientAtTail = result.upToDate;
		const streamClosed = result.closed && clientAtTail;
		const controlData = { [SSE_OFFSET_FIELD]: result.nextOffset };
		if (streamClosed) controlData[SSE_CLOSED_FIELD] = true;
		else {
			controlData[SSE_CURSOR_FIELD] = generateCursor();
			if (clientAtTail) controlData[SSE_UP_TO_DATE_FIELD] = true;
		}
		const controlSse = `event: control\n${encodeSseData(JSON.stringify(controlData))}`;
		try {
			controller.enqueue(encoder.encode(controlSse));
		} catch {
			return;
		}
		currentOffset = result.nextOffset;
		if (streamClosed) return;
		if (!clientAtTail) continue;
		const waitResult = await waitForStreamData(store, path, signal, async () => {
			const reread = await store.readEvents(path, { offset: currentOffset });
			return reread.events.length > 0 || reread.closed && reread.upToDate;
		});
		if (waitResult === "aborted") return;
		if (waitResult === "timeout") {
			const keepAlive = {
				[SSE_OFFSET_FIELD]: currentOffset,
				[SSE_CURSOR_FIELD]: generateCursor(),
				[SSE_UP_TO_DATE_FIELD]: true
			};
			try {
				controller.enqueue(encoder.encode(`event: control\n${encodeSseData(JSON.stringify(keepAlive))}`));
			} catch {
				return;
			}
		}
	}
}
/**
* Check the request's If-None-Match header and return a 304 if the
* ETag matches. Returns null if the request should proceed normally.
*/
function checkConditional(request, etag) {
	const ifNoneMatch = request.headers.get("if-none-match");
	if (ifNoneMatch && ifNoneMatch === etag) return new Response(null, {
		status: 304,
		headers: {
			etag,
			...SECURITY_HEADERS
		}
	});
	return null;
}
//#endregion
//#region src/runtime/flue-app.ts
async function dispatch(agentOrRequest, maybeRequest) {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] dispatch() called before runtime was configured. This usually means it was used outside a Flue-built server entry.");
	if (!rt.dispatchQueue) throw new Error("[flue] dispatch() cannot be accepted because no dispatch queue is configured.");
	return enqueueDispatch({
		request: isCreatedAgentValue(agentOrRequest) ? resolveCreatedAgentDispatchRequest(agentOrRequest, maybeRequest, rt) : agentOrRequest,
		dispatchQueue: rt.dispatchQueue,
		rt
	});
}
function isCreatedAgentValue(value) {
	return "__flueCreatedAgent" in value && value.__flueCreatedAgent === true && typeof value.initialize === "function";
}
function resolveCreatedAgentDispatchRequest(agent, request, rt) {
	if (!request) throw new Error("[flue] dispatch(agent, request) requires a dispatch request.");
	const name = rt.resolveDispatchAgentName?.(agent);
	if (!name) throw new Error("[flue] dispatch() target created agent is not a discovered default-exported agent in this built application.");
	return {
		agent: name,
		id: request.id,
		input: request.input
	};
}
let runtimeConfig;
/**
* Not part of the public API — exposed via `@flue/runtime/internal` only
* because the generated entry imports it from a stable bare specifier.
*/
function configureFlueRuntime(cfg) {
	runtimeConfig = cfg;
	configureErrorRendering({ devMode: cfg.devMode ?? false });
}
function getFlueRuntime() {
	return runtimeConfig;
}
/**
* Creates a mountable Hono sub-app for Flue's public HTTP API.
* Routes are relative to the application-chosen mount prefix.
*
* The mounted sub-app exposes:
*
* - `GET /openapi.json`
* - `POST /agents/:name/:id` — send a prompt (202 admission; `?wait=result` for a sync JSON result)
* - `GET/HEAD /agents/:name/:id` — DS event stream read
* - `POST /workflows/:name` — start a workflow run (202 admission; `?wait=result` for a sync JSON result)
* - `GET/HEAD /runs/:runId` — DS run event stream read
*
* Agent and workflow routes are available only when the corresponding module
* opts into HTTP transport. Event streams use the Durable Streams protocol
* (catch-up, long-poll, SSE) and are read-only.
*/
function flue() {
	const app = new Hono();
	app.get("/openapi.json", lazyOpenApiRouteHandler(app, publicOpenApiOptions));
	app.post("/workflows/:name", describeRoute(workflowRouteSpec()), validated("param", WorkflowRouteParamSchema), validated("query", InvocationQuerySchema), workflowRouteHandler);
	app.all("/workflows/:name", workflowRouteHandler);
	app.post("/agents/:name/:id", describeRoute(agentRouteSpec()), validated("param", AgentRouteParamSchema), validated("query", InvocationQuerySchema), agentRouteHandler);
	app.all("/agents/:name/:id", agentRouteHandler);
	app.all("/channels/:name", channelRouteHandler);
	app.all("/channels/:name/:suffix{.+}", channelRouteHandler);
	app.all("/runs/:runId", runStreamReadHandler);
	app.onError((err) => toHttpResponse(err));
	return app;
}
/**
* Build the default outer Hono app used when no user `app.ts` is
* present. Mounts `flue()` at root, renders canonical Flue envelopes
* for unmatched paths and any thrown errors.
*
* Lives in @flue/runtime rather than the generated entry so that user
* projects on the Cloudflare target — whose `node_modules` does not
* declare `hono` directly — don't have to add it themselves just to
* keep the no-`app.ts` default behavior working. When a user does
* write an `app.ts`, they own this composition and must `pnpm add
* hono` (or equivalent) themselves.
*/
function createDefaultFlueApp() {
	const app = new Hono();
	app.route("/", flue());
	app.notFound((c) => {
		throw new RouteNotFoundError({
			method: c.req.method,
			path: new URL(c.req.url).pathname
		});
	});
	app.onError((err) => toHttpResponse(err));
	return app;
}
function publicOpenApiOptions() {
	return { documentation: {
		info: {
			title: "Flue Public API",
			version: runtimeConfig?.runtimeVersion ?? "0.0.0",
			description: "Public Flue agent invocation and workflow run inspection API."
		},
		servers: []
	} };
}
function validated(target, schema) {
	return validator(target, schema, (result) => {
		if (result.success) return;
		throw new InvalidRequestError({ reason: `Invalid ${target} parameters: ${describeValidationIssues(result.error)}` });
	});
}
/**
* Flatten standard-schema validation issues into a caller-safe sentence.
* The raw issue objects are a validation-library-internal shape and must not
* reach the wire — clients would freeze that shape into their error handling.
*/
function describeValidationIssues(issues) {
	if (!Array.isArray(issues) || issues.length === 0) return "request validation failed.";
	return issues.map((issue) => {
		const message = typeof issue.message === "string" ? issue.message : "Invalid value.";
		const path = Array.isArray(issue.path) ? issue.path.map((segment) => typeof segment === "object" && segment !== null && "key" in segment ? String(segment.key) : String(segment)).join(".") : "";
		return path ? `${path}: ${message}` : message;
	}).join(" ");
}
function jsonResponse(schema, description) {
	return {
		description,
		content: { "application/json": { schema: resolver(schema) } }
	};
}
function errorResponses() {
	return {
		400: jsonResponse(ErrorEnvelopeSchema, "Validation or request-shape error."),
		404: jsonResponse(ErrorEnvelopeSchema, "Resource or route not found."),
		405: jsonResponse(ErrorEnvelopeSchema, "HTTP method is not allowed."),
		415: jsonResponse(ErrorEnvelopeSchema, "Request body must be JSON."),
		500: jsonResponse(ErrorEnvelopeSchema, "Internal server error."),
		501: jsonResponse(ErrorEnvelopeSchema, "Runtime feature is not configured.")
	};
}
function workflowRouteSpec() {
	return {
		tags: ["workflows"],
		operationId: "invokeWorkflow",
		summary: "Start a workflow run",
		description: "Starts the named HTTP-exposed workflow. By default returns an accepted run id (202); use ?wait=result for a synchronous JSON result. Observe run events via the Durable Streams GET endpoint at /runs/:runId.",
		requestBody: {
			required: false,
			content: { "application/json": { schema: {
				type: "object",
				additionalProperties: true,
				description: "Workflow-defined payload. Consult the target workflow documentation."
			} } }
		},
		responses: {
			202: jsonResponse(WorkflowAdmissionResponseSchema, "Workflow run accepted."),
			200: {
				description: "Synchronous workflow result (?wait=result).",
				content: { "application/json": { schema: resolver(WorkflowInvocationResponseSchema) } }
			},
			...errorResponses()
		},
		"x-flue-invocation-modes": ["accepted", "wait-result"],
		"x-flue-user-defined": true
	};
}
function agentRouteSpec() {
	return {
		tags: ["agents"],
		operationId: "invokeAgent",
		summary: "Invoke an agent instance",
		description: "Prompts the named agent instance as an attached interaction. By default returns accepted stream coordinates (202); use ?wait=result for a synchronous JSON result. Observe events via the Durable Streams GET endpoint at the same URL. Use dispatch(...) from application code for asynchronous delivery.",
		requestBody: {
			required: true,
			content: { "application/json": { schema: toJsonSchema(DirectAgentPayloadSchema, { errorMode: "ignore" }) } }
		},
		responses: {
			202: jsonResponse(AgentAdmissionResponseSchema, "Prompt accepted."),
			200: {
				description: "Synchronous prompt result (?wait=result).",
				content: { "application/json": { schema: resolver(AgentInvocationResponseSchema) } }
			},
			...errorResponses()
		},
		"x-flue-invocation-modes": ["accepted", "wait-result"],
		"x-flue-user-defined": true
	};
}
const workflowRouteHandler = async (c) => {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	const name = c.req.param("name") ?? "";
	const workflows = rt.manifest?.workflows ?? [];
	validateWorkflowRequest({
		method: c.req.method,
		name,
		registeredWorkflows: workflows.map((workflow) => workflow.name),
		httpWorkflows: registeredWorkflowsForTransport(rt)
	});
	const request = c.req.raw.clone();
	return runAttachedMiddleware(c, rt.workflowRouteMiddleware?.[name], async () => {
		if (isNodeTarget(rt)) {
			const handler = rt.workflowHandlers?.[name];
			const createContext = rt.createContext;
			if (!handler || !createContext) throw new Error("[flue] Node runtime is missing workflow handler configuration.");
			return handleWorkflowRequest({
				request,
				workflowName: name,
				handler,
				createContext,
				runStore: rt.runStore,
				eventStreamStore: requireNodeEventStreamStore(rt)
			});
		}
		if (isCloudflareTarget(rt)) {
			if (!rt.routeWorkflowRequest) throw new Error("[flue] Cloudflare runtime is missing workflow route forwarding.");
			const response = await rt.routeWorkflowRequest(normalizeAttachedRequest(request, `/workflows/${encodeURIComponent(name)}`), c.env, {
				workflowName: name,
				instanceId: generateWorkflowRunId()
			});
			if (response) return response;
			throw new RouteNotFoundError({
				method: c.req.method,
				path: new URL(c.req.url).pathname
			});
		}
		const response = await requireCustomTarget(rt).routing.forward(normalizeAttachedRequest(request, `/workflows/${encodeURIComponent(name)}`), {
			kind: "workflow",
			workflowName: name,
			instanceId: generateWorkflowRunId()
		});
		if (response) return response;
		throw new RouteNotFoundError({
			method: c.req.method,
			path: new URL(c.req.url).pathname
		});
	});
};
const agentRouteHandler = async (c) => {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	const name = c.req.param("name") ?? "";
	const id = c.req.param("id") ?? "";
	validateAgentRequest({
		method: c.req.method,
		name,
		id,
		registeredAgents: registeredAgentsForTransport(rt)
	});
	const request = c.req.raw.clone();
	return runAttachedMiddleware(c, rt.agentRouteMiddleware?.[name], async () => {
		if (c.req.method === "GET" || c.req.method === "HEAD") {
			const streamPath = agentStreamPath(name, id);
			if (isNodeTarget(rt)) return nodeStreamReadResponse(rt, c.req.method, streamPath, request);
			if (isCloudflareTarget(rt)) {
				if (!rt.routeAgentRequest) throw new Error("[flue] Cloudflare runtime is missing agent route forwarding.");
				const response = await rt.routeAgentRequest(request, c.env, {
					agentName: name,
					instanceId: id
				});
				if (response) return response;
				throw new RouteNotFoundError({
					method: c.req.method,
					path: new URL(c.req.url).pathname
				});
			}
			const response = await requireCustomTarget(rt).routing.forward(request, {
				kind: "agent",
				agentName: name,
				instanceId: id
			});
			if (response) return response;
			throw new RouteNotFoundError({
				method: c.req.method,
				path: new URL(c.req.url).pathname
			});
		}
		if (isNodeTarget(rt)) {
			const admitAttachedSubmission = rt.createAdmission?.[name]?.(id);
			if (!admitAttachedSubmission) throw new Error("[flue] Node runtime is missing agent admission configuration.");
			return handleAgentRequest({
				request,
				id,
				agentName: name,
				eventStreamStore: requireNodeEventStreamStore(rt),
				admitAttachedSubmission
			});
		}
		if (isCloudflareTarget(rt)) {
			if (!rt.routeAgentRequest) throw new Error("[flue] Cloudflare runtime is missing agent route forwarding.");
			const response = await rt.routeAgentRequest(request, c.env, {
				agentName: name,
				instanceId: id
			});
			if (response) return response;
			throw new RouteNotFoundError({
				method: c.req.method,
				path: new URL(c.req.url).pathname
			});
		}
		const response = await requireCustomTarget(rt).routing.forward(request, {
			kind: "agent",
			agentName: name,
			instanceId: id
		});
		if (response) return response;
		throw new RouteNotFoundError({
			method: c.req.method,
			path: new URL(c.req.url).pathname
		});
	});
};
const channelRouteHandler = async (c) => {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	const name = c.req.param("name") ?? "";
	const remainder = c.req.param("suffix") ?? "";
	const suffix = remainder.length > 0 ? `/${remainder}` : "";
	const routes = rt.channelHandlers?.[name];
	if (!routes || suffix.length === 0) throw new RouteNotFoundError({
		method: c.req.method,
		path: new URL(c.req.url).pathname
	});
	const handler = routes[`${c.req.method} ${suffix}`];
	if (!handler) {
		const allowed = Object.keys(routes).filter((key) => key.endsWith(` ${suffix}`)).map((key) => key.slice(0, key.indexOf(" ")));
		if (allowed.length > 0) throw new MethodNotAllowedError({
			method: c.req.method,
			allowed
		});
		throw new RouteNotFoundError({
			method: c.req.method,
			path: new URL(c.req.url).pathname
		});
	}
	const response = normalizeFetchResponse(await handler(c));
	if (!response) throw new TypeError(`[flue] Channel "${name}" handler for ${c.req.method} ${suffix} must return a Response.`);
	return response;
};
function normalizeFetchResponse(value) {
	if (value instanceof globalThis.Response) return value;
	if (Object.prototype.toString.call(value) !== "[object Response]") return void 0;
	if (typeof value !== "object" || value === null) return void 0;
	try {
		const response = value;
		if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599 || typeof response.statusText !== "string" || typeof response.headers?.entries !== "function" || response.body !== null && typeof response.body !== "object") return;
		return new globalThis.Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers: new Headers(response.headers)
		});
	} catch {
		return;
	}
}
const runStreamReadHandler = async (c) => {
	const rt = requiredRuntime();
	const method = c.req.method;
	if (method !== "GET" && method !== "HEAD") throw new MethodNotAllowedError({
		method,
		allowed: ["GET", "HEAD"]
	});
	const runId = c.req.param("runId") ?? "";
	const pointer = await findRunPointer(rt, c.env, runId);
	const workflowName = pointer && isRegisteredWorkflow(rt, pointer.workflowName) ? pointer.workflowName : void 0;
	return runAttachedMiddleware(c, workflowName === void 0 ? void 0 : rt.workflowRouteMiddleware?.[workflowName], async () => {
		if (workflowName === void 0) throw new RunNotFoundError({ runId });
		const wantsMeta = method === "GET" && new URL(c.req.url).searchParams.has("meta");
		if (isNodeTarget(rt)) {
			if (wantsMeta) return handleRunRouteRequest({
				runStore: rt.runStore,
				workflowName,
				runId
			});
			return nodeStreamReadResponse(rt, method, runStreamPath(runId), c.req.raw);
		}
		const response = isCloudflareTarget(rt) ? await rt.routeRunRequest?.(c.req.raw, c.env, {
			workflowName,
			runId
		}) : await requireCustomTarget(rt).routing.forward(c.req.raw, {
			kind: "run",
			workflowName,
			runId
		});
		if (response) return response;
		throw new RouteNotFoundError({
			method,
			path: new URL(c.req.url).pathname
		});
	});
};
/** Serve run metadata (`RunRecord`) for a workflow-scoped run lookup. */
async function handleRunRouteRequest(opts) {
	if (!opts.runStore) throw new RunStoreUnavailableError();
	const run = await opts.runStore.getRun(opts.runId);
	if (!run || run.workflowName !== opts.workflowName) throw new RunNotFoundError({ runId: opts.runId });
	return new Response(JSON.stringify(run), { headers: { "content-type": "application/json" } });
}
function lazyOpenApiRouteHandler(app, getOptions) {
	return (c, next) => openAPIRouteHandler(app, getOptions())(c, next);
}
/**
* Resolve the event stream store on a Node-target runtime. The generated
* Node entry always constructs one, so a missing store is a wiring bug —
* fail loudly instead of masquerading as a missing stream/run.
*/
function requireNodeEventStreamStore(rt) {
	if (!rt.eventStreamStore) throw new Error("[flue] Node runtime configured without an event stream store. The generated Node entry always provides one — this indicates a misconfigured runtime.");
	return rt.eventStreamStore;
}
/** Serve a DS stream HEAD/GET from the Node runtime's store. */
function nodeStreamReadResponse(rt, method, streamPath, request) {
	const store = requireNodeEventStreamStore(rt);
	if (method === "HEAD") return handleStreamHead(store, streamPath);
	return handleStreamRead({
		store,
		path: streamPath,
		request
	});
}
/**
* Resolve a run pointer from the configured store/index, or `null` when no
* run with this id is recorded. Throws {@link RunStoreUnavailableError} when
* the runtime has no run store configured (a wiring problem, not a
* resource-existence outcome).
*/
async function findRunPointer(rt, env, runId) {
	if (isCloudflareTarget(rt)) {
		if (!rt.createRunIndexForRequest || !rt.routeRunRequest) throw new RunStoreUnavailableError();
		const index = rt.createRunIndexForRequest(env);
		if (!index) throw new RunStoreUnavailableError();
		return index.lookupRun(runId);
	}
	if (!isNodeTarget(rt)) {
		const index = requireCustomTarget(rt).routing.runIndex;
		if (!index) throw new RunStoreUnavailableError();
		return index.lookupRun(runId);
	}
	if (!rt.runStore) throw new RunStoreUnavailableError();
	return rt.runStore.lookupRun(runId);
}
function isNodeTarget(rt) {
	return rt.target === "node";
}
function isCloudflareTarget(rt) {
	return rt.target === "cloudflare";
}
function requireCustomTarget(rt) {
	if (rt.target === "node" || rt.target === "cloudflare") throw new Error("[flue] Internal target dispatch expected a custom target.");
	return rt.target;
}
function isRegisteredWorkflow(rt, workflowName) {
	return (rt.manifest?.workflows ?? []).some((workflow) => workflow.name === workflowName);
}
function requiredRuntime() {
	if (!runtimeConfig) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	return runtimeConfig;
}
async function runAttachedMiddleware(c, middleware, handle) {
	if (!middleware) return handle();
	const finalizedBefore = c.finalized;
	const responseBefore = finalizedBefore ? c.res : void 0;
	let continued = false;
	const response = await middleware(c, async () => {
		if (continued) throw new Error("next() called multiple times");
		continued = true;
		const handled = await handle();
		if (handled) c.res = handled;
	});
	if (response) return response;
	if (continued || c.finalized && (!finalizedBefore || c.res !== responseBefore)) return c.res;
	throw new Error("Context is not finalized. Did you forget to return a Response object or await next()?");
}
function normalizeAttachedRequest(request, pathname) {
	const url = new URL(request.url);
	url.pathname = pathname;
	return new Request(url, request);
}
function registeredAgentsForTransport(rt) {
	return (rt.manifest?.agents ?? []).filter((agent) => agent.transports.http === true).map((agent) => agent.name);
}
function registeredWorkflowsForTransport(rt) {
	return (rt.manifest?.workflows ?? []).filter((workflow) => workflow.transports.http === true).map((workflow) => workflow.name);
}
//#endregion
export { getFlueRuntime as a, handleStreamRead as c, flue as i, createDefaultFlueApp as n, handleRunRouteRequest as o, dispatch as r, handleStreamHead as s, configureFlueRuntime as t };
