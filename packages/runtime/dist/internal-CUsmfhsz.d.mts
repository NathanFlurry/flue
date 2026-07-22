import { B as ModelConfig, Z as SessionData, et as SessionStore, h as CreatedAgent } from "./types-DU_ZkvZJ.mjs";
import { C as AttachedAgentSubmissionAdmission, F as DispatchInput, I as DispatchQueue, R as FlueContextInternal, i as AgentExecutionStore, k as createAgentSubmissionSessionHandler, n as AgentDispatchAdmission, o as AgentSubmissionStore } from "./agent-execution-store-CE1hBnxy.mjs";
import { t as SqlStorage } from "./sql-storage-DNzKo_Mr.mjs";
import { i as EventStreamStore } from "./event-stream-store-BOWKLZ04.mjs";
import { a as ListRunsResponse, c as RunRecord, i as ListRunsOpts, r as EndRunInput, s as RunPointer, t as CreateRunInput, u as RunStore } from "./run-store-BfURMBYG.mjs";
import { p as CreateContextFn } from "./flue-app-B8xKb7wN.mjs";
import { Api, Model } from "@earendil-works/pi-ai";
import { AgentMessage } from "@earendil-works/pi-agent-core";
import { Bash, InMemoryFs } from "just-bash";

//#region src/cloudflare/agent-coordinator.d.ts
declare const CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH = "/__flue/internal/dispatch";
interface CloudflareAgentStorage {
  sql?: SqlStorage;
  transactionSync?<T>(closure: () => T): T;
}
interface CloudflareAgentInstance {
  readonly name: string;
  readonly env: Record<string, unknown>;
  readonly ctx: {
    readonly id: {
      toString(): string;
    };
    readonly storage: CloudflareAgentStorage;
  };
  __unsafe_ensureInitialized(): Promise<void>;
  schedule(delaySeconds: number, callback: string, payload: undefined, options: {
    idempotent: boolean;
  }): Promise<unknown>;
  runFiber(name: string, callback: (ctx: {
    stash(snapshot: unknown): void;
  }) => Promise<void>): Promise<void>;
}
interface CloudflareAgentRecoveredFiberContext {
  readonly name?: string;
  readonly snapshot?: Record<string, unknown>;
}
interface CloudflareAgentPreparedCoordinator {
  readonly agentName: string;
  readonly executionStore: AgentExecutionStore;
}
interface CloudflareAgentRuntimeOptions {
  readonly createdAgents: Record<string, Parameters<typeof createAgentSubmissionSessionHandler>[0]>;
  readonly createContext: (options: {
    readonly executionStore: AgentExecutionStore;
    readonly instance: CloudflareAgentInstance;
    readonly payload: unknown;
    readonly request: Request;
    readonly initialEventIndex?: number;
    readonly dispatchId?: string;
  }) => FlueContextInternal;
  readonly runWithInstanceContext: <T>(instance: CloudflareAgentInstance, agentName: string, callback: () => T) => T;
  readonly createEventStreamStore: (instance: CloudflareAgentInstance) => EventStreamStore;
}
interface CloudflareAgentRuntime {
  prepare(options: {
    readonly storage: CloudflareAgentStorage;
    readonly className: string;
    readonly agentName: string;
  }): CloudflareAgentPreparedCoordinator;
  attach(instance: CloudflareAgentInstance, prepared: CloudflareAgentPreparedCoordinator): void;
  onStart(instance: CloudflareAgentInstance, inherited: () => Promise<unknown> | unknown): Promise<void>;
  wakeSubmissions(instance: CloudflareAgentInstance): Promise<void>;
  onRequest(instance: CloudflareAgentInstance, request: Request): Promise<Response | null>;
  onFiberRecovered(instance: CloudflareAgentInstance, ctx: CloudflareAgentRecoveredFiberContext, inherited: () => Promise<unknown> | unknown): Promise<unknown>;
}
declare function createCloudflareAgentRuntime(options: CloudflareAgentRuntimeOptions): CloudflareAgentRuntime;
//#endregion
//#region src/cloudflare/agent-execution-store.d.ts
interface DurableObjectStorage {
  readonly sql?: SqlStorage;
  transactionSync?<T>(closure: () => T): T;
}
declare function createSqlSessionStore(storage: DurableObjectStorage): SessionStore;
//#endregion
//#region src/node/agent-coordinator.d.ts
interface NodeAgentCoordinator {
  /** Call once at startup to reconcile interrupted work from a previous process. */
  reconcileSubmissions(): Promise<void>;
  /** Admit a dispatch. The submission is persisted durably; processing is asynchronous. */
  admitDispatch(input: DispatchInput): Promise<AgentDispatchAdmission>;
  /**
   * Create a durable admission hook for a specific agent instance. The returned
   * function accepts a direct prompt payload, persists it as a durable submission,
   * and resolves when the submission settles. Pass the result as the
   * `admitAttachedSubmission` option to `handleAgentRequest()` so that direct
   * prompts enter the same durable lifecycle as dispatches.
   */
  createAdmission(agentName: string, instanceId: string): AttachedAgentSubmissionAdmission;
  /**
   * Resolves when all active submissions have settled and no runnable work remains.
   * Useful for tests and graceful shutdown.
   */
  waitForIdle(): Promise<void>;
  /**
   * Graceful shutdown. Stops accepting new work, aborts active submissions
   * at the turn boundary, and waits for settlement with a timeout. Submissions
   * that don't settle within the timeout are abandoned — their expired leases
   * will be reclaimed on next startup via {@link reconcileSubmissions}.
   */
  shutdown(timeoutMs?: number): Promise<void>;
}
/**
 * Create a `DispatchQueue` backed by a `NodeAgentCoordinator`.
 *
 * Dispatches go through proper SQL admission, claim, journal callbacks,
 * and settlement instead of fire-and-forget inline processing. The
 * coordinator also reconciles interrupted work from a previous process
 * on startup and drains queued submissions after each dispatch.
 */
