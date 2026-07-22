import { S as FlueEventCallback, V as NamedAgentDispatchRequest, _ as DispatchReceipt, g as DirectAgentPayload, h as CreatedAgent, l as AttachedAgentEventCallback, r as AgentDispatchRequest } from "./types-DU_ZkvZJ.mjs";
import { C as AttachedAgentSubmissionAdmission, F as DispatchInput, I as DispatchQueue, R as FlueContextInternal } from "./agent-execution-store-CE1hBnxy.mjs";
import { i as EventStreamStore } from "./event-stream-store-BOWKLZ04.mjs";
import { a as ListRunsResponse, c as RunRecord, i as ListRunsOpts, s as RunPointer, u as RunStore } from "./run-store-BfURMBYG.mjs";
import { Context, Hono, MiddlewareHandler } from "hono";

//#region src/runtime/handle-agent.d.ts
type WorkflowHandler = (ctx: FlueContextInternal) => unknown | Promise<unknown>;
declare function assertAgentDispatchAdmissionInput(input: unknown): asserts input is DispatchInput;
/**
 * Caller-provided context factory. Differs per-target:
 *   - Node: env=process.env, defaultStore=in-memory.
 *   - Cloudflare: env=DO env, defaultStore=DO SQLite.
 */
type CreateContextFn = (id: string, runId: string | undefined, payload: unknown, request: Request, initialEventIndex?: number, dispatchId?: string) => FlueContextInternal;
/**
 * Background workflow admission wrapper. Receives the prepared workflow-run
 * callback and returns a promise that resolves with its result. Implementations:
 *
 *   - Node: just `run()` — no fiber, no DO.
 *   - Cloudflare: `doInstance.runFiber('flue:workflow:<runId>', run)`.
 *
 * The caller is responsible for any logging on completion/error; this wrapper
 * starts durably admitted workflow execution for any supported observation mode.
 */
type StartWorkflowAdmissionFn = (runId: string, run: () => Promise<unknown>) => Promise<unknown>;
interface HandleAgentOptions {
  request: Request;
  id: string;
  agentName: string;
  eventStreamStore: EventStreamStore;
  admitAttachedSubmission: AttachedAgentSubmissionAdmission;
}
interface HandleWorkflowOptions {
  request: Request;
  workflowName: string;
  handler: WorkflowHandler;
  createContext: CreateContextFn;
  startWorkflowAdmission?: StartWorkflowAdmissionFn;
  runStore?: RunStore;
  eventStreamStore: EventStreamStore;
  runId?: string;
}
/**
 * Handle one attached `/agents/:name/:id` prompt interaction.
 *
 * Returns accepted stream coordinates by default, or a synchronous JSON
 * result when `?wait=result` is requested. Events are available via the DS
 * stream read endpoint (GET on the same URL).
 */
