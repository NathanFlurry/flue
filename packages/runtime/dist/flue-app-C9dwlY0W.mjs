import { C as RunStoreUnavailableError, G as WorkflowInputUnexpectedError, H as WorkflowAdmissionError, J as configureErrorRendering, K as WorkflowInvocationNotConfiguredError, Q as validateWorkflowRequest, S as RunNotFoundError, W as WorkflowInputSerializationError, X as toHttpResponse, Y as parseJsonBody, Z as validateAgentRequest, c as AttachmentsNotExposedError, g as MethodNotAllowedError, h as InvalidRequestError, j as StreamNotFoundError, q as WorkflowNotDiscoveredError, s as AttachmentNotFoundError, x as RouteNotFoundError, y as ProductEventVersionError } from "./errors-ka5QGsR9.mjs";
import { a as cloneJsonSerializable, t as assertToolDefinition } from "./tool-BezOmxip.mjs";
import { B as runStreamPath, C as reduceConversationRecords, D as toolResultOutput, G as isActionDefinition, H as interceptExecution, K as parseActionInput, L as agentStreamPath, N as generateWorkflowRunId, O as toolResultText, R as formatOffset, V as extractTraceCarrier, W as defineAction, c as projectConversationUi, q as runActionWithParsedInput, r as classifySignal, x as createReducedInstanceState, z as parseOffset } from "./conversation-projections-BKbw82D2.mjs";
import { A as InvocationQuerySchema, M as parseDeliveredMessage, a as isBufferedRunEvent, j as WorkflowRouteParamSchema, k as AgentRouteParamSchema, o as isStreamExcludedEvent } from "./run-store-CxvjAXN1.mjs";
import * as v from "valibot";
import { Hono } from "hono";
import { validator } from "hono-openapi";
//#region src/agent-definition.ts
const agentDefinitions = /* @__PURE__ */ new WeakSet();
const VALID_THINKING_LEVELS = {
	off: true,
	minimal: true,
	low: true,
	medium: true,
	high: true,
	xhigh: true
};
const AgentProfileSchema = v.strictObject({
	name: v.optional(v.string()),
	description: v.optional(v.string()),
	model: v.optional(v.string()),
	instructions: v.optional(v.string()),
	skills: v.optional(v.array(v.unknown())),
	tools: v.optional(v.array(v.unknown())),
	actions: v.optional(v.array(v.unknown())),
	subagents: v.optional(v.array(v.unknown())),
	thinkingLevel: v.optional(v.string()),
	compaction: v.optional(v.union([v.literal(false), v.looseObject({})])),
	durability: v.optional(v.looseObject({}))
}, (issue) => issue.expected === "never" ? `received unknown agent profile field ${issue.received}` : issue.message);
const AGENT_RUNTIME_FIELDS = new Set([
	...Object.keys(AgentProfileSchema.entries),
	"profile",
	"cwd",
	"sandbox"
].filter((field) => field !== "name"));
/**
* Validates and returns a reusable agent profile. Use profiles as the baseline
* for an agent definition or as named subagents available to `session.task()`.
*
* Throws when the profile contains unknown fields, invalid capabilities,
* duplicate capability names, or circular subagents.
*/
function defineAgentProfile(profile) {
	assertAgentProfile(profile, "defineAgentProfile()", /* @__PURE__ */ new WeakSet());
	return profile;
}
/**
* Defines an agent initializer. Default-export the returned value from an
* `agents/<name>.ts` module to define an addressable agent, or bind it to a
* workflow definition.
*
* The initializer runs whenever a runner initializes a root harness from the
* agent definition. Do not treat it as a one-time
* constructor for a persistent agent instance id. Return a runtime config
* object with `model: '<provider>/<model>'` or a profile with its own model
* field.
*/
function defineAgent(initialize) {
	if (typeof initialize !== "function") throw new Error("[flue] defineAgent() requires an initializer function.");
	const agent = Object.freeze({
		__flueAgentDefinition: true,
		initialize
	});
	agentDefinitions.add(agent);
	return agent;
}
/** @deprecated Renamed to {@link defineAgent}. */
function createAgent(initialize) {
	return defineAgent(initialize);
}
function isAgentDefinition(value) {
	return Boolean(value && typeof value === "object" && agentDefinitions.has(value));
}
function assertResolvedAgentProfile(profile, label) {
	assertAgentProfile(profile, label, /* @__PURE__ */ new WeakSet());
	return profile;
}
function resolveAgentProfile(options) {
	assertAgentRuntimeConfig(options);
	const profile = options?.profile;
	return {
		name: profile?.name,
		description: hasOwn(options, "description") ? options?.description : profile?.description,
		model: hasOwn(options, "model") ? options?.model : profile?.model,
		instructions: hasOwn(options, "instructions") ? options?.instructions : profile?.instructions,
		skills: mergeArrays(profile?.skills, options?.skills),
		tools: mergeArrays(profile?.tools, options?.tools),
		actions: mergeArrays(profile?.actions, options?.actions),
		subagents: mergeArrays(profile?.subagents, options?.subagents),
		thinkingLevel: hasOwn(options, "thinkingLevel") ? options?.thinkingLevel : profile?.thinkingLevel,
		compaction: hasOwn(options, "compaction") ? options?.compaction : profile?.compaction,
		durability: hasOwn(options, "durability") ? options?.durability : profile?.durability
	};
}
function extendAgentProfile(profile, extensions) {
	return {
		...profile,
		skills: mergeArrays(profile.skills, extensions.skills),
		tools: mergeArrays(profile.tools, extensions.tools),
		actions: mergeArrays(profile.actions, extensions.actions),
		subagents: mergeArrays(profile.subagents, extensions.subagents)
	};
}
function hasOwn(value, key) {
	return Boolean(value && Object.hasOwn(value, key));
}
function mergeArrays(base, additions) {
	if (base === void 0 && additions === void 0) return void 0;
	return [...base ?? [], ...additions ?? []];
}
function assertAgentRuntimeConfig(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("[flue] defineAgent() initializer must return an agent runtime config object.");
	for (const key of Object.keys(value)) if (!AGENT_RUNTIME_FIELDS.has(key)) throw new Error(`[flue] defineAgent() initializer returned unknown runtime config field "${key}".`);
	if (value.profile !== void 0) assertAgentProfile(value.profile, "defineAgent() profile", /* @__PURE__ */ new WeakSet());
}
function assertAgentProfile(value, label, activeDefinitions) {
	const parsed = v.safeParse(AgentProfileSchema, value);
	if (!parsed.success) throw new Error(`[flue] ${label} requires a valid agent profile: ${formatIssues(parsed.issues)}.`);
	const definition = parsed.output;
	const source = value;
	if (activeDefinitions.has(source)) throw new Error(`[flue] ${label} must not contain circular subagents.`);
	activeDefinitions.add(source);
	if (definition.name !== void 0) assertAgentName(definition.name, `${label} name`);
	if (definition.description !== void 0) assertNonEmptyString(definition.description, `${label} description`);
	assertThinkingLevel(definition.thinkingLevel, label);
	assertCompaction(definition.compaction, label);
	assertDurability(definition.durability, label);
	assertTools(definition.tools, label);
	assertActions(definition.actions, label);
	assertSkills(definition.skills, label);
	assertSubagents(definition.subagents, label, activeDefinitions);
	assertUniqueNames(definition.tools, `${label} tools`, "tool");
	assertUniqueNames(definition.actions, `${label} actions`, "action");
	assertUniqueNames(definition.skills, `${label} skills`, "skill");
	assertUniqueNames(definition.subagents, `${label} subagents`, "subagent");
	activeDefinitions.delete(source);
}
function assertThinkingLevel(value, label) {
	if (value !== void 0 && !(value in VALID_THINKING_LEVELS)) throw new Error(`[flue] ${label} thinkingLevel must be one of: ${Object.keys(VALID_THINKING_LEVELS).join(", ")}.`);
}
function assertCompaction(definition, label) {
	if (definition === void 0 || definition === false) return;
	for (const key of Object.keys(definition)) if (key !== "reserveTokens" && key !== "keepRecentTokens" && key !== "model") throw new Error(`[flue] ${label} compaction received unknown field "${key}".`);
	assertTokenCount(definition.reserveTokens, `${label} compaction.reserveTokens`);
	assertTokenCount(definition.keepRecentTokens, `${label} compaction.keepRecentTokens`);
	if (definition.model !== void 0 && typeof definition.model !== "string") throw new Error(`[flue] ${label} compaction.model must be a string.`);
}
function assertDurability(definition, label) {
	if (definition === void 0) return;
	for (const key of Object.keys(definition)) if (key !== "maxAttempts" && key !== "timeoutMs") throw new Error(`[flue] ${label} durability received unknown field "${key}".`);
	assertPositiveInteger(definition.maxAttempts, `${label} durability.maxAttempts`);
	assertPositiveInteger(definition.timeoutMs, `${label} durability.timeoutMs`);
}
function assertPositiveInteger(value, label) {
	if (value === void 0) return;
	if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) throw new Error(`[flue] ${label} must be a positive integer.`);
}
function assertTokenCount(value, label) {
	if (value === void 0) return;
	if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) throw new Error(`[flue] ${label} must be a non-negative integer.`);
}
function assertTools(values, label) {
	for (const [index, value] of values?.entries() ?? []) assertToolDefinition(value, `${label} tools[${index}]`);
}
function assertActions(values, label) {
	for (const [index, value] of values?.entries() ?? []) if (!isActionDefinition(value)) throw new Error(`[flue] ${label} actions[${index}] must be created with defineAction().`);
}
function assertSkills(values, label) {
	for (const [index, value] of values?.entries() ?? []) {
		if (!value || typeof value !== "object") throw new Error(`[flue] ${label} skills[${index}] must be a skill definition object.`);
		const skill = value;
		assertNonEmptyString(skill.name, `${label} skills[${index}].name`);
		assertNonEmptyString(skill.description, `${label} skills[${index}].description`);
	}
}
function assertSubagents(values, label, activeDefinitions) {
	for (const [index, value] of values?.entries() ?? []) {
		if (!value || typeof value !== "object") throw new Error(`[flue] ${label} subagents[${index}] must be an agent definition object.`);
		const subagent = value;
		assertAgentName(subagent.name, `${label} subagents[${index}].name`);
		if (subagent.durability !== void 0) throw new Error(`[flue] ${label} subagents[${index}] must not declare durability. Delegated task sessions run inside the parent operation; configure durability on the agent definition instead.`);
		assertAgentProfile(value, `${label} subagents[${index}]`, activeDefinitions);
	}
}
function assertAgentName(value, label) {
	assertNonEmptyString(value, label);
	if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(value)) throw new Error(`[flue] ${label} must start with a letter and contain only letters, numbers, "_", or "-".`);
}
function assertNonEmptyString(value, label) {
	if (typeof value !== "string" || value.trim().length === 0) throw new Error(`[flue] ${label} must be a non-empty string.`);
}
function assertUniqueNames(values, label, kind) {
	if (!values) return;
	const seen = /* @__PURE__ */ new Set();
	for (const value of values) {
		const name = value.name;
		if (!name) continue;
		if (seen.has(name)) throw new Error(`[flue] ${label} must not contain duplicate ${kind} name "${name}".`);
		seen.add(name);
	}
}
function formatIssues(issues) {
	return issues.map((issue) => issue.message).join("; ");
}
//#endregion
//#region src/runtime/dispatch.ts
async function enqueueDispatch(options) {
	const agent = options.request.agent;
	const message = validateDispatchRequest(options.request, agent, options.rt);
	return options.dispatchQueue.enqueue({
		dispatchId: crypto.randomUUID(),
		agent,
		id: options.request.id,
		message,
		acceptedAt: (/* @__PURE__ */ new Date()).toISOString()
	});
}
function validateDispatchRequest(request, agent, rt) {
	if (typeof agent !== "string" || agent.trim() === "") throw new Error("[flue] dispatch() requires a non-empty target agent.");
	if (typeof request.id !== "string" || request.id.trim() === "") throw new Error("[flue] dispatch() requires a non-empty \"id\" target agent instance id.");
	if (!agentExists(rt, agent)) throw new Error(`[flue] dispatch() target agent "${agent}" is not registered.`);
	return parseDeliveredMessage(request.message);
}
function agentExists(rt, agentName) {
	return rt.agents.some((agent) => agent.name === agentName);
}
//#endregion
//#region src/product-event.ts
function assertProductEventV3(value) {
	const version = value && typeof value === "object" ? value.v : void 0;
	if (version !== 3) throw new ProductEventVersionError({ storedVersion: version });
}
//#endregion
//#region src/workflow-definition.ts
const WORKFLOW_DEFINITIONS_KEY = Symbol.for("@flue/runtime/workflow-definitions");
const runtimeGlobal = globalThis;
if (!runtimeGlobal[WORKFLOW_DEFINITIONS_KEY]) runtimeGlobal[WORKFLOW_DEFINITIONS_KEY] = /* @__PURE__ */ new WeakSet();
const workflowDefinitions = runtimeGlobal[WORKFLOW_DEFINITIONS_KEY];
function defineWorkflow(options) {
	if (!options || typeof options !== "object") throw new Error("[flue] defineWorkflow() requires a workflow definition object.");
	if (!isAgentDefinition(options.agent)) throw new Error("[flue] defineWorkflow({ agent }) requires an AgentDefinition.");
	const hasAction = Object.hasOwn(options, "action") && options.action !== void 0;
	if (hasAction === (Object.hasOwn(options, "run") && options.run !== void 0)) throw new Error("[flue] defineWorkflow() requires exactly one of action or run.");
	if (hasAction) {
		if (!isActionDefinition(options.action)) throw new Error("[flue] defineWorkflow({ action }) requires an Action.");
		if (Object.hasOwn(options, "input") || Object.hasOwn(options, "output")) throw new Error("[flue] defineWorkflow({ action }) does not accept input or output.");
		return makeWorkflowDefinition(options.agent, options.action);
	}
	const action = defineAction({
		name: "workflow",
		description: "Workflow-private action.",
		input: options.input,
		output: options.output,
		run: options.run
	});
	return makeWorkflowDefinition(options.agent, action);
}
function makeWorkflowDefinition(agent, action) {
	const workflow = Object.freeze({
		__flueWorkflowDefinition: true,
		agent,
		action
	});
	workflowDefinitions.add(workflow);
	return workflow;
}
function isWorkflowDefinition(value) {
	return Boolean(value && typeof value === "object" && workflowDefinitions.has(value));
}
//#endregion
//#region src/runtime/handle-agent.ts
/** Shared per-agent HTTP dispatcher for the Node and Cloudflare targets. */
function assertWorkflowDefinition(value, name) {
	if (!isWorkflowDefinition(value)) throw new Error(`[flue] Workflow "${name}" must default-export defineWorkflow(...).`);
}
function assertAgentDispatchAdmissionInput(input) {
	if (!isDispatchInput(input)) throw new Error("[flue] Internal dispatch admission received an invalid payload.");
}
function isDispatchInput(value) {
	if (!value || typeof value !== "object") return false;
	const input = value;
	return typeof input.dispatchId === "string" && input.dispatchId.trim() !== "" && typeof input.agent === "string" && input.agent.trim() !== "" && typeof input.id === "string" && input.id.trim() !== "" && !!input.message && typeof input.message === "object" && typeof input.acceptedAt === "string" && input.acceptedAt.trim() !== "";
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
* Admission is fire-and-forget: it returns accepted stream coordinates.
* Events are available via the DS stream read endpoint (GET on the same URL).
*/
async function handleAgentRequest(opts) {
	const { request } = opts;
	try {
		if (new URL(request.url).searchParams.has("wait")) throw new InvalidRequestError({ reason: "Agent prompts are fire-and-forget and do not support `?wait=result`. Await completion with the SDK client's `agents.wait()`, or read the conversation stream (GET this URL)." });
		const message = parseDeliveredMessage(await parseJsonBody(request));
		const traceCarrier = extractTraceCarrier(request.headers);
		const streamUrl = invocationStreamUrl(request);
		const receipt = await opts.admitAttachedSubmission(message, traceCarrier);
		return admissionResponse({
			streamUrl,
			offset: receipt.offset,
			submissionId: receipt.submissionId
		}, streamUrl, receipt.offset);
	} catch (err) {
		return toHttpResponse(err);
	}
}
async function handleWorkflowRequest(opts) {
	const { request, workflowName, workflow, createContext, runStore, eventStreamStore } = opts;
	const startWorkflowAdmission = opts.startWorkflowAdmission ?? defaultStartWorkflowAdmission;
	const runId = opts.runId ?? generateWorkflowRunId();
	try {
		const input = await parseJsonBody(request);
		parseActionInput(workflow.action, input);
		const wait = new URL(request.url).searchParams.get("wait");
		const execution = await prepareWorkflowExecution({
			workflowName,
			runId,
			workflow,
			input,
			request,
			createContext,
			startWorkflowAdmission,
			runStore,
			eventStreamStore,
			activityGate: opts.activityGate
		});
		if (wait === "result") return await runSyncMode(execution);
		return await runWorkflowAdmissionMode(execution);
	} catch (err) {
		return toHttpResponse(err);
	}
}
async function prepareWorkflowExecution(opts) {
	const { workflowName, runId, workflow, input, request, traceCarrier = extractTraceCarrier(request.headers), createContext, startWorkflowAdmission, runStore, eventStreamStore, activityGate } = opts;
	if (!runStore) throw new RunStoreUnavailableError();
	const activityLease = activityGate?.enter();
	let lifecycle;
	try {
		lifecycle = await createWorkflowRunLifecycle({
			workflowName,
			runId,
			input,
			request,
			traceCarrier,
			createContext,
			runStore,
			eventStreamStore,
			requirePersistedAdmission: true
		});
	} catch (error) {
		activityLease?.release();
		throw error;
	}
	return {
		runId,
		runStore,
		lifecycle,
		startWorkflowAdmission,
		workflow,
		activityLease
	};
}
function startWorkflowExecution(execution) {
	if (execution.scheduling) return execution.scheduling;
	const { runId, lifecycle, workflow, startWorkflowAdmission } = execution;
	const run = () => withWorkflowRunLifecycle(lifecycle, () => executeWorkflowDefinition(workflow, lifecycle.ctx, lifecycle.input));
	try {
		const scheduling = startWorkflowAdmission(runId, run);
		const completion = Promise.resolve(scheduling.completion).finally(() => {
			execution.activityLease?.release();
			execution.activityLease = void 0;
		});
		completion.catch(() => void 0);
		execution.scheduling = {
			admitted: Promise.resolve(scheduling.admitted).catch(async (error) => {
				await emitRunEnd(lifecycle, {
					isError: true,
					error
				});
				throw error;
			}),
			completion
		};
	} catch (error) {
		execution.activityLease?.release();
		execution.activityLease = void 0;
		const completion = Promise.reject(error);
		completion.catch(() => void 0);
		execution.scheduling = {
			admitted: emitRunEnd(lifecycle, {
				isError: true,
				error
			}).then(() => {
				throw error;
			}),
			completion
		};
	}
	return execution.scheduling;
}
async function detachWorkflowExecution(execution) {
	const scheduling = startWorkflowExecution(execution);
	scheduling.completion.catch((error) => {
		console.error("[flue] Workflow run failed:", execution.runId, error);
	});
	await scheduling.admitted;
}
async function admitDetachedWorkflow(opts) {
	const runId = opts.runId ?? generateWorkflowRunId();
	await detachWorkflowExecution(await prepareWorkflowExecution({
		workflowName: opts.workflowName,
		runId,
		workflow: opts.workflow,
		input: opts.input,
		request: opts.request,
		createContext: opts.createContext,
		startWorkflowAdmission: opts.startWorkflowAdmission ?? defaultStartWorkflowAdmission,
		runStore: opts.runStore,
		eventStreamStore: opts.eventStreamStore,
		activityGate: opts.activityGate
	}));
	return { runId };
}
async function runWorkflowAdmissionMode(execution) {
	await detachWorkflowExecution(execution);
	return new Response(JSON.stringify({ runId: execution.runId }), {
		status: 202,
		headers: { "content-type": "application/json" }
	});
}
async function failRecoveredRun(opts) {
	const events = await readRecoveryEvents(opts);
	const terminalEvent = findTerminalRunEvent(events);
	const run = await opts.runStore?.getRun(opts.runId);
	if (terminalEvent || run && run.status !== "active") {
		await reconcileTerminalRun(opts, run, terminalEvent);
		return;
	}
	const initialEventIndex = events.reduce((nextIndex, event) => Number.isSafeInteger(event.eventIndex) && event.eventIndex >= nextIndex ? event.eventIndex + 1 : nextIndex, 0);
	const startedAt = run?.startedAt ?? (/* @__PURE__ */ new Date()).toISOString();
	const startedAtMs = Date.parse(startedAt);
	const startEvent = events.find((event) => event.type === "run_start");
	const input = run?.input !== void 0 ? run.input : startEvent?.input;
	if (!run) await safeRunStore("createRun(recovery)", () => opts.runStore?.createRun({
		runId: opts.runId,
		workflowName: opts.workflowName,
		startedAt,
		input
	}));
	await opts.eventStreamStore.createStream(runStreamPath(opts.runId));
	const lifecycle = {
		...opts,
		traceCarrier: run?.traceCarrier,
		input,
		ctx: opts.createContext({
			runId: opts.runId,
			request: opts.request,
			initialEventIndex
		}),
		startedAt,
		startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : Date.now()
	};
	await interceptExecution({
		type: "workflow",
		runId: opts.runId,
		workflowName: opts.workflowName,
		phase: "resume",
		startedAt: lifecycle.startedAt
	}, {
		eventContext: lifecycle.ctx,
		runId: opts.runId,
		traceCarrier: run?.traceCarrier
	}, async () => {
		const flushFanout = subscribeRunFanout(lifecycle);
		emitRunResume(lifecycle);
		await flushFanout();
		await emitRunEnd(lifecycle, {
			isError: true,
			error: opts.error
		});
	});
}
async function readRecoveryEvents(opts) {
	const streamPath = runStreamPath(opts.runId);
	const events = [];
	let offset = "-1";
	while (true) {
		const result = await opts.eventStreamStore.readEvents(streamPath, { offset });
		for (const event of result.events) {
			assertProductEventV3(event.data);
			events.push(event.data);
		}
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
		input: void 0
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
async function runSyncMode(execution) {
	const scheduling = startWorkflowExecution(execution);
	await scheduling.admitted;
	const result = await scheduling.completion;
	return new Response(JSON.stringify({
		result: result === void 0 ? null : result,
		runId: execution.runId
	}), { headers: { "content-type": "application/json" } });
}
async function invokeWorkflowAttached(opts) {
	parseActionInput(opts.workflow.action, opts.input);
	const lifecycle = await createWorkflowRunLifecycle({
		workflowName: opts.workflowName,
		runId: opts.runId,
		input: opts.input,
		request: opts.request,
		traceCarrier: extractTraceCarrier(opts.request.headers),
		createContext: opts.createContext,
		runStore: opts.runStore,
		eventStreamStore: opts.eventStreamStore
	});
	const { ctx } = lifecycle;
	if (opts.onEvent) ctx.setEventCallback(opts.onEvent);
	try {
		const result = await withWorkflowRunLifecycle(lifecycle, () => executeWorkflowDefinition(opts.workflow, ctx, opts.input));
		return {
			runId: opts.runId,
			result
		};
	} finally {
		ctx.setEventCallback(void 0);
	}
}
async function executeWorkflowDefinition(workflow, ctx, input) {
	const parsedInput = parseActionInput(workflow.action, input);
	const harness = await ctx.initializeRootHarness(workflow.agent);
	try {
		return await runActionWithParsedInput(workflow.action, {
			harness,
			log: ctx.log
		}, parsedInput);
	} finally {
		await harness.close();
	}
}
async function createWorkflowRunLifecycle(options) {
	const startedAtMs = Date.now();
	const startedAt = new Date(startedAtMs).toISOString();
	const ctx = options.createContext({
		runId: options.runId,
		request: options.request
	});
	const runStore = options.runStore;
	const workflowName = options.workflowName;
	try {
		if (runStore) await persistRunAdmission("createRun", options.requirePersistedAdmission === true, () => runStore.createRun({
			runId: options.runId,
			workflowName,
			startedAt,
			input: options.input,
			traceCarrier: options.traceCarrier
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
	try {
		await options.eventStreamStore.createStream(runStreamPath(options.runId));
	} catch (error) {
		if (runStore) {
			const endedAtMs = Date.now();
			await runStore.endRun({
				runId: options.runId,
				endedAt: new Date(endedAtMs).toISOString(),
				isError: true,
				durationMs: endedAtMs - startedAtMs,
				error: serializeError(error)
			});
		}
		throw error;
	}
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
	return interceptExecution({
		type: "workflow",
		runId: lifecycle.runId,
		workflowName: lifecycle.workflowName,
		phase: "start",
		startedAt: lifecycle.startedAt
	}, {
		eventContext: lifecycle.ctx,
		runId: lifecycle.runId,
		traceCarrier: lifecycle.traceCarrier
	}, async () => {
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
	});
}
function emitRunStart(lifecycle) {
	lifecycle.ctx.emitEvent({
		type: "run_start",
		runId: lifecycle.runId,
		workflowName: lifecycle.workflowName,
		startedAt: lifecycle.startedAt,
		input: lifecycle.input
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
const defaultStartWorkflowAdmission = (_runId, run) => ({
	admitted: Promise.resolve(),
	completion: Promise.resolve().then(run)
});
//#endregion
//#region src/conversation-public.ts
const DEFAULT_HARNESS = "default";
const DEFAULT_SESSION = "default";
function selectRootConversation(state) {
	const roots = [...state.conversations.values()].filter((conversation) => conversation.kind === "root");
	return roots.find((conversation) => conversation.harness === DEFAULT_HARNESS && conversation.session === DEFAULT_SESSION) ?? roots[0];
}
function projectAgentConversationSnapshot(state) {
	const conversation = selectRootConversation(state);
	if (!conversation) return void 0;
	const ui = projectConversationUi(conversation, state.recordsThroughOffset);
	return {
		v: 1,
		conversationId: conversation.conversationId,
		offset: ui.streamOffset,
		messages: ui.messages,
		settlements: projectSettlements(state, conversation.conversationId)
	};
}
function projectAgentConversationBatch(options) {
	const conversation = selectRootConversation(options.state) ?? (options.previousState ? selectRootConversation(options.previousState) : void 0);
	if (!conversation) return [];
	const conversationId = conversation.conversationId;
	const relevant = options.records.filter((record) => record.conversationId === conversationId);
	if (relevant.length === 0) return [];
	if (relevant.some(requiresSnapshotReset)) {
		const snapshot = projectAgentConversationSnapshot(options.state);
		return snapshot ? withPositions([{
			type: "conversation-reset",
			conversationId,
			snapshot
		}], options.batchOrdinal) : [];
	}
	return withPositions(relevant.flatMap((record) => encodeRecord(record, conversationId, options.state)), options.batchOrdinal);
}
/**
* Stamp each chunk with its position within the batch. Index is the chunk's
* order in the batch's projection (a single record may fan out to several
* chunks), so `{ batch, index }` is globally unique and monotonic across the
* conversation. This is the identity consumers dedupe on under redelivery.
*/
function withPositions(bodies, batch) {
	return bodies.map((body, index) => ({
		...body,
		position: {
			batch,
			index
		}
	}));
}
function requiresSnapshotReset(record) {
	return record.type === "conversation_created" || record.type === "compaction";
}
function encodeRecord(record, conversationId, state) {
	switch (record.type) {
		case "user_message": return [{
			type: "message-appended",
			conversationId,
			message: {
				id: record.messageId,
				role: "user",
				purpose: "user",
				display: "visible",
				...record.submissionId ? { submissionId: record.submissionId } : {},
				...record.turnId ? { turnId: record.turnId } : {},
				metadata: { timestamp: record.timestamp },
				parts: record.content.map((content) => content.type === "text" ? {
					type: "text",
					text: content.text,
					state: "done"
				} : {
					type: "file",
					mediaType: content.attachment.mimeType,
					id: content.attachment.id,
					size: content.attachment.size,
					...content.attachment.filename ? { filename: content.attachment.filename } : {}
				})
			}
		}];
		case "signal": {
			const { purpose, display } = classifySignal(record.signalType);
			const signal = {
				...record.tagName ? { tagName: record.tagName } : {},
				...record.attributes ? { attributes: record.attributes } : {}
			};
			return [{
				type: "message-appended",
				conversationId,
				message: {
					id: record.messageId,
					role: "system",
					purpose,
					display,
					...record.submissionId ? { submissionId: record.submissionId } : {},
					...record.turnId ? { turnId: record.turnId } : {},
					...Object.keys(signal).length > 0 ? { signal } : {},
					metadata: { timestamp: record.timestamp },
					parts: [{
						type: "text",
						text: record.content,
						state: "done"
					}]
				}
			}];
		}
		case "assistant_message_started": return [{
			type: "message-started",
			conversationId,
			messageId: record.messageId,
			timestamp: record.timestamp,
			...record.submissionId ? { submissionId: record.submissionId } : {},
			...record.turnId ? { turnId: record.turnId } : {},
			...typeof record.modelInfo.provider === "string" && typeof record.modelInfo.model === "string" ? { model: {
				provider: record.modelInfo.provider,
				id: record.modelInfo.model
			} } : {}
		}];
		case "assistant_text_delta": return [{
			type: "message-delta",
			conversationId,
			messageId: record.messageId,
			kind: "text",
			delta: record.delta
		}];
		case "assistant_reasoning_delta": return [{
			type: "message-delta",
			conversationId,
			messageId: record.messageId,
			kind: "reasoning",
			delta: record.delta
		}];
		case "assistant_tool_call": return [{
			type: "tool-input",
			conversationId,
			messageId: record.messageId,
			toolCallId: record.toolCallId,
			toolName: record.name,
			input: record.arguments
		}];
		case "assistant_message_completed": return [{
			type: "message-completed",
			conversationId,
			messageId: record.messageId,
			...record.usage ? { usage: record.usage } : {}
		}];
		case "tool_results_committed": return record.outcomeIds.flatMap((outcomeId) => encodeToolOutcome(outcomeId, conversationId, record, state));
		case "submission_settled": return record.submissionId ? [{
			type: "submission-settled",
			conversationId,
			submissionId: record.submissionId,
			outcome: record.outcome,
			...record.error === void 0 ? {} : { error: record.error }
		}] : [];
		default: return [];
	}
}
function encodeToolOutcome(outcomeId, conversationId, commit, state) {
	const outcome = state.recordsById.get(outcomeId);
	if (outcome?.type !== "tool_outcome" || outcome.conversationId !== commit.conversationId || outcome.harness !== commit.harness || outcome.session !== commit.session) return [];
	return outcome.isError ? [{
		type: "tool-output-error",
		conversationId,
		toolCallId: outcome.toolCallId,
		errorText: toolResultText(outcome.content),
		...outcome.durationMs !== void 0 ? { durationMs: outcome.durationMs } : {}
	}] : [{
		type: "tool-output",
		conversationId,
		toolCallId: outcome.toolCallId,
		output: outcome.output !== void 0 ? outcome.output : toolResultOutput(outcome.content),
		...outcome.durationMs !== void 0 ? { durationMs: outcome.durationMs } : {}
	}];
}
function projectSettlements(state, conversationId) {
	return [...state.recordsById.values()].filter((record) => record.conversationId === conversationId && record.type === "submission_settled" && typeof record.submissionId === "string").map((record) => ({
		submissionId: record.submissionId,
		outcome: record.outcome,
		...record.error === void 0 ? {} : { error: record.error }
	}));
}
//#endregion
//#region src/conversation-reader.ts
async function loadReducedConversationState(options) {
	let state = createReducedInstanceState();
	let offset = "-1";
	while (true) {
		const read = await options.store.read(options.path, {
			offset,
			limit: 1e3
		});
		for (const batch of read.batches) {
			state = reduceConversationRecords(state, batch.records, batch.offset);
			offset = batch.offset;
		}
		if (read.upToDate) return state;
	}
}
async function loadReducedConversationPrefix(options) {
	let state = createReducedInstanceState();
	if (options.offset === "-1") return state;
	let offset = "-1";
	while (true) {
		const read = await options.store.read(options.path, {
			offset,
			limit: 1e3
		});
		for (const batch of read.batches) {
			state = reduceConversationRecords(state, batch.records, batch.offset);
			offset = batch.offset;
			if (offset === options.offset) return state;
		}
		if (read.upToDate) {
			await options.store.read(options.path, {
				offset: options.offset,
				limit: 1
			});
			throw new Error("[flue] Canonical conversation offset is not a batch boundary.");
		}
	}
}
//#endregion
//#region src/runtime/handle-conversation-routes.ts
const SECURITY_HEADERS$1 = {
	"X-Content-Type-Options": "nosniff",
	"Cross-Origin-Resource-Policy": "cross-origin"
};
const LONG_POLL_TIMEOUT_MS$1 = 3e4;
const DURABLE_POLL_INTERVAL_MS = 250;
const SSE_HEARTBEAT_MS$1 = 15e3;
async function handleAgentConversationRead(options) {
	const view = new URL(options.request.url).searchParams.get("view") ?? "history";
	if (view === "history") return historyResponse(options);
	if (view === "updates") return updatesResponse(options);
	return errorResponse(new InvalidRequestError({ reason: "Invalid agent conversation view. Use history or updates." }));
}
/**
* Serves the bytes of one attachment referenced by the default conversation.
*
* Resolves the agent instance's default conversation id and scopes the lookup to
* it, so attachments belonging to task/action child conversations are never
* served through the public route. The byte content is immutable (digest-keyed),
* hence the long-lived private cache. Reached only after the route's opt-in
* `attachments` middleware has run.
*/
async function handleAgentAttachmentRead(options) {
	if (!await options.conversationStore.getMeta(options.path)) return errorResponse(new StreamNotFoundError({ path: options.path }));
	const snapshot = projectAgentConversationSnapshot(await loadReducedConversationState({
		store: options.conversationStore,
		path: options.path
	}));
	if (!snapshot) return errorResponse(new StreamNotFoundError({ path: options.path }));
	const stored = await options.attachmentStore.get({
		streamPath: options.path,
		conversationId: snapshot.conversationId,
		attachmentId: options.attachmentId
	});
	if (!stored) return errorResponse(new AttachmentNotFoundError({ attachmentId: options.attachmentId }));
	return new Response(stored.bytes, { headers: {
		"content-type": stored.attachment.mimeType,
		"content-length": String(stored.attachment.size),
		"content-disposition": "inline",
		"cache-control": "private, max-age=31536000, immutable",
		"content-security-policy": "sandbox",
		...SECURITY_HEADERS$1
	} });
}
async function handleAgentConversationHead(store, path) {
	const meta = await store.getMeta(path);
	if (!meta) return headError(new StreamNotFoundError({ path }));
	return new Response(null, { headers: {
		"content-type": "application/json",
		"cache-control": "no-store",
		"Stream-Next-Offset": meta.nextOffset,
		"Stream-Up-To-Date": "true",
		...SECURITY_HEADERS$1
	} });
}
async function historyResponse(options) {
	const url = new URL(options.request.url);
	if (url.searchParams.has("offset") || url.searchParams.has("tail") || url.searchParams.has("live")) return errorResponse(new InvalidRequestError({ reason: "History reads do not accept offset, tail, or live parameters." }));
	if (!await options.store.getMeta(options.path)) return errorResponse(new StreamNotFoundError({ path: options.path }));
	const snapshot = projectAgentConversationSnapshot(await loadReducedConversationState({
		store: options.store,
		path: options.path
	}));
	if (!snapshot) return errorResponse(new StreamNotFoundError({ path: options.path }));
	return Response.json(snapshot, { headers: {
		"cache-control": "no-store",
		"Stream-Next-Offset": snapshot.offset,
		"Stream-Up-To-Date": "true",
		...SECURITY_HEADERS$1
	} });
}
async function updatesResponse(options) {
	const url = new URL(options.request.url);
	if (url.searchParams.has("tail")) return errorResponse(new InvalidRequestError({ reason: "Update streams do not accept tail." }));
	const offset = singleOffset(url);
	if (offset instanceof Response) return offset;
	const live = liveMode(url);
	if (live instanceof Response) return live;
	if (!await options.store.getMeta(options.path)) return errorResponse(new StreamNotFoundError({ path: options.path }));
	if (live === "sse") return sseResponse(options.store, options.path, offset, options.request.signal);
	let state = await loadReducedConversationPrefix({
		store: options.store,
		path: options.path,
		offset
	});
	let read = await options.store.read(options.path, { offset });
	if (live === "long-poll" && read.batches.length === 0) {
		const waited = await waitForData(options.store, options.path, offset, options.request.signal);
		if (waited === "aborted") return new Response(null, {
			status: 499,
			headers: SECURITY_HEADERS$1
		});
		read = waited;
	}
	const projected = projectRead(state, read);
	state = projected.state;
	return dsJsonResponse(projected.items, read, projected.offset);
}
function projectRead(initialState, read) {
	let state = initialState;
	const items = [];
	let offset = initialState.recordsThroughOffset;
	for (const batch of read.batches) {
		const previousState = state;
		state = reduceConversationRecords(state, batch.records, batch.offset);
		items.push(...projectAgentConversationBatch({
			state,
			previousState,
			records: batch.records,
			batchOrdinal: parseOffset(batch.offset)
		}));
		offset = batch.offset;
	}
	return {
		state,
		items,
		offset
	};
}
function dsJsonResponse(items, read, offset) {
	return Response.json(items, { headers: {
		"cache-control": "no-store",
		"Stream-Next-Offset": offset,
		...read.upToDate ? { "Stream-Up-To-Date": "true" } : {},
		...SECURITY_HEADERS$1
	} });
}
function sseResponse(store, path, offset, signal) {
	const encoder = new TextEncoder();
	let active = true;
	let unsubscribe = () => {};
	let heartbeat;
	const body = new ReadableStream({
		async start(controller) {
			let state = await loadReducedConversationPrefix({
				store,
				path,
				offset
			});
			let currentOffset = offset;
			let wake;
			unsubscribe = store.subscribe(path, () => wake?.());
			heartbeat = setInterval(() => {
				if (active) controller.enqueue(encoder.encode(": heartbeat\n\n"));
			}, SSE_HEARTBEAT_MS$1);
			const onAbort = () => {
				active = false;
				wake?.();
			};
			signal.addEventListener("abort", onAbort, { once: true });
			try {
				while (active) {
					const read = await store.read(path, { offset: currentOffset });
					const projected = projectRead(state, read);
					state = projected.state;
					if (projected.items.length > 0) controller.enqueue(encoder.encode(`event: data\ndata:${JSON.stringify(projected.items)}\n\n`));
					currentOffset = read.nextOffset;
					const control = {
						streamNextOffset: currentOffset,
						...read.upToDate ? { upToDate: true } : {}
					};
					controller.enqueue(encoder.encode(`event: control\ndata:${JSON.stringify(control)}\n\n`));
					if (!read.upToDate) continue;
					await new Promise((resolve) => {
						wake = resolve;
						setTimeout(resolve, LONG_POLL_TIMEOUT_MS$1);
					});
					wake = void 0;
				}
			} finally {
				active = false;
				unsubscribe();
				if (heartbeat) clearInterval(heartbeat);
				signal.removeEventListener("abort", onAbort);
				controller.close();
			}
		},
		cancel() {
			active = false;
			unsubscribe();
			if (heartbeat) clearInterval(heartbeat);
		}
	});
	return new Response(body, { headers: {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		...SECURITY_HEADERS$1
	} });
}
function singleOffset(url) {
	const offsets = url.searchParams.getAll("offset");
	if (offsets.length !== 1) return errorResponse(new InvalidRequestError({ reason: "Exactly one offset is required." }));
	const offset = offsets[0];
	if (offset !== "-1" && !/^\d+_\d+$/.test(offset)) return errorResponse(new InvalidRequestError({ reason: "Invalid offset format." }));
	return offset;
}
function liveMode(url) {
	const live = url.searchParams.get("live");
	if (live === null) return null;
	if (live === "long-poll" || live === "sse") return live;
	return errorResponse(new InvalidRequestError({ reason: "Invalid live mode. Use long-poll or sse." }));
}
async function waitForData(store, path, offset, signal) {
	if (signal.aborted) return "aborted";
	const deadline = Date.now() + LONG_POLL_TIMEOUT_MS$1;
	let pending = false;
	let wake;
	const unsubscribe = store.subscribe(path, () => {
		pending = true;
		wake?.();
	});
	const onAbort = () => wake?.();
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		while (true) {
			pending = false;
			const read = await store.read(path, { offset });
			if (signal.aborted) return "aborted";
			if (read.batches.length > 0 || Date.now() >= deadline) return read;
			if (pending) continue;
			await new Promise((resolve) => {
				let timer;
				const finish = () => {
					clearTimeout(timer);
					resolve();
				};
				wake = finish;
				timer = setTimeout(finish, Math.min(DURABLE_POLL_INTERVAL_MS, deadline - Date.now()));
				if (pending || signal.aborted) finish();
			});
			wake = void 0;
		}
	} finally {
		unsubscribe();
		signal.removeEventListener("abort", onAbort);
	}
}
function errorResponse(error) {
	return toHttpResponse(error);
}
function headError(error) {
	const response = toHttpResponse(error);
	return new Response(null, {
		status: response.status,
		headers: response.headers
	});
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
function publicEventData(_path, result) {
	return result.events.map((event) => {
		assertProductEventV3(event.data);
		return event.data;
	});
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
	const body = JSON.stringify(publicEventData(path, result));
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
	return new Response(JSON.stringify(publicEventData(path, result)), {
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
			const sseData = `event: data\n${encodeSseData(JSON.stringify(publicEventData(path, result)))}`;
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
//#region src/runtime/invoke.ts
async function invokeWorkflow(workflow, request, runtime) {
	if (!runtime) throw new WorkflowInvocationNotConfiguredError();
	const workflowName = runtime.workflows.find((record) => record.definition === workflow)?.name;
	if (!workflowName) throw new WorkflowNotDiscoveredError();
	if (!workflow.action.input && request.input !== void 0) throw new WorkflowInputUnexpectedError();
	let input;
	try {
		input = request.input === void 0 ? void 0 : cloneJsonSerializable(request.input, "invoke().input");
	} catch (cause) {
		throw new WorkflowInputSerializationError({ cause });
	}
	try {
		return await runtime.admitWorkflow({
			workflowName,
			input
		});
	} catch (cause) {
		if (cause instanceof WorkflowAdmissionError) throw cause;
		throw new WorkflowAdmissionError({
			workflow: workflowName,
			cause
		});
	}
}
//#endregion
//#region src/runtime/flue-app.ts
async function dispatch(agentOrRequest, maybeRequest) {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] dispatch() called before runtime was configured. This usually means it was used outside a Flue-built server entry.");
	return enqueueDispatch({
		request: isAgentDefinitionValue(agentOrRequest) ? resolveAgentDefinitionDispatchRequest(agentOrRequest, maybeRequest, rt) : agentOrRequest,
		dispatchQueue: rt.dispatchQueue,
		rt
	});
}
function invoke(workflow, request) {
	return invokeWorkflow(workflow, request, runtimeConfig);
}
function isAgentDefinitionValue(value) {
	return "__flueAgentDefinition" in value && value.__flueAgentDefinition === true && typeof value.initialize === "function";
}
function resolveAgentDefinitionDispatchRequest(agent, request, rt) {
	if (!request) throw new Error("[flue] dispatch(agent, request) requires a dispatch request.");
	const name = rt.agents.find((record) => record.definition === agent)?.name;
	if (!name) throw new Error("[flue] dispatch() target agent definition is not a discovered default-exported agent in this built application.");
	return {
		agent: name,
		id: request.id,
		message: request.message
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
* - `POST /agents/:name/:id` — send a prompt (202 admission; fire-and-forget only)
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
	app.post("/workflows/:name", validated("param", WorkflowRouteParamSchema), validated("query", InvocationQuerySchema), workflowRouteHandler);
	app.all("/workflows/:name", workflowRouteHandler);
	app.post("/agents/:name/:id", validated("param", AgentRouteParamSchema), agentRouteHandler);
	app.all("/agents/:name/:id/abort", abortRouteHandler);
	app.all("/agents/:name/:id/attachments/:attachmentId", attachmentsRouteHandler);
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
const workflowRouteHandler = async (c) => {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	const name = c.req.param("name") ?? "";
	validateWorkflowRequest({
		method: c.req.method,
		name,
		registeredWorkflows: rt.workflows.map((workflow) => workflow.name),
		httpWorkflows: registeredWorkflowsForTransport(rt)
	});
	const request = c.req.raw.clone();
	const record = rt.workflows.find((workflow) => workflow.name === name);
	return runAttachedMiddleware(c, record?.route, async () => {
		if (rt.target === "node") {
			if (!record) throw new Error("[flue] Node runtime is missing workflow configuration.");
			return handleWorkflowRequest({
				request,
				workflowName: name,
				workflow: record.definition,
				createContext: rt.createWorkflowContext,
				runStore: rt.runStore,
				eventStreamStore: rt.eventStreamStore,
				activityGate: rt.activityGate
			});
		}
		if (rt.target !== "cloudflare") {
			const response = await rt.target.routing.forward(request, {
				kind: "workflow",
				workflowName: name,
				instanceId: generateWorkflowRunId()
			});
			if (response) return response;
			throw new RouteNotFoundError({
				method: c.req.method,
				path: new URL(c.req.url).pathname
			});
		}
		const response = await rt.routeWorkflowRequest(request, c.env, {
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
	return runAttachedMiddleware(c, rt.agents.find((agent) => agent.name === name)?.route, async () => {
		if (c.req.method === "GET" || c.req.method === "HEAD") {
			const streamPath = agentStreamPath(name, id);
			if (rt.target === "node") {
				if (c.req.method === "HEAD") return handleAgentConversationHead(rt.conversationStreamStore, streamPath);
				return handleAgentConversationRead({
					store: rt.conversationStreamStore,
					path: agentStreamPath(name, id),
					request: c.req.raw
				});
			}
			const response = rt.target === "cloudflare" ? await rt.routeAgentRequest(request, c.env, {
				agentName: name,
				instanceId: id
			}) : await rt.target.routing.forward(request, {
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
		if (rt.target === "node") {
			const admitAttachedSubmission = rt.createAgentAdmission(name, id);
			if (!admitAttachedSubmission) throw new Error("[flue] Node runtime is missing agent admission configuration.");
			return handleAgentRequest({
				request,
				id,
				agentName: name,
				admitAttachedSubmission
			});
		}
		const response = rt.target === "cloudflare" ? await rt.routeAgentRequest(request, c.env, {
			agentName: name,
			instanceId: id
		}) : await rt.target.routing.forward(request, {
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
const abortRouteHandler = async (c) => {
	const rt = runtimeConfig;
	if (!rt) throw new Error("[flue] flue() route invoked before runtime was configured. This usually means flue() was used outside a Flue-built server entry.");
	if (c.req.method !== "POST") throw new MethodNotAllowedError({
		method: c.req.method,
		allowed: ["POST"]
	});
	const name = c.req.param("name") ?? "";
	const id = c.req.param("id") ?? "";
	validateAgentRequest({
		method: c.req.method,
		name,
		id,
		registeredAgents: registeredAgentsForTransport(rt)
	});
	const request = c.req.raw.clone();
	return runAttachedMiddleware(c, rt.agents.find((agent) => agent.name === name)?.route, async () => {
		if (rt.target === "node") {
			const aborted = await rt.abortAgentInstance(name, id);
			return Response.json({ aborted });
		}
		const response = rt.target === "cloudflare" ? await rt.routeAgentRequest(request, c.env, {
			agentName: name,
			instanceId: id
		}) : await rt.target.routing.forward(request, {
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
const attachmentsRouteHandler = async (c) => {
	const rt = requiredRuntime();
	const name = c.req.param("name") ?? "";
	const id = c.req.param("id") ?? "";
	const attachmentId = c.req.param("attachmentId") ?? "";
	const record = rt.agents.find((agent) => agent.name === name);
	if (!record?.attachments) throw new AttachmentsNotExposedError({
		method: c.req.method,
		path: new URL(c.req.url).pathname,
		agentName: name
	});
	if (c.req.method !== "GET") throw new MethodNotAllowedError({
		method: c.req.method,
		allowed: ["GET"]
	});
	const request = c.req.raw.clone();
	return runAttachedMiddleware(c, record.attachments, async () => {
		if (rt.target === "node") return handleAgentAttachmentRead({
			conversationStore: rt.conversationStreamStore,
			attachmentStore: rt.attachmentStore,
			path: agentStreamPath(name, id),
			attachmentId
		});
		const response = rt.target === "cloudflare" ? await rt.routeAgentRequest(request, c.env, {
			agentName: name,
			instanceId: id
		}) : await rt.target.routing.forward(request, {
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
	const lease = rt.activityGate?.enter();
	let response;
	try {
		response = normalizeFetchResponse(await handler(c));
		if (response?.body && lease) response = retainActivityLease(response, lease);
		else lease?.release();
	} catch (error) {
		lease?.release();
		throw error;
	}
	if (!response) throw new TypeError(`[flue] Channel "${name}" handler for ${c.req.method} ${suffix} must return a Response.`);
	return response;
};
function retainActivityLease(response, lease) {
	const body = response.body;
	if (!body) {
		lease.release();
		return response;
	}
	const reader = body.getReader();
	return new Response(new ReadableStream({
		async pull(controller) {
			try {
				const result = await reader.read();
				if (result.done) {
					lease.release();
					controller.close();
					return;
				}
				controller.enqueue(result.value);
			} catch (error) {
				lease.release();
				controller.error(error);
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason);
			} finally {
				lease.release();
			}
		}
	}), {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers
	});
}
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
	const runId = c.req.param("runId") ?? "";
	const pointer = await findRunPointer(rt, c.env, runId);
	const workflow = pointer ? rt.workflows.find((record) => record.name === pointer.workflowName) : void 0;
	if (!workflow || !workflow.runs && !rt.temporaryLocalExposure) throw new RunNotFoundError({ runId });
	return runAttachedMiddleware(c, workflow.runs, async () => {
		if (method !== "GET" && method !== "HEAD") throw new MethodNotAllowedError({
			method,
			allowed: ["GET", "HEAD"]
		});
		const wantsMeta = method === "GET" && new URL(c.req.url).searchParams.has("meta");
		if (rt.target === "node") {
			if (wantsMeta) return handleRunRouteRequest({
				runStore: rt.runStore,
				workflowName: workflow.name,
				runId
			});
			return nodeStreamReadResponse(rt, method, runStreamPath(runId), c.req.raw);
		}
		const response = rt.target === "cloudflare" ? await rt.routeRunRequest(c.req.raw, c.env, {
			workflowName: workflow.name,
			runId
		}) : await rt.target.routing.forward(c.req.raw, {
			kind: "run",
			workflowName: workflow.name,
			runId
		});
		if (response) return response;
		throw new RunNotFoundError({ runId });
	});
};
/** Serve run metadata (`RunRecord`) for a workflow-scoped run lookup. */
async function handleRunRouteRequest(opts) {
	if (!opts.runStore) throw new RunStoreUnavailableError();
	const run = await opts.runStore.getRun(opts.runId);
	if (!run || run.workflowName !== opts.workflowName) throw new RunNotFoundError({ runId: opts.runId });
	return new Response(JSON.stringify(run), { headers: { "content-type": "application/json" } });
}
/** Serve a DS stream HEAD/GET from the Node runtime's store. */
function nodeStreamReadResponse(rt, method, streamPath, request) {
	const store = rt.eventStreamStore;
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
	if (rt.target === "cloudflare") {
		const index = rt.createRunIndexForRequest(env);
		if (!index) throw new RunStoreUnavailableError();
		return index.lookupRun(runId);
	}
	if (rt.target !== "node") {
		const index = rt.target.routing.runIndex;
		if (!index) throw new RunStoreUnavailableError();
		return index.lookupRun(runId);
	}
	return rt.runStore.lookupRun(runId);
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
function registeredAgentsForTransport(rt) {
	return rt.agents.filter((agent) => rt.temporaryLocalExposure || agent.route !== void 0).map((agent) => agent.name);
}
function registeredWorkflowsForTransport(rt) {
	return rt.workflows.filter((workflow) => rt.temporaryLocalExposure || workflow.route !== void 0).map((workflow) => workflow.name);
}
//#endregion
export { createAgent as C, resolveAgentProfile as D, extendAgentProfile as E, assertResolvedAgentProfile as S, defineAgentProfile as T, failRecoveredRun as _, getFlueRuntime as a, invokeWorkflowAttached as b, handleStreamHead as c, handleAgentConversationHead as d, handleAgentConversationRead as f, assertWorkflowDefinition as g, assertAgentDispatchAdmissionInput as h, flue as i, handleStreamRead as l, admitDetachedWorkflow as m, createDefaultFlueApp as n, handleRunRouteRequest as o, loadReducedConversationState as p, dispatch as r, invoke as s, configureFlueRuntime as t, handleAgentAttachmentRead as u, handleAgentRequest as v, defineAgent as w, defineWorkflow as x, handleWorkflowRequest as y };