declare function createNodeDispatchQueue(coordinator: NodeAgentCoordinator): DispatchQueue;
declare function createNodeAgentCoordinator(options: {
  submissions: AgentSubmissionStore;
  sessions: SessionStore;
  agents: Record<string, CreatedAgent>;
  createContext: CreateContextFn;
  eventStreamStore: EventStreamStore;
}): NodeAgentCoordinator;
//#endregion
//#region src/node/run-store.d.ts
declare class InMemoryRunStore implements RunStore {
  private runs;
  createRun(input: CreateRunInput): Promise<void>;
  endRun(input: EndRunInput): Promise<void>;
  getRun(runId: string): Promise<RunRecord | null>;
  lookupRun(runId: string): Promise<RunPointer | null>;
  listRuns(opts?: ListRunsOpts): Promise<ListRunsResponse>;
}
//#endregion
//#region src/runtime/handle-stream-routes.d.ts
/**
 * DS-compliant HEAD: returns stream metadata without a body.
 * 404 if the stream does not exist.
 */
declare function handleStreamHead(store: EventStreamStore, path: string): Promise<Response>;
interface HandleStreamReadOptions {
  store: EventStreamStore;
  path: string;
  request: Request;
}
/**
 * DS-compliant GET: catch-up, long-poll, or SSE mode based on `?live=` param.
 * 404 if the stream does not exist.
 */
declare function handleStreamRead(opts: HandleStreamReadOptions): Promise<Response>;
//#endregion
//#region src/runtime/ids.d.ts
/**
 * Workflow run ids are opaque: nothing may parse structure out of them. The
 * owning workflow is resolved through the run registry (`runId` →
 * `workflowName`).
 */
declare function generateWorkflowRunId(): string;
//#endregion
//#region src/session.d.ts
/** In-memory session store. Sessions persist for the lifetime of the process. */
declare class InMemorySessionStore implements SessionStore {
  private store;
  save(id: string, data: SessionData): Promise<void>;
  load(id: string): Promise<SessionData | null>;
  delete(id: string): Promise<void>;
}
declare function deleteSessionTree(store: SessionStore, storageKey: string, seen?: Set<string>): Promise<void>;
//#endregion
//#region src/skill-frontmatter.d.ts
interface ParsedSkillMarkdown {
  name: string;
  description: string;
  body: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, string>;
  allowedTools?: string[];
}
interface ParseSkillMarkdownOptions {
  directoryName: string;
  path: string;
}
declare function parseSkillMarkdown(content: string, options: ParseSkillMarkdownOptions): ParsedSkillMarkdown;
//#endregion
//#region src/sql-run-store.d.ts
declare function createSqlRunStore(sql: SqlStorage): RunStore;
//#endregion
//#region src/internal.d.ts
/**
 * Resolve a `provider-id/model-id` model specifier to a pi-ai Model.
 * Registered provider IDs win over pi-ai's catalog; registrations for
 * catalog provider IDs hydrate metadata from the catalog with the
 * registration's options layered on top.
 */
declare function resolveModel(model: ModelConfig | undefined): Model<Api> | undefined;
//#endregion
export { parseSkillMarkdown as a, generateWorkflowRunId as c, InMemoryRunStore as d, createNodeAgentCoordinator as f, createCloudflareAgentRuntime as g, CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH as h, createSqlRunStore as i, handleStreamHead as l, createSqlSessionStore as m, InMemoryFs as n, InMemorySessionStore as o, createNodeDispatchQueue as p, resolveModel as r, deleteSessionTree as s, Bash as t, handleStreamRead as u };