declare function handleAgentRequest(opts: HandleAgentOptions): Promise<Response>;
declare function handleWorkflowRequest(opts: HandleWorkflowOptions): Promise<Response>;
interface InvokeWorkflowAttachedOptions {
  workflowName: string;
  id: string;
  runId: string;
  handler: WorkflowHandler;
  payload: unknown;
  request: Request;
  createContext: CreateContextFn;
  onEvent?: FlueEventCallback;
  runStore?: RunStore;
  eventStreamStore: EventStreamStore;
}
interface DirectAttachedOptions {
  payload: DirectAgentPayload;
  admitAttachedSubmission: AttachedAgentSubmissionAdmission;
  onEvent?: AttachedAgentEventCallback;
}
interface WorkflowAttachedInvocationResult {
  runId: string;
  result: unknown;
}
interface FailRecoveredRunOptions {
  workflowName: string;
  id: string;
  runId: string;
  request: Request;
  createContext: CreateContextFn;
  error: unknown;
  runStore?: RunStore;
  eventStreamStore: EventStreamStore;
}
declare function failRecoveredRun(opts: FailRecoveredRunOptions): Promise<void>;
declare function invokeDirectAttached(opts: DirectAttachedOptions): ReturnType<AttachedAgentSubmissionAdmission>;
declare function invokeWorkflowAttached(opts: InvokeWorkflowAttachedOptions): Promise<WorkflowAttachedInvocationResult>;
//#endregion
//#region src/runtime/flue-app.d.ts
interface FlueRuntime {
  target: 'node' | 'cloudflare' | FlueRuntimeTarget;
  devMode?: boolean;
  workflowHandlers?: Record<string, WorkflowHandler>;
  agentRouteMiddleware?: Record<string, MiddlewareHandler>;
  workflowRouteMiddleware?: Record<string, MiddlewareHandler>;
  channelHandlers?: Record<string, Record<string, (c: Context) => Response | Promise<Response>>>;
  /**
   * Per-target context factory. Required when {@link target} is `'node'`.
   */
  createContext?: CreateContextFn;
  /**
   * Per-agent durable admission factory, keyed by agent name. Direct HTTP
   * prompts are persisted as durable submissions. Each factory receives the
   * instance ID from the route and returns the admission hook for that
   * specific agent instance. Created by the Node coordinator's
   * `createAdmission()`.
   */
  createAdmission?: Record<string, (instanceId: string) => AttachedAgentSubmissionAdmission>;
  /** Node workflow-run store: records plus cross-run lookup and listing. */
  runStore?: RunStore;
  /**
   * Durable event stream store for DS-compatible event persistence.
   * Required when {@link target} is `'node'` — the generated Node entry
   * always provides one. On Cloudflare, streams live in per-instance
   * Durable Object stores instead, so the worker-level runtime has none.
   */
  eventStreamStore?: EventStreamStore;
  /** Forward an incoming request to the per-agent Durable Object. Required when {@link target} is `'cloudflare'`. */
  routeAgentRequest?: (request: Request, env: unknown, target: {
    agentName: string;
    instanceId: string;
  }) => Promise<Response | null>;
  /**
   * Forward a new workflow run to its per-workflow Durable Object instance.
   * The `instanceId` is the freshly generated run id — workflows have one
   * instance per run, so the two values are the same. Required when
   * {@link target} is `'cloudflare'`.
   *
   * Returning `null` means "no DO matched" — the caller renders a
   * `RouteNotFoundError` envelope so the response shape stays
   * consistent with every other miss.
   */
  routeWorkflowRequest?: (request: Request, env: unknown, target: {
    workflowName: string;
    instanceId: string;
  }) => Promise<Response | null>;
  /** Cloudflare-only forwarding hook for registry-resolved run requests. */
  routeRunRequest?: (request: Request, env: unknown, target: {
    workflowName: string;
    runId: string;
  }) => Promise<Response | null>;
  /**
   * Cloudflare-only factory for the request-scoped run index client
   * (cross-deployment lookup/listing over the `FlueRegistry` index DO).
   */
  createRunIndexForRequest?: (env: unknown) => RunListing | undefined;
  /** Package version inlined by the generated entry for OpenAPI metadata. */
  runtimeVersion?: string;
  /** Build manifest inlined by the generated entry. */
  manifest?: FlueManifest;
  /** Internal dispatch admission queue. Defaults to process-lifetime memory. */
  dispatchQueue?: DispatchQueue;
  /** Resolve discovered/default-exported created agent identities for global dispatch. */
  resolveDispatchAgentName?: (agent: CreatedAgent) => string | undefined;
}
type FlueForwardTarget = {
  kind: 'agent';
  agentName: string;
  instanceId: string;
} | {
  kind: 'workflow';
  workflowName: string;
  instanceId: string;
} | {
  kind: 'run';
  workflowName: string;
  runId: string;
};
/** Cross-deployment run lookup/listing surface of a {@link RunStore}. */
type RunListing = Pick<RunStore, 'lookupRun' | 'listRuns'>;
/** Custom target run index surface. */
interface FlueForwardRunIndex {
  lookupRun(id: string): Promise<RunPointer | null>;
  getRun(id: string): Promise<RunRecord | null>;
  listRuns(options?: ListRunsOpts): Promise<ListRunsResponse>;
}
interface FlueForwardRouter {
  forward(request: Request, target: FlueForwardTarget): Promise<Response | null>;
  runIndex?: FlueForwardRunIndex;
}
interface FlueRuntimeTarget {
  name: string;
  routing: FlueForwardRouter;
}
/** One built agent in the deployment manifest, as returned by `listAgents()`. */
interface AgentManifestEntry {
  /** Addressable agent name — the `agents/<name>.ts` module name. */
  name: string;
  /** Static description from the agent module's `description` export. */
  description?: string;
  /** Transports the agent is exposed over. */
  transports: {
    http?: true;
  };
  /** Whether the module default-exports a created agent. */
  created: boolean;
}
interface FlueManifest {
  agents: AgentManifestEntry[];
  workflows?: Array<{
    name: string;
    transports: {
      http?: boolean;
    };
  }>;
}
/**
 * Accepts input for asynchronous delivery to a continuing agent session.
 *
 * Resolves after the current runtime admits and queues the input. It does not
 * wait for model processing, tool calls, or an agent reply. The returned
 * `dispatchId` identifies delivery and is not a workflow `runId`; dispatched
 * input does not create workflow-run history.
 *
 * The created-agent overload requires a value default-exported by exactly one
 * discovered `agents/<name>.ts` module. The named overload targets a discovered
 * agent module by name.
 *
 * Delivery durability depends on the generated target. Node uses a
 * process-lifetime in-memory queue by default. Cloudflare durably admits work
 * to the target agent Durable Object and may retry processing after an
 * interruption. Cloudflare processing can therefore be at-least-once; design
 * external side effects to be idempotent.
 */
declare function dispatch(agent: CreatedAgent, request: AgentDispatchRequest): Promise<DispatchReceipt>;
declare function dispatch(request: NamedAgentDispatchRequest): Promise<DispatchReceipt>;
/**
 * Not part of the public API — exposed via `@flue/runtime/internal` only
 * because the generated entry imports it from a stable bare specifier.
 */
declare function configureFlueRuntime(cfg: FlueRuntime): void;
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
declare function flue(): Hono;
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
declare function createDefaultFlueApp(): Hono;
interface HandleRunRouteOptions {
  runStore?: RunStore;
  workflowName: string;
  runId: string;
}
/** Serve run metadata (`RunRecord`) for a workflow-scoped run lookup. */
declare function handleRunRouteRequest(opts: HandleRunRouteOptions): Promise<Response>;
//#endregion
export { failRecoveredRun as C, invokeWorkflowAttached as D, invokeDirectAttached as E, assertAgentDispatchAdmissionInput as S, handleWorkflowRequest as T, HandleWorkflowOptions as _, FlueRuntime as a, WorkflowAttachedInvocationResult as b, configureFlueRuntime as c, flue as d, handleRunRouteRequest as f, HandleAgentOptions as g, FailRecoveredRunOptions as h, FlueForwardTarget as i, createDefaultFlueApp as l, DirectAttachedOptions as m, FlueForwardRouter as n, FlueRuntimeTarget as o, CreateContextFn as p, FlueForwardRunIndex as r, HandleRunRouteOptions as s, AgentManifestEntry as t, dispatch as u, InvokeWorkflowAttachedOptions as v, handleAgentRequest as w, WorkflowHandler as x, StartWorkflowAdmissionFn as y };