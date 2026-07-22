import { o as extendAgentProfile, r as assertResolvedAgentProfile, s as resolveAgentProfile, t as dispatchGlobalEvent } from "./events-D94wk5Oa.mjs";
import { f as SessionAlreadyExistsError, h as SessionNotFoundError } from "./errors-BgJQChy2.mjs";
import "./result-BBoC0jFG.mjs";
import { i as createFlueFs, l as createCallHandle, r as createCwdSessionEnv } from "./sandbox-Dd6pN0Qw.mjs";
import { c as handleStreamRead, s as handleStreamHead } from "./flue-app-8BIpvYBJ.mjs";
import { f as clampLimit, g as assertPublicSessionName, i as encodeRunCursor, l as ensureFlueSchemaVersion, n as MAX_LIST_LIMIT, o as isStreamExcludedEvent, r as decodeRunCursor, v as createSessionStorageKey, y as createTaskSessionName } from "./run-store-JMdzJZmu.mjs";
import { c as generateSessionAffinityKey, m as agentStreamPath, r as handleAgentRequest, t as assertAgentDispatchAdmissionInput } from "./handle-agent-KLVhslaW.mjs";
import { c as resolveRegisteredModel } from "./providers-nBcQSC6V.mjs";
import { C as LEASE_DURATION_MS, _ as createPublicSession, b as discoverSessionContext, f as processSubmission, g as Session, l as createAgentSubmissionObserverRegistry, m as submissionSyntheticRequest, p as reconcileInterruptedSubmission, u as createDirectAgentSubmissionInput, v as deleteSessionTree, y as execShellWithEvents } from "./persisted-image-placement-BPZl2j1I.mjs";
import { a as ensureSqlAgentExecutionTables, i as ensureSessionTable, n as SqlSessionStore, o as ensureSqlPersistedChunkTable, r as createSqlAgentExecutionStoreFromSql } from "./sql-run-store-BLJWTkjP.mjs";
import { getModel } from "@earendil-works/pi-ai";
import { Bash, InMemoryFs } from "just-bash";
//#region src/harness.ts
const DEFAULT_SESSION_NAME = "default";
var Harness = class {
	instanceId;
	name;
	config;
	env;
	store;
	eventCallback;
	agentTools;
	toolFactory;
	submissionStore;
	sessions = {
		get: (name) => this.openSession(name, "get"),
		create: (name) => this.openSession(name, "create"),
		delete: (name) => this.deleteSession(name)
	};
	fs;
	openSessions = /* @__PURE__ */ new Map();
	pendingSessionOperations = /* @__PURE__ */ new Map();
	constructor(instanceId, name, config, env, store, eventCallback, agentTools = [], toolFactory, submissionStore) {
		this.instanceId = instanceId;
		this.name = name;
		this.config = config;
		this.env = env;
		this.store = store;
		this.eventCallback = eventCallback;
		this.agentTools = agentTools;
		this.toolFactory = toolFactory;
		this.submissionStore = submissionStore;
		this.fs = createFlueFs(env);
	}
	async session(name) {
		return this.openSession(name, "get-or-create");
	}
	shell(command, options) {
		return createCallHandle(options?.signal, (signal) => execShellWithEvents(this.env, (event) => this.emit(event), command, options, signal));
	}
	async openSession(name, mode) {
		const sessionName = normalizeSessionName(name);
		assertPublicSessionName(sessionName);
		return createPublicSession(await this.runSessionOperation(sessionName, () => this.loadSession(sessionName, mode)));
	}
	runSessionOperation(sessionName, operation) {
		const result = (this.pendingSessionOperations.get(sessionName) ?? Promise.resolve()).then(operation);
		const tail = result.then(() => {}, () => {});
		this.pendingSessionOperations.set(sessionName, tail);
		tail.then(() => {
			if (this.pendingSessionOperations.get(sessionName) === tail) this.pendingSessionOperations.delete(sessionName);
		});
		return result;
	}
	async loadSession(sessionName, mode) {
		const open = this.openSessions.get(sessionName);
		if (open) {
			if (mode === "create") throw new SessionAlreadyExistsError({
				session: sessionName,
				harness: this.name
			});
			return open;
		}
		const storageKey = createSessionStorageKey(this.instanceId, this.name, sessionName);
		const existingData = await this.store.load(storageKey);
		if (mode === "get" && !existingData) throw new SessionNotFoundError({
			session: sessionName,
			harness: this.name
		});
		if (mode === "create" && existingData) throw new SessionAlreadyExistsError({
			session: sessionName,
			harness: this.name
		});
		let data = existingData;
		if (!data) {
			data = createEmptySessionData();
			await this.store.save(storageKey, data);
		}
		const session = new Session({
			name: sessionName,
			storageKey,
			affinityKey: data.affinityKey,
			config: this.config,
			env: this.env,
			store: this.store,
			existingData: data,
			onAgentEvent: this.decorateEventCallback(this.eventCallback),
			agentTools: this.agentTools,
			toolFactory: this.toolFactory,
			taskDepth: 0,
			createTaskSession: (taskOptions) => this.createTaskSession(taskOptions),
			onDelete: () => this.openSessions.delete(sessionName),
			submissionStore: this.submissionStore
		});
		this.openSessions.set(sessionName, session);
		return session;
	}
	async deleteSession(name) {
		const sessionName = normalizeSessionName(name);
		assertPublicSessionName(sessionName);
		return this.runSessionOperation(sessionName, async () => {
			const open = this.openSessions.get(sessionName);
			if (open) {
				await open.delete();
				return;
			}
			const storageKey = createSessionStorageKey(this.instanceId, this.name, sessionName);
			const deleteTree = () => deleteSessionTree(this.store, storageKey);
			await (this.submissionStore?.deleteSession(storageKey, deleteTree) ?? deleteTree());
		});
	}
	async createTaskSession(options) {
		const sessionName = createTaskSessionName(options.parentSession, options.taskId);
		const taskEnv = options.cwd ? createCwdSessionEnv(options.parentEnv, options.parentEnv.resolvePath(options.cwd)) : options.parentEnv;
		const taskAgent = options.agent;
		const instructions = taskAgent ? taskAgent.instructions : this.config.instructions;
		const definitionSkills = taskAgent ? taskAgent.skills : this.config.definitionSkills;
		const localContext = await discoverSessionContext(taskEnv, instructions, definitionSkills);
		const taskConfig = {
			...this.config,
			systemPrompt: localContext.systemPrompt,
			instructions,
			definitionSkills,
			skills: localContext.skills,
			subagents: taskAgent ? Object.fromEntries((taskAgent.subagents ?? []).filter((agent) => agent.name !== void 0).map((agent) => [agent.name, agent])) : this.config.subagents,
			model: taskAgent?.model !== void 0 ? this.config.resolveModel(taskAgent.model) : this.config.model,
			thinkingLevel: taskAgent?.thinkingLevel ?? this.config.thinkingLevel,
			compaction: taskAgent?.compaction ?? this.config.compaction
		};
		const storageKey = createSessionStorageKey(this.instanceId, this.name, sessionName);
		const data = createEmptySessionData();
		const eventCallback = this.eventCallback ? (event) => {
			this.eventCallback?.({
				...event,
				harness: event.harness ?? this.name,
				parentSession: event.parentSession ?? options.parentSession,
				taskId: event.taskId ?? options.taskId
			});
		} : void 0;
		return new Session({
			name: sessionName,
			storageKey,
			affinityKey: data.affinityKey,
			config: taskConfig,
			env: taskEnv,
			store: this.store,
			existingData: data,
			onAgentEvent: eventCallback,
			agentTools: taskAgent ? taskAgent.tools ?? [] : this.agentTools,
			toolFactory: this.toolFactory,
			taskDepth: options.depth,
			createTaskSession: (childOptions) => this.createTaskSession(childOptions)
		});
	}
	emit(event) {
		this.eventCallback?.({
			...event,
			harness: event.harness ?? this.name
		});
	}
	decorateEventCallback(callback) {
		return callback ? (event) => {
			callback({
				...event,
				harness: event.harness ?? this.name
			});
		} : void 0;
	}
};
function normalizeSessionName(name) {
	return name ?? DEFAULT_SESSION_NAME;
}
function createEmptySessionData() {
	const now = (/* @__PURE__ */ new Date()).toISOString();
	return {
		version: 6,
		affinityKey: generateSessionAffinityKey(),
		entries: [],
		leafId: null,
		taskSessions: [],
		metadata: {},
		createdAt: now,
		updatedAt: now
	};
}
//#endregion
//#region src/client.ts
function createFlueContext(config) {
	const subscribers = /* @__PURE__ */ new Set();
	let handlerUnsubscribe;
	let eventIndex = config.initialEventIndex ?? 0;
	let submissionId;
	const initializedHarnessNames = /* @__PURE__ */ new Set();
	const emitEvent = (event) => {
		const decorated = {
			...event,
			...config.runId === void 0 ? { instanceId: config.id } : { runId: config.runId },
			...config.dispatchId === void 0 ? {} : { dispatchId: config.dispatchId },
			...submissionId === void 0 ? {} : { submissionId },
			v: 1,
			eventIndex: eventIndex++,
			timestamp: (/* @__PURE__ */ new Date()).toISOString()
		};
		for (const subscriber of subscribers) try {
			Promise.resolve(subscriber(decorated)).catch((error) => {
				console.error("[flue:subscriber] Event subscriber failed:", error);
			});
		} catch (error) {
			console.error("[flue:subscriber] Event subscriber failed:", error);
		}
		dispatchGlobalEvent(decorated, ctx);
		return decorated;
	};
	const ctx = {
		get id() {
			return config.id;
		},
		get runId() {
			return config.runId;
		},
		get payload() {
			return config.payload;
		},
		get env() {
			return config.env;
		},
		get req() {
			return config.req;
		},
		log: {
			info(message, attributes) {
				emitEvent({
					type: "log",
					level: "info",
					message,
					attributes: normalizeLogAttributes(attributes)
				});
			},
			warn(message, attributes) {
				emitEvent({
					type: "log",
					level: "warn",
					message,
					attributes: normalizeLogAttributes(attributes)
				});
			},
			error(message, attributes) {
				emitEvent({
					type: "log",
					level: "error",
					message,
					attributes: normalizeLogAttributes(attributes)
				});
			}
		},
		init(agent, options) {
			return ctx.initializeCreatedAgent(agent, config.payload, options);
		},
		async initializeCreatedAgent(agent, payload, options) {
			if (!agent || agent.__flueCreatedAgent !== true || typeof agent.initialize !== "function") throw new Error("[flue] init() requires an agent created with createAgent(...).");
			const resolvedOptions = await agent.initialize({
				id: config.id,
				env: config.env,
				payload
			});
			const definition = assertResolvedAgentProfile(extendAgentProfile(resolveAgentProfile(resolvedOptions), {
				tools: options?.tools,
				skills: options?.skills,
				subagents: options?.subagents
			}), "createAgent() and init()");
			if (!hasInitModel(resolvedOptions)) throw new Error("[flue] createAgent() requires a model. Return { model: \"provider-id/model-id\" }, { model: false }, or a profile with a model.");
			if (definition.model !== false && typeof definition.model !== "string") throw new Error("[flue] createAgent() model must be a model specifier or false.");
			const name = options?.name ?? "default";
			if (initializedHarnessNames.has(name)) throw new Error(`[flue] init() has already been called with name "${name}" in this request.`);
			initializedHarnessNames.add(name);
			try {
				const sandbox = resolvedOptions.sandbox;
				const { env: baseEnv, toolFactory } = await resolveSessionEnv(config.id, sandbox, config);
				const env = resolvedOptions.cwd ? createCwdSessionEnv(baseEnv, baseEnv.resolvePath(resolvedOptions.cwd)) : baseEnv;
				const store = config.defaultStore;
				const localContext = await discoverSessionContext(env, definition.instructions, definition.skills);
				const agentModel = config.agentConfig.resolveModel(definition.model);
				const agentConfig = {
					...config.agentConfig,
					systemPrompt: localContext.systemPrompt,
					instructions: definition.instructions,
					definitionSkills: definition.skills,
					skills: localContext.skills,
					subagents: Object.fromEntries((definition.subagents ?? []).filter((agent) => agent.name !== void 0).map((agent) => [agent.name, agent])),
					model: agentModel,
					thinkingLevel: definition.thinkingLevel ?? config.agentConfig.thinkingLevel,
					compaction: definition.compaction ?? config.agentConfig.compaction,
					durability: definition.durability
				};
				return new Harness(config.id, name, agentConfig, env, store, (event) => {
					emitEvent(event);
				}, definition.tools, toolFactory, config.submissionStore);
			} catch (error) {
				initializedHarnessNames.delete(name);
				throw error;
			}
		},
		emitEvent,
		subscribeEvent(callback) {
			subscribers.add(callback);
			return () => subscribers.delete(callback);
		},
		setEventCallback(callback) {
			handlerUnsubscribe?.();
			handlerUnsubscribe = callback ? ctx.subscribeEvent(callback) : void 0;
		},
		setSubmissionId(value) {
			submissionId = value;
		}
	};
	return ctx;
}
function normalizeLogAttributes(attributes) {
	if (!attributes) return void 0;
	if (!(attributes.error instanceof Error)) return attributes;
	return {
		...attributes,
		error: serializeLogError(attributes.error)
	};
}
function serializeLogError(error) {
	return {
		name: error.name,
		message: error.message,
		stack: error.stack
	};
}
function hasInitModel(options) {
	return Boolean(options && ("model" in options || options.profile && "model" in options.profile));
}
function isSandboxFactory(value) {
	return typeof value === "object" && value !== null && "createSessionEnv" in value && typeof value.createSessionEnv === "function";
}
/** Resolve sandbox option to its session environment and optional tool factory. */
async function resolveSessionEnv(id, sandbox, config) {
	if (sandbox === void 0) return { env: await config.createDefaultEnv() };
	if (isSandboxFactory(sandbox)) return {
		env: await sandbox.createSessionEnv({ id }),
		toolFactory: sandbox.tools
	};
	throw new Error("[flue] Invalid sandbox option returned from createAgent().");
}
//#endregion
//#region src/cloudflare/agent-execution-store.ts
function createSqlSessionStore(storage) {
	const sql = storage.sql;
	const transactionSync = storage.transactionSync;
	if (!sql || typeof transactionSync !== "function") throw new Error("[flue] Cloudflare workflow session persistence requires Durable Object SQLite.");
	ensureFlueSchemaVersion(sql);
	ensureSessionTable(sql);
	ensureSqlPersistedChunkTable(sql);
	const runTransaction = (closure) => transactionSync.call(storage, closure);
	return new SqlSessionStore(sql, runTransaction);
}
function createSqlAgentExecutionStore(storage, className) {
	const sql = storage?.sql;
	const transactionSync = storage?.transactionSync;
	if (!sql || typeof sql.exec !== "function" || typeof transactionSync !== "function") throw new Error(`[flue] Cloudflare durable agent class "${className}" requires Durable Object SQLite. Add "${className}" to a Wrangler migration's "new_sqlite_classes" list before its first deploy; do not use legacy "new_classes". Existing KV-backed Durable Object classes cannot be converted to SQLite in place.`);
	try {
		ensureSqlAgentExecutionTables(sql);
		const runTransaction = (closure) => transactionSync.call(storage, closure);
		return createSqlAgentExecutionStoreFromSql(sql, runTransaction);
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		throw new Error(`[flue] Cloudflare durable agent class "${className}" could not initialize its SQLite execution store. Underlying error: ${detail}`, { cause });
	}
}
//#endregion
//#region src/cloudflare/agent-coordinator.ts
const CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH = "/__flue/internal/dispatch";
const FLUE_AGENT_SUBMISSION_WAKE_CALLBACK = "__flueWakeAgentSubmissions";
const FLUE_AGENT_SUBMISSION_WAKE_SECONDS = 30;
const FLUE_AGENT_SUBMISSION_ATTEMPT_STALE_MS = 900 * 1e3;
const FLUE_AGENT_SUBMISSION_ATTEMPT_FIBER = "flue:submission-attempt";
function createCloudflareAgentRuntime(options) {
	const coordinators = /* @__PURE__ */ new WeakMap();
	const observers = createAgentSubmissionObserverRegistry();
	const activeAttempts = /* @__PURE__ */ new Set();
	const getCoordinator = (instance) => {
		const coordinator = coordinators.get(instance);
		if (!coordinator) throw new Error("[flue] Generated Cloudflare agent coordinator was not initialized.");
		return coordinator;
	};
	return {
		prepare({ storage, className, agentName }) {
			return {
				agentName,
				executionStore: createSqlAgentExecutionStore(storage, className)
			};
		},
		attach(instance, prepared) {
			coordinators.set(instance, new CloudflareAgentCoordinator(instance, prepared, options, options.createEventStreamStore(instance), observers, activeAttempts));
		},
		onStart(instance, inherited) {
			return getCoordinator(instance).onStart(inherited);
		},
		wakeSubmissions(instance) {
			return getCoordinator(instance).wakeSubmissions();
		},
		onRequest(instance, request) {
			return getCoordinator(instance).onRequest(request);
		},
		onFiberRecovered(instance, ctx, inherited) {
			return getCoordinator(instance).onFiberRecovered(ctx, inherited);
		}
	};
}
var CloudflareAgentCoordinator = class {
	instance;
	prepared;
	options;
	eventStreamStore;
	observers;
	activeAttempts;
	constructor(instance, prepared, options, eventStreamStore, observers, activeAttempts) {
		this.instance = instance;
		this.prepared = prepared;
		this.options = options;
		this.eventStreamStore = eventStreamStore;
		this.observers = observers;
		this.activeAttempts = activeAttempts;
	}
	async onStart(inherited) {
		await this.restoreSubmissionWake();
		await inherited();
		await this.resumePendingSessionDeletions();
		await this.reconcileSubmissions({ driverAlreadyArmed: true });
	}
	/**
	* Resume session deletions interrupted by an eviction or crash. A durable
	* deletion marker written before the interruption blocks every admission
	* for that session until deletion completes, so re-run the (idempotent)
	* deletion to clear it. Failures are logged and left for the next start;
	* the marker keeps the session safely blocked meanwhile.
	*/
	async resumePendingSessionDeletions() {
		for (const sessionKey of await this.submissions.listPendingSessionDeletions()) try {
			await this.submissions.deleteSession(sessionKey, () => deleteSessionTree(this.executionStore.sessions, sessionKey));
		} catch (error) {
			console.error("[flue:session-deletion]", {
				agentName: this.agentName,
				instanceId: this.instance.name,
				sessionKey,
				operation: "resume_session_deletion",
				outcome: "failed"
			}, error);
		}
	}
	async wakeSubmissions() {
		if (!await this.submissions.hasUnsettledSubmissions()) return;
		await this.armSubmissionWake({ idempotent: false });
		await this.reconcileSubmissions({ driverAlreadyArmed: true });
	}
	async onRequest(request) {
		if (isInternalDispatchRequest(request)) return this.admitDispatch(request);
		const method = request.method;
		if (method === "GET" || method === "HEAD") {
			const store = this.eventStreamStore;
			const streamPath = agentStreamPath(this.agentName, this.instance.name);
			if (method === "HEAD") return await handleStreamHead(store, streamPath);
			return handleStreamRead({
				store,
				path: streamPath,
				request
			});
		}
		return this.runWithInstanceContext(() => handleAgentRequest({
			request,
			id: this.instance.name,
			agentName: this.agentName,
			eventStreamStore: this.eventStreamStore,
			admitAttachedSubmission: (payload, onEvent, waitForResult) => this.admitAttachedSubmission(payload, onEvent, waitForResult)
		}));
	}
	async onFiberRecovered(ctx, inherited) {
		if (ctx.name !== FLUE_AGENT_SUBMISSION_ATTEMPT_FIBER) return inherited();
		const submissionId = ctx.snapshot?.submissionId;
		const attemptId = ctx.snapshot?.attemptId;
		if (typeof submissionId !== "string" || typeof attemptId !== "string") return inherited();
		await this.restoreSubmissionWake();
		await this.submissions.requestSubmissionRecovery({
			submissionId,
			attemptId
		});
		await this.reconcileSubmissions({ driverAlreadyArmed: true });
	}
	get agentName() {
		return this.prepared.agentName;
	}
	get executionStore() {
		return this.prepared.executionStore;
	}
	get submissions() {
		return this.executionStore.submissions;
	}
	runWithInstanceContext(callback) {
		return this.options.runWithInstanceContext(this.instance, this.agentName, callback);
	}
	createContext(payload, request, initialEventIndex, dispatchId) {
		return this.options.createContext({
			executionStore: this.executionStore,
			instance: this.instance,
			payload,
			request,
			initialEventIndex,
			dispatchId
		});
	}
	/**
	* Create a context whose events are appended to the agent's durable event
	* stream. Used for both submission processing and reconciliation so events
	* emitted on either path (including reconciliation-driven settlement)
	* reach detached stream readers.
	*/
	createDurableContext(payload, request, dispatchId) {
		const ctx = this.createContext(payload, request, void 0, dispatchId);
		const streamPath = agentStreamPath(this.agentName, this.instance.name);
		ctx.subscribeEvent((event) => {
			if (isStreamExcludedEvent(event)) return;
			this.eventStreamStore.appendEvent(streamPath, event).catch((error) => {
				console.error("[flue:event-stream] appendEvent failed:", error);
			});
		});
		return ctx;
	}
	assertAgentsDurabilityApi(method) {
		if (typeof this.instance[method] !== "function") throw new Error(`[flue] The installed "agents" package does not provide the required Cloudflare Agents SDK method "${method}". Install or upgrade the "agents" package in your project.`);
	}
	armSubmissionWake(options = {}) {
		this.assertAgentsDurabilityApi("schedule");
		return this.instance.schedule(options.delaySeconds ?? FLUE_AGENT_SUBMISSION_WAKE_SECONDS, FLUE_AGENT_SUBMISSION_WAKE_CALLBACK, void 0, { idempotent: options.idempotent ?? true });
	}
	async restoreSubmissionWake() {
		if (!await this.submissions.hasUnsettledSubmissions()) return false;
		await this.armSubmissionWake();
		return true;
	}
	async reconcileSubmissions(options = {}) {
		if (!await this.submissions.hasUnsettledSubmissions()) return false;
		if (!options.driverAlreadyArmed) await this.restoreSubmissionWake();
		try {
			let attemptMarkers;
			try {
				attemptMarkers = await this.listActiveAttemptMarkers();
			} catch (error) {
				attemptMarkers = /* @__PURE__ */ new Set();
				console.error("[flue:submission-reconciliation]", {
					agentName: this.agentName,
					instanceId: this.instance.name,
					operation: "list_attempt_markers",
					outcome: "degraded_to_empty_marker_set"
				}, error);
			}
			for (const submission of await this.submissions.listRunningSubmissions()) {
				if (this.activeAttempts.has(this.submissionAttemptLocalKey(submission))) continue;
				if (attemptMarkers.has(submissionAttemptMarkerKey(submission)) && submission.recoveryRequestedAt === void 0) continue;
				try {
					await this.reconcileInterruptedSubmission(submission);
				} catch (error) {
					this.logSubmissionReconciliationFailure(submission, "reconcile_submission", error);
				}
			}
			for (const submission of await this.submissions.listRunnableSubmissions()) {
				const claimed = await this.submissions.claimSubmission({
					submissionId: submission.submissionId,
					attemptId: crypto.randomUUID(),
					ownerId: this.instance.ctx.id.toString(),
					leaseExpiresAt: 0
				});
				if (!claimed) continue;
				try {
					await this.startSubmissionAttempt(claimed);
				} catch (error) {
					this.logSubmissionReconciliationFailure(claimed, "start_submission", error);
				}
			}
		} catch (error) {
			console.error("[flue:submission-reconciliation]", {
				agentName: this.agentName,
				instanceId: this.instance.name,
				operation: "reconcile",
				outcome: "deferred_to_scheduled_wake"
			}, error);
			return true;
		}
		return await this.submissions.hasUnsettledSubmissions();
	}
	logSubmissionReconciliationFailure(submission, operation, error) {
		console.error("[flue:submission-reconciliation]", {
			agentName: this.agentName,
			instanceId: this.instance.name,
			submissionId: submission.submissionId,
			sessionKey: submission.sessionKey,
			attemptId: submission.attemptId,
			operation,
			outcome: "deferred_to_scheduled_wake"
		}, error);
	}
	async reconcileInterruptedSubmission(submission) {
		const agent = this.options.createdAgents[this.agentName];
		if (!agent) throw new Error("[flue] Agent target unavailable during durable reconciliation.");
		await Promise.resolve(this.eventStreamStore.createStream(agentStreamPath(this.agentName, this.instance.name))).catch((error) => {
			console.error("[flue:event-stream] createStream failed:", error);
		});
		const reconciled = await this.runWithInstanceContext(() => reconcileInterruptedSubmission(this.submissions, submission, agent, (payload, dispatchId) => this.createDurableContext(payload, submissionSyntheticRequest(submission.input), dispatchId), {
			ownerId: this.instance.ctx.id.toString(),
			leaseExpiresAt: 0
		}));
		if (reconciled.disposition === "replacement") await this.startSubmissionAttempt(reconciled.submission);
		else if (submission.kind === "direct") {
			if (reconciled.disposition === "completed") this.observers.complete(submission.submissionId, reconciled.result);
			else if (reconciled.disposition === "failed") this.observers.fail(submission.submissionId, reconciled.error);
		}
	}
	async startSubmissionAttempt(submission) {
		if (submission.status !== "running" || !submission.attemptId) return;
		const attempt = {
			submissionId: submission.submissionId,
			attemptId: submission.attemptId
		};
		const attemptKey = this.submissionAttemptLocalKey(submission);
		if (this.activeAttempts.has(attemptKey)) return;
		this.assertAgentsDurabilityApi("runFiber");
		this.activeAttempts.add(attemptKey);
		let running;
		try {
			await this.submissions.insertAttemptMarker(attempt);
			running = this.instance.runFiber(FLUE_AGENT_SUBMISSION_ATTEMPT_FIBER, async (fiberCtx) => {
				fiberCtx.stash({
					submissionId: submission.submissionId,
					attemptId: submission.attemptId
				});
				await this.processSubmissionEntry(submission);
			});
		} catch (error) {
			this.activeAttempts.delete(attemptKey);
			await this.deleteAttemptMarkerSafely(attempt);
			throw error;
		}
		running.catch((error) => {
			console.error("[flue:submission-processing]", {
				agentName: this.agentName,
				instanceId: this.instance.name,
				submissionId: submission.submissionId,
				operation: "process",
				outcome: "failed"
			}, error);
		}).finally(() => {
			this.activeAttempts.delete(attemptKey);
			this.deleteAttemptMarkerSafely(attempt);
		});
	}
	/**
	* Delete the attempt marker at settlement. Deletion failures are logged
	* rather than thrown: a leftover marker only delays reconciliation of
	* this attempt until the staleness cutoff expires.
	*/
	async deleteAttemptMarkerSafely(attempt) {
		try {
			await this.submissions.deleteAttemptMarker(attempt);
		} catch (error) {
			console.error("[flue:submission-reconciliation]", {
				agentName: this.agentName,
				instanceId: this.instance.name,
				submissionId: attempt.submissionId,
				attemptId: attempt.attemptId,
				operation: "delete_attempt_marker",
				outcome: "marker_left_until_stale"
			}, error);
		}
	}
	submissionAttemptLocalKey(submission) {
		return `${this.instance.ctx.id.toString()}:${submission.attemptId}`;
	}
	async listActiveAttemptMarkers() {
		const keys = /* @__PURE__ */ new Set();
		for (const marker of await this.submissions.listAttemptMarkers()) {
			if (Date.now() - marker.createdAt > FLUE_AGENT_SUBMISSION_ATTEMPT_STALE_MS) continue;
			keys.add(`${marker.submissionId}:${marker.attemptId}`);
		}
		return keys;
	}
	async processSubmissionEntry(submission) {
		await this.eventStreamStore.createStream(agentStreamPath(this.agentName, this.instance.name));
		await processSubmission({
			submissions: this.submissions,
			submission,
			resolveAgent: (name) => {
				const agent = this.options.createdAgents[name];
				if (!agent) throw new Error("[flue] Agent target unavailable during durable processing.");
				return agent;
			},
			createContext: (payload, dispatchId) => this.createDurableContext(payload, submissionSyntheticRequest(submission.input), dispatchId),
			observers: this.observers,
			wrapExecution: (fn) => this.runWithInstanceContext(fn),
			onSettled: () => {
				this.reconcileSubmissions().catch((error) => {
					console.error("[flue:submission-reconciliation]", {
						agentName: this.agentName,
						instanceId: this.instance.name,
						operation: "settlement",
						outcome: "reconcile_failed"
					}, error);
				});
			}
		});
	}
	async admitAttachedSubmission(payload, onEvent, waitForResult = true) {
		const input = createDirectAgentSubmissionInput({
			agent: this.agentName,
			id: this.instance.name,
			payload
		});
		const attachment = this.observers.attach(input.submissionId, { onEvent });
		try {
			await this.armSubmissionWake();
			await this.submissions.admitDirect(input);
			await this.reconcileSubmissions({ driverAlreadyArmed: true });
			if (!waitForResult) return { submissionId: input.submissionId };
			return {
				submissionId: input.submissionId,
				result: await attachment.completion
			};
		} catch (error) {
			this.observers.fail(input.submissionId, error);
			throw error;
		} finally {
			attachment.detach();
		}
	}
	async admitDispatch(request) {
		const input = await request.json();
		assertAgentDispatchAdmissionInput(input);
		if (input.agent !== this.agentName || input.id !== this.instance.name) return new Response("Invalid internal dispatch target.", { status: 400 });
		if (!this.options.createdAgents[this.agentName]) return new Response("Dispatch target unavailable.", { status: 404 });
		await this.armSubmissionWake();
		const admission = await this.submissions.admitDispatch(input);
		if (admission.kind === "retained_receipt") return Response.json({
			dispatchId: admission.receipt.submissionId,
			acceptedAt: new Date(admission.receipt.acceptedAt).toISOString()
		});
		if (admission.kind === "conflict") return new Response("Conflicting internal dispatch replay.", { status: 409 });
		await this.reconcileSubmissions({ driverAlreadyArmed: true });
		return Response.json({
			dispatchId: admission.submission.submissionId,
			acceptedAt: input.acceptedAt
		});
	}
};
function submissionAttemptMarkerKey(submission) {
	return `${submission.submissionId}:${submission.attemptId}`;
}
function isInternalDispatchRequest(request) {
	return request.method === "POST" && new URL(request.url).pathname === "/__flue/internal/dispatch";
}
//#endregion
//#region src/node/agent-coordinator.ts
/**
* Create a `DispatchQueue` backed by a `NodeAgentCoordinator`.
*
* Dispatches go through proper SQL admission, claim, journal callbacks,
* and settlement instead of fire-and-forget inline processing. The
* coordinator also reconciles interrupted work from a previous process
* on startup and drains queued submissions after each dispatch.
*/
function createNodeDispatchQueue(coordinator) {
	return { async enqueue(input) {
		const admission = await coordinator.admitDispatch(input);
		if (admission.kind === "retained_receipt") return {
			dispatchId: admission.receipt.submissionId,
			acceptedAt: new Date(admission.receipt.acceptedAt).toISOString()
		};
		if (admission.kind === "conflict") throw new Error(`[flue] dispatch() target agent "${input.agent}" rejected a conflicting dispatch replay.`);
		return {
			dispatchId: admission.submission.submissionId,
			acceptedAt: input.acceptedAt
		};
	} };
}
function createNodeAgentCoordinator(options) {
	const { submissions, sessions, agents, createContext, eventStreamStore } = options;
	const observers = createAgentSubmissionObserverRegistry();
	/** Unique identifier for this coordinator instance. Used as the owner
	*  for lease-based submission ownership. */
	const ownerId = crypto.randomUUID();
	/** Heartbeat interval handle; started with the claim loop. */
	let heartbeatInterval = null;
	/** Periodic lease-scan wake timer; wakes the claim loop so expired
	*  leases are discovered even when no new work arrives. */
	let leaseScanInterval = null;
	/** Submissions currently being processed, keyed by submissionId. */
	const activeSubmissions = /* @__PURE__ */ new Map();
	/**
	* Wake signal. The claim loop sleeps on `wakePromise` when there is
	* nothing to do. Callers resolve it via `wake()` to trigger a new
	* claim pass. The loop re-creates the promise each iteration.
	*/
	let wakeResolve = null;
	let wakePromise = null;
	/**
	* When a claim pass is already running, `wake()` sets this flag so
	* the current pass loops again after finishing its claims. Same
	* cooperative pattern as the old `driveAgainRequested`.
	*/
	let claimPassRunning = false;
	let wakeRequested = false;
	/** Whether the claim loop has been started. */
	let loopRunning = false;
	/** Whether the coordinator is shutting down. When true, the claim
	*  loop stops claiming new work and admissions are rejected. */
	let stopping = false;
	function resetWakePromise() {
		wakePromise = new Promise((resolve) => {
			wakeResolve = resolve;
		});
	}
	function wake() {
		if (claimPassRunning) {
			wakeRequested = true;
			return;
		}
		if (wakeResolve) {
			const resolve = wakeResolve;
			wakeResolve = null;
			resolve();
		}
	}
	function makeSubmissionContext(input) {
		return (payload, dispatchId) => {
			const ctx = createContext(input.id, void 0, payload, submissionSyntheticRequest(input), void 0, dispatchId);
			const streamPath = agentStreamPath(input.agent, input.id);
			ctx.subscribeEvent((event) => {
				if (isStreamExcludedEvent(event)) return;
				eventStreamStore.appendEvent(streamPath, event).catch((error) => {
					console.error("[flue:event-stream] appendEvent failed:", error);
				});
			});
			return ctx;
		};
	}
	function resolveAgent(name) {
		const agent = agents[name];
		if (!agent) throw new Error(`[flue] submission target agent "${name}" has no created agent.`);
		return agent;
	}
	/**
	* Start processing a claimed submission as an independent async task.
	* Adds itself to `activeSubmissions`, removes on completion, and
	* wakes the claim loop so it can pick up newly-runnable work (e.g.
	* the next queued submission for the same session).
	*/
	function spawnSubmissionTask(claimed) {
		const controller = new AbortController();
		const task = (async () => {
			await eventStreamStore.createStream(agentStreamPath(claimed.input.agent, claimed.input.id));
			return processSubmission({
				submissions,
				submission: claimed,
				resolveAgent,
				createContext: makeSubmissionContext(claimed.input),
				observers,
				signal: controller.signal,
				isShutdownAbort: (error) => stopping && error instanceof DOMException && error.name === "AbortError"
			});
		})().catch((error) => {
			if (error instanceof DOMException && error.name === "AbortError") return;
			console.error("[flue:submission-processing]", {
				submissionId: claimed.submissionId,
				operation: "process_submission",
				outcome: "failed"
			}, error);
		}).finally(() => {
			activeSubmissions.delete(claimed.submissionId);
			wake();
		});
		activeSubmissions.set(claimed.submissionId, {
			task,
			abort: controller
		});
	}
	/**
	* Run a single claim pass: list runnable submissions, attempt to
	* claim each, and spawn processing tasks for successful claims.
	* Returns whether any progress was made.
	*/
	async function runClaimPass() {
		await periodicLeaseScan();
		const runnable = await submissions.listRunnableSubmissions();
		let progressed = false;
		for (const submission of runnable) {
			if (activeSubmissions.has(submission.submissionId)) continue;
			const claimed = await submissions.claimSubmission({
				submissionId: submission.submissionId,
				attemptId: crypto.randomUUID(),
				ownerId,
				leaseExpiresAt: Date.now() + LEASE_DURATION_MS
			});
			if (!claimed) continue;
			progressed = true;
			spawnSubmissionTask(claimed);
		}
		return progressed;
	}
	/**
	* Persistent claim loop. Runs for the lifetime of the coordinator.
	* Woken by admissions and submission settlements.
	*
	* The wake mechanism has two modes:
	* - **Flag mode** (`claimPassRunning = true`): `wake()` sets `wakeRequested`
	*   so the current pass re-checks after finishing.
	* - **Promise mode** (`claimPassRunning = false`): `wake()` resolves the
	*   sleep promise to start a new pass.
	*
	* To avoid losing wakes in the transition between modes, the sleep
	* promise is reset BEFORE `claimPassRunning` is cleared, and
	* `wakeRequested` is checked after clearing the flag.
	*/
	async function claimLoop() {
		while (!stopping) {
			claimPassRunning = true;
			try {
				let progressed;
				do {
					wakeRequested = false;
					progressed = await runClaimPass();
				} while (progressed || wakeRequested);
			} catch (error) {
				console.error("[flue:claim-loop] Error in claim pass, retrying:", error);
				await new Promise((r) => setTimeout(r, 1e3));
				wakeRequested = true;
			} finally {
				resetWakePromise();
				claimPassRunning = false;
			}
			if (wakeRequested) {
				wakeRequested = false;
				continue;
			}
			await wakePromise;
		}
	}
	/** Start the claim loop and lease heartbeat if not already running. */
	function ensureClaimLoop() {
		if (loopRunning) return;
		loopRunning = true;
		claimLoop().catch((error) => {
			console.error("[flue:claim-loop] Fatal error in claim loop:", error);
			loopRunning = false;
		});
		if (!heartbeatInterval) {
			heartbeatInterval = setInterval(() => {
				const ids = [...activeSubmissions.keys()];
				if (ids.length === 0) return;
				submissions.renewLeases(ownerId, ids).catch((error) => {
					console.error("[flue:lease-heartbeat] Failed to renew leases:", error);
				});
			}, 1e4);
			if (typeof heartbeatInterval === "object" && "unref" in heartbeatInterval) heartbeatInterval.unref();
		}
		if (!leaseScanInterval) {
			leaseScanInterval = setInterval(() => wake(), LEASE_SCAN_INTERVAL_MS);
			if (typeof leaseScanInterval === "object" && "unref" in leaseScanInterval) leaseScanInterval.unref();
		}
	}
	/** Interval (ms) between periodic expired-lease scans in the claim loop. */
	const LEASE_SCAN_INTERVAL_MS = 15e3;
	/** Timestamp of the last expired-lease scan. */
	let lastLeaseScanAt = 0;
	/**
	* Check for expired leases periodically during the claim loop. This
	* catches submissions stranded when a replacement process starts before
	* the old process's 30s lease expires. Without this, `reconcileSubmissions`
	* at startup would miss still-leased submissions and they'd be stranded
	* until the next full restart after the lease expires.
	*/
	async function periodicLeaseScan() {
		const now = Date.now();
		if (now - lastLeaseScanAt < LEASE_SCAN_INTERVAL_MS) return;
		lastLeaseScanAt = now;
		await reconcileRunningSubmissions();
	}
	/** In-flight expired-lease reconciliation pass, if any. */
	let reconcilePassInFlight = null;
	/**
	* Reconcile submissions whose leases have expired. Single-flight:
	* concurrent callers share one pass instead of running two. Without
	* this, startup's `reconcileSubmissions()` and the claim loop's first
	* `periodicLeaseScan` (started by `ensureClaimLoop` just before the
	* direct call) would each list the same expired submissions and run
	* `reconcileInterruptedSubmission` twice per submission with
	* independent fresh Sessions — the journal-attempt CAS picks one
	* winner, and the loser can append a spurious interruption advisory
	* to session history before its settlement CAS is rejected.
	*/
	function reconcileRunningSubmissions() {
		reconcilePassInFlight ??= runReconciliationPass().finally(() => {
			reconcilePassInFlight = null;
		});
		return reconcilePassInFlight;
	}
	async function runReconciliationPass() {
		for (const submission of await submissions.listExpiredSubmissions()) {
			if (activeSubmissions.has(submission.submissionId)) continue;
			const agent = agents[submission.input.agent];
			if (!agent) {
				console.error("[flue:submission-reconciliation]", {
					submissionId: submission.submissionId,
					operation: "reconcile_submission",
					outcome: "agent_unavailable"
				});
				continue;
			}
			try {
				await eventStreamStore.createStream(agentStreamPath(submission.input.agent, submission.input.id)).catch((error) => {
					console.error("[flue:event-stream] createStream failed:", error);
				});
				const reconciled = await reconcileInterruptedSubmission(submissions, submission, agent, makeSubmissionContext(submission.input), {
					ownerId,
					leaseExpiresAt: Date.now() + LEASE_DURATION_MS
				});
				if (reconciled.disposition === "replacement") spawnSubmissionTask(reconciled.submission);
				else if (submission.kind === "direct") {
					if (reconciled.disposition === "completed") observers.complete(submission.submissionId, reconciled.result);
					else if (reconciled.disposition === "failed") observers.fail(submission.submissionId, reconciled.error);
				}
			} catch (error) {
				console.error("[flue:submission-reconciliation]", {
					submissionId: submission.submissionId,
					operation: "reconcile_submission",
					outcome: "failed"
				}, error);
			}
		}
	}
	/**
	* Resume session deletions interrupted by a process crash. A durable
	* deletion marker written before the crash blocks every admission for
	* that session until deletion completes, so re-run the (idempotent)
	* deletion to clear it. Failures are logged and left for the next
	* startup; the marker keeps the session safely blocked meanwhile.
	*/
	async function resumePendingSessionDeletions() {
		for (const sessionKey of await submissions.listPendingSessionDeletions()) try {
			await submissions.deleteSession(sessionKey, () => deleteSessionTree(sessions, sessionKey));
		} catch (error) {
			console.error("[flue:session-deletion]", {
				sessionKey,
				operation: "resume_session_deletion",
				outcome: "failed"
			}, error);
		}
	}
	return {
		async reconcileSubmissions() {
			await resumePendingSessionDeletions();
			if (!await submissions.hasUnsettledSubmissions()) return;
			ensureClaimLoop();
			await reconcileRunningSubmissions();
			await this.waitForIdle();
		},
		async admitDispatch(input) {
			if (stopping) throw new Error("[flue] Coordinator is shutting down.");
			if (!agents[input.agent]) throw new Error(`[flue] dispatch target agent "${input.agent}" has no created agent.`);
			const admission = await submissions.admitDispatch(input);
			if (admission.kind !== "submission") return admission;
			ensureClaimLoop();
			wake();
			return admission;
		},
		createAdmission(agentName, instanceId) {
			return async (payload, onEvent, waitForResult = true) => {
				if (stopping) throw new Error("[flue] Coordinator is shutting down.");
				if (!agents[agentName]) throw new Error(`[flue] direct prompt target agent "${agentName}" has no created agent.`);
				const input = createDirectAgentSubmissionInput({
					agent: agentName,
					id: instanceId,
					payload
				});
				const attachment = observers.attach(input.submissionId, { onEvent });
				try {
					await submissions.admitDirect(input);
					ensureClaimLoop();
					wake();
					if (!waitForResult) return { submissionId: input.submissionId };
					return {
						submissionId: input.submissionId,
						result: await attachment.completion
					};
				} catch (error) {
					observers.fail(input.submissionId, error);
					throw error;
				} finally {
					attachment.detach();
				}
			};
		},
		async waitForIdle() {
			while (true) {
				if (stopping) return;
				if (activeSubmissions.size > 0) await Promise.allSettled([...activeSubmissions.values()].map((s) => s.task));
				if (stopping) return;
				await new Promise((resolve) => setTimeout(resolve, 10));
				if (activeSubmissions.size === 0) {
					if ((await submissions.listRunnableSubmissions()).length === 0) break;
					if (stopping) return;
					wake();
				}
			}
		},
		async shutdown(timeoutMs = 3e4) {
			if (stopping) return;
			stopping = true;
			wake();
			for (const { abort } of activeSubmissions.values()) abort.abort(new DOMException("Coordinator shutting down.", "AbortError"));
			if (activeSubmissions.size > 0) {
				const settlement = Promise.allSettled([...activeSubmissions.values()].map((s) => s.task));
				const timeout = new Promise((resolve) => {
					const timer = setTimeout(resolve, timeoutMs);
					settlement.finally(() => clearTimeout(timer));
				});
				await Promise.race([settlement, timeout]);
			}
			if (heartbeatInterval) {
				clearInterval(heartbeatInterval);
				heartbeatInterval = null;
			}
			if (leaseScanInterval) {
				clearInterval(leaseScanInterval);
				leaseScanInterval = null;
			}
			if (activeSubmissions.size > 0) {
				const abandoned = [...activeSubmissions.keys()];
				console.error(`[flue:shutdown] ${abandoned.length} submission(s) did not settle within ${timeoutMs}ms and will be reclaimed on next startup:`, abandoned);
			}
		}
	};
}
//#endregion
//#region src/node/run-store.ts
/** In-memory `RunStore` for explicitly non-durable (no-database) setups. */
var InMemoryRunStore = class {
	runs = /* @__PURE__ */ new Map();
	async createRun(input) {
		if (this.runs.has(input.runId)) return;
		this.runs.set(input.runId, {
			runId: input.runId,
			workflowName: input.workflowName,
			status: "active",
			startedAt: input.startedAt,
			payload: input.payload
		});
	}
	async endRun(input) {
		const existing = await this.getRun(input.runId);
		if (!existing) return;
		this.runs.set(input.runId, {
			...existing,
			status: input.isError ? "errored" : "completed",
			endedAt: input.endedAt,
			isError: input.isError,
			durationMs: input.durationMs,
			result: input.result,
			error: input.error
		});
	}
	async getRun(runId) {
		return this.runs.get(runId) ?? null;
	}
	async lookupRun(runId) {
		const record = this.runs.get(runId);
		return record ? recordToPointer(record) : null;
	}
	async listRuns(opts = {}) {
		const limit = clampLimit(opts.limit, 100, MAX_LIST_LIMIT);
		const cursor = decodeRunCursor(opts.cursor);
		const all = [...this.runs.values()].filter((record) => matchesListFilter(record, opts)).sort(compareRecordsDesc).map(recordToPointer);
		const startIndex = cursor ? all.findIndex((pointer) => isAfterCursor(pointer, cursor)) : 0;
		if (startIndex === -1) return { runs: [] };
		const page = all.slice(startIndex, startIndex + limit);
		const last = page.at(-1);
		return {
			runs: page,
			nextCursor: startIndex + limit < all.length && last ? encodeRunCursor(last) : void 0
		};
	}
};
function recordToPointer(record) {
	return {
		runId: record.runId,
		workflowName: record.workflowName,
		status: record.status,
		startedAt: record.startedAt,
		...record.endedAt !== void 0 ? { endedAt: record.endedAt } : {},
		...record.durationMs !== void 0 ? { durationMs: record.durationMs } : {},
		...record.isError !== void 0 ? { isError: record.isError } : {}
	};
}
function matchesListFilter(record, opts) {
	if (opts.status && record.status !== opts.status) return false;
	if (opts.workflowName && record.workflowName !== opts.workflowName) return false;
	return true;
}
function compareRecordsDesc(a, b) {
	const byStarted = b.startedAt.localeCompare(a.startedAt);
	if (byStarted !== 0) return byStarted;
	return b.runId.localeCompare(a.runId);
}
function isAfterCursor(pointer, cursor) {
	if (pointer.startedAt < cursor.startedAt) return true;
	if (pointer.startedAt > cursor.startedAt) return false;
	return pointer.runId < cursor.runId;
}
//#endregion
//#region src/internal.ts
/**
* Internal runtime helpers consumed by the generated server entry point.
*
* This subpath is NOT part of the public API. It exists solely so the build
* plugins (Node, Cloudflare) can emit stable bare-specifier imports that
* resolve through normal package-exports resolution at both build time and
* runtime, for both workspace-linked and published-npm installs.
*
* User agent code should never import from here.
*/
/**
* Resolve a `provider-id/model-id` model specifier to a pi-ai Model.
* Registered provider IDs win over pi-ai's catalog; registrations for
* catalog provider IDs hydrate metadata from the catalog with the
* registration's options layered on top.
*/
function resolveModel(model) {
	if (model === false || model === void 0) return void 0;
	const modelSpecifier = model;
	const slash = modelSpecifier.indexOf("/");
	if (slash === -1) throw new Error(`[flue] Invalid model specifier "${modelSpecifier}". Use the "provider-id/model-id" format (e.g. "anthropic/claude-haiku-4-5").`);
	const providerId = modelSpecifier.slice(0, slash);
	const modelId = modelSpecifier.slice(slash + 1);
	const registered = resolveRegisteredModel(providerId, modelId);
	if (registered) {
		if (modelId === "") throw new Error(`[flue] Invalid model specifier "${modelSpecifier}". Provider ID "${providerId}" is registered via registerProvider(), but no model ID was given. Use "${providerId}/<model-id>".`);
		return registered;
	}
	const resolved = getModel(providerId, modelId);
	if (!resolved) throw new Error(`[flue] Unknown model specifier "${modelSpecifier}". Provider ID "${providerId}" / model ID "${modelId}" is not registered with @earendil-works/pi-ai or via registerProvider().`);
	return resolved;
}
//#endregion
export { createNodeAgentCoordinator as a, createCloudflareAgentRuntime as c, InMemoryRunStore as i, createSqlSessionStore as l, InMemoryFs as n, createNodeDispatchQueue as o, resolveModel as r, CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH as s, Bash as t, createFlueContext as u };
