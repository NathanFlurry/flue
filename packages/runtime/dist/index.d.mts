import { n as ToolDefinition, r as ToolParameters, t as ToolArgs } from "./tool-types-6GUMYEa-.mjs";
import { $ as SessionEnv, A as LlmImageContent, B as ModelConfig, D as FlueSession, E as FlueLogger, F as LlmToolCall, G as PromptModel, H as PackagedSkillDirectory, I as LlmToolResultMessage, J as PromptResultResponse, K as PromptOptions, L as LlmTurnPurpose, M as LlmTextContent, N as LlmThinkingContent, O as FlueSessions, P as LlmTool, Q as SessionEntry, R as LlmUserMessage, T as FlueHarness, U as PackagedSkillFile, V as NamedAgentDispatchRequest, W as PromptImage, X as SandboxFactory, Y as PromptUsage, _ as DispatchReceipt, a as AgentProfile, at as Skill, b as FlueContext, c as AttachedAgentEvent, ct as TaskOptions, d as BashLike, dt as WorkflowRouteHandler, f as CallHandle, h as CreatedAgent, i as AgentHarnessOptions, it as ShellResult, j as LlmMessage, k as LlmAssistantMessage, lt as TaskSessionRef, m as CompactionEntry, n as AgentCreateContext, nt as SessionToolFactoryOptions, o as AgentRouteHandler, ot as SkillOptions, p as CompactionConfig, q as PromptResponse, r as AgentDispatchRequest, rt as ShellOptions, s as AgentRuntimeConfig, st as SkillReference, tt as SessionToolFactory, u as BashFactory, ut as ThinkingLevel, v as DurabilityConfig, w as FlueFs, x as FlueEvent, y as FileStat, z as MessageEntry } from "./types-DU_ZkvZJ.mjs";
import { a as ListRunsResponse, c as RunRecord, i as ListRunsOpts, l as RunStatus, s as RunPointer } from "./run-store-BfURMBYG.mjs";
import { n as FlueForwardRouter, t as AgentManifestEntry, u as dispatch } from "./flue-app-B8xKb7wN.mjs";
import { i as ProviderRegistration, o as registerApiProvider, r as HttpProviderRegistration, s as registerProvider } from "./providers-B7ipM9EH.mjs";
import { i as createSandboxSessionEnv, n as bash, t as SandboxApi } from "./sandbox-C9WltBJc.mjs";
import { _ as ToolInputValidationError, a as ProviderRegistrationError, c as SessionBusyError, d as SkillNotRegisteredError, f as SubagentNotDeclaredError, g as TaskDepthExceededError, h as SubmissionTimeoutError, l as SessionDeletedError, m as SubmissionRetryExhaustedError, n as ModelNotConfiguredError, o as SandboxOperationUnsupportedError, p as SubmissionInterruptedError, r as OperationFailedError, s as SessionAlreadyExistsError, t as FlueError, u as SessionNotFoundError, v as ToolNameConflictError, y as ToolValidationIssue } from "./errors-DzYDTxkE.mjs";
import { t as defineTool } from "./tool-BkcBPfui.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { AgentTool } from "@earendil-works/pi-agent-core";
//#region src/agent-definition.d.ts
/**
 * Validates and returns a reusable agent profile. Use profiles as the baseline
 * for a created agent or as named subagents available to `session.task()`.
 *
 * Throws when the profile contains unknown fields, invalid capabilities,
 * duplicate capability names, or circular subagents.
 */
declare function defineAgentProfile(profile: AgentProfile): AgentProfile;
/**
 * Creates an agent initializer. Default-export the returned value from an
 * `agents/<name>.ts` module to define an addressable agent, or pass it to
 * `ctx.init()` inside a workflow.
 *
 * The initializer runs whenever the runtime initializes a harness from the
 * created agent: when a workflow calls `ctx.init()`, and when the runtime
 * prepares an addressable agent interaction. Do not treat it as a one-time
 * constructor for a persistent agent instance id. Return a runtime config
 * object with `model: '<provider>/<model>'`, `model: false`, or a profile with
 * its own model field.
 */
declare function createAgent<TPayload = unknown, TEnv = Record<string, any>>(initialize: (context: AgentCreateContext<TPayload, TEnv>) => AgentRuntimeConfig | Promise<AgentRuntimeConfig>): CreatedAgent<TPayload, TEnv>;
//#endregion
//#region src/event-redaction.d.ts
/**
 * Sentinel that replaces raw base64 image bytes in event payloads. Events keep
 * an image's presence and `mimeType` visible without carrying the payload
 * itself, so observers and persisted run history never retain image bytes.
 * Session history (model context) is unaffected and retains the real bytes.
 */
declare const IMAGE_DATA_OMITTED = "[image data omitted from event]";
//#endregion
//#region src/mcp.d.ts
/** Remote MCP transport. */
type McpTransport = 'streamable-http' | 'sse';
/** Options for {@link connectMcpServer}. */
interface McpServerOptions {
  /** MCP server endpoint. */
  url: string | URL;
  /** Defaults to modern streamable HTTP. Use `'sse'` for legacy MCP servers. */
  transport?: McpTransport;
  /** Headers merged into MCP transport requests. */
  headers?: HeadersInit;
  /** Additional MCP transport request configuration. */
  requestInit?: RequestInit;
  /** Custom fetch implementation used by the MCP transport. */
  fetch?: typeof fetch;
  /** Per-request timeout in milliseconds for MCP requests. Defaults to the MCP SDK default (60 seconds). */
  timeoutMs?: number;
  /** Reset the per-request timeout whenever the server sends a progress notification. Defaults to `false`. */
  resetTimeoutOnProgress?: boolean;
}
/** Connection returned by {@link connectMcpServer}. */
interface McpServerConnection {
  /** Server name supplied to {@link connectMcpServer}. */
  name: string;
  /** MCP tools adapted into ordinary Flue tool definitions. */
  tools: ToolDefinition[];
  /** Close the underlying MCP client connection. */
  close(): Promise<void>;
}
/**
 * Connects to a remote MCP server and adapts its listed tools into ordinary
 * Flue tool definitions.
 *
 * Adapted tool names use `mcp__<server>__<tool>`. Unsupported characters are
 * replaced with underscores, and duplicate adapted names are rejected. Close
 * the returned connection when its tools are no longer needed.
 */
declare function connectMcpServer(name: string, options: McpServerOptions): Promise<McpServerConnection>;
//#endregion
//#region src/result.d.ts
/**
 * Thrown when the LLM calls the `give_up` tool, indicating it cannot produce a
 * result that conforms to the required schema. Carries the LLM-supplied
 * `reason` and the assistant transcript leading up to the give-up.
 */
declare class ResultUnavailableError extends Error {
  readonly reason: string;
  readonly assistantText: string;
  constructor(reason: string, assistantText: string);
}
//#endregion
//#region src/runtime/events.d.ts
/**
 * Receives a decorated event and its originating context. Workflow
 * events may carry `runId`; direct and dispatched agent events carry
 * `instanceId` and optional `dispatchId` without becoming workflow runs.
 * Subscriber failures are logged and do not halt dispatch or the originating
 * execution. Returned promises are observed for rejection but are not awaited.
 */
type FlueEventSubscriber = (event: FlueEvent, ctx: FlueContext) => void | Promise<void>;
/**
 * Subscribe to live workflow-run or agent-interaction activity emitted in this isolate.
 * The subscription does not replay durable workflow history or aggregate events
 * across processes or Cloudflare Durable Object isolates.
 *
 * Usage (typically at the top of `app.ts`):

 *
 *     import { observe } from '@flue/runtime';
 *
 *     observe((event, ctx) => {
 *       if (event.type === 'run_end' && event.isError) {
 *         // ship to your error reporter, metrics sink, etc.
 *       }
 *     });
 *
 * The returned function unsubscribes the listener. Most error
 * reporting and telemetry use cases register once at startup and
 * never unsubscribe — the returned function is provided for tests
 * and dynamic-wiring scenarios.
 *
 * Subscribers are invoked synchronously from the event emit path. They should
 * treat events as read-only, remain cheap, and return quickly; returned promises
 * are observed for rejection but are not awaited. Queue substantial work outside
 * the callback rather than blocking emission.
 */
declare function observe(subscriber: FlueEventSubscriber): () => void;
//#endregion
//#region src/runtime/inspect.d.ts
/**
 * Lists workflow-run summaries (`RunPointer`s) newest-first, filtered by
 * `status`/`workflowName` and paginated via the opaque `cursor` returned in
 * {@link ListRunsResponse.nextCursor}.
 */
declare function listRuns(options?: ListRunsOpts): Promise<ListRunsResponse>;
/**
 * Retrieves one workflow-run record, or `null` when no run with this id is
 * recorded.
 */
declare function getRun(runId: string): Promise<RunRecord | null>;
/** Lists the agents built into this deployment. */
declare function listAgents(): Promise<AgentManifestEntry[]>;
//#endregion
export { type AgentCreateContext, type AgentDispatchRequest, type AgentHarnessOptions, type AgentManifestEntry, type AgentProfile, type AgentRouteHandler, type AgentRuntimeConfig, type AttachedAgentEvent, type BashFactory, type BashLike, type CallHandle, type CompactionConfig, type CompactionEntry, type CreatedAgent, type DispatchReceipt, type DurabilityConfig, type FileStat, type FlueContext, FlueError, type FlueEvent, type FlueEventSubscriber, type FlueForwardRouter, type FlueFs, type FlueHarness, type FlueLogger, type FlueSession, type FlueSessions, type HttpProviderRegistration, IMAGE_DATA_OMITTED, type ListRunsOpts, type ListRunsResponse, type LlmAssistantMessage, type LlmImageContent, type LlmMessage, type LlmTextContent, type LlmThinkingContent, type LlmTool, type LlmToolCall, type LlmToolResultMessage, type LlmTurnPurpose, type LlmUserMessage, type McpServerConnection, type McpServerOptions, type McpTransport, type MessageEntry, type ModelConfig, ModelNotConfiguredError, type NamedAgentDispatchRequest, OperationFailedError, type PackagedSkillDirectory, type PackagedSkillFile, type PromptImage, type PromptModel, type PromptOptions, type PromptResponse, type PromptResultResponse, type PromptUsage, type ProviderRegistration, ProviderRegistrationError, ResultUnavailableError, type RunPointer, type RunRecord, type RunStatus, type SandboxApi, type SandboxFactory, SandboxOperationUnsupportedError, SessionAlreadyExistsError, SessionBusyError, SessionDeletedError, type SessionEntry, type SessionEnv, SessionNotFoundError, type SessionToolFactory, type SessionToolFactoryOptions, type ShellOptions, type ShellResult, type Skill, SkillNotRegisteredError, type SkillOptions, type SkillReference, SubagentNotDeclaredError, SubmissionInterruptedError, SubmissionRetryExhaustedError, SubmissionTimeoutError, TaskDepthExceededError, type TaskOptions, type TaskSessionRef, type ThinkingLevel, type ToolArgs, type ToolDefinition, ToolInputValidationError, ToolNameConflictError, type ToolParameters, type ToolValidationIssue, type WorkflowRouteHandler, bash, connectMcpServer, createAgent, createSandboxSessionEnv, defineAgentProfile, defineTool, dispatch, getRun, listAgents, listRuns, observe, registerApiProvider, registerProvider };