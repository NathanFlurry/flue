import { $ as SessionEnv, C as FlueEventInput, S as FlueEventCallback, T as FlueHarness, _ as DispatchReceipt, b as FlueContext, c as AttachedAgentEvent, et as SessionStore, f as CallHandle, g as DirectAgentPayload, h as CreatedAgent, i as AgentHarnessOptions, q as PromptResponse, t as AgentConfig, x as FlueEvent } from "./types-DU_ZkvZJ.mjs";
import { i as EventStreamStore } from "./event-stream-store-BOWKLZ04.mjs";
import { u as RunStore } from "./run-store-BfURMBYG.mjs";

//#region src/client.d.ts
interface FlueContextConfig {
  id: string;
  runId?: string;
  dispatchId?: string;
  payload: any;
  env: Record<string, any>;
  /**
   * Host-provided agent-config seeds (`resolveModel`, `packagedSkills`, and
   * runtime-wide defaults). `systemPrompt`, `skills`, and `model` are
   * runtime-owned — discovered from the session cwd and resolved from the
   * agent definition during harness initialization — so they are not inputs.
   */
  agentConfig: Omit<AgentConfig, 'systemPrompt' | 'skills' | 'model'>;
  createDefaultEnv: () => Promise<SessionEnv>;
  defaultStore: SessionStore;
  /**
   * The current HTTP request, if any. Surfaced to handlers as `ctx.req`.
   * Build plugins pass the standard Fetch `Request` through; non-HTTP entry
   * points (e.g. future cron triggers) leave it undefined.
   */
  req?: Request;
  initialEventIndex?: number;
  submissionStore?: AgentSubmissionStore;
}
/** Extends FlueContext with server-only methods. Agent handlers only see FlueContext. */
interface FlueContextInternal extends FlueContext {
  readonly runId: string | undefined;
  initializeCreatedAgent(agent: CreatedAgent, payload: unknown, options?: AgentHarnessOptions): Promise<FlueHarness>;
  emitEvent(event: FlueEventInput): FlueEvent;
  subscribeEvent(callback: FlueEventCallback): () => void;
  setEventCallback(callback: FlueEventCallback | undefined): void;
  setSubmissionId(submissionId: string | undefined): void;
}
declare function createFlueContext(config: FlueContextConfig): FlueContextInternal;
//#endregion
//#region src/runtime/dispatch-queue.d.ts
interface DispatchInput {
  dispatchId: string;
  agent: string;
  id: string;
  input: unknown;
  acceptedAt: string;
}
interface DispatchQueue {
  enqueue(input: DispatchInput): Promise<DispatchReceipt>;
}
//#endregion
//#region src/runtime/agent-submissions.d.ts
interface DispatchAgentSubmissionInput extends DispatchInput {
  readonly kind: 'dispatch';
  readonly submissionId: string;
}
interface DirectAgentSubmissionInput {
  readonly kind: 'direct';
  readonly submissionId: string;
  readonly agent: string;
  readonly id: string;
  readonly payload: DirectAgentPayload;
  readonly acceptedAt: string;
}
type AgentSubmissionInput = DispatchAgentSubmissionInput | DirectAgentSubmissionInput;
interface AgentSubmissionInterruption {
  readonly submissionId: string;
  readonly kind: AgentSubmissionInput['kind'];
  readonly reason: 'interrupted_before_input_marker' | 'interrupted_after_input_application' | 'exhausted_retry_budget' | 'exceeded_timeout';
  readonly message: string;
  /** Tool calls that were requested but whose outcomes could not be confirmed. */
  readonly interruptedTools?: ReadonlyArray<{
    readonly name: string;
    readonly id: string;
  }>;
}
type AgentSubmissionInspection = 'absent' | 'completed' | 'continuable' | 'uncertain';
interface ProcessAgentSubmissionJournalState {
  readonly operationId: string;
  readonly turnId: string;
  readonly checkpointLeafId?: string;
  readonly streamKey?: string;
}
interface ProcessAgentSubmissionOptions {
  submissionAttempt?: SubmissionAttemptRef;
  onInputApplied?: (durability: SubmissionDurability) => Promise<void> | void;
  /** Claim timestamp used as the base for a newly resolved timeout. */
  startedAt?: number;
  /** Absolute timestamp (ms) after which the submission should be aborted. */
  timeoutAt?: number;
  journal?: {
    beforeProvider?: (state: ProcessAgentSubmissionJournalState) => Promise<void> | void;
    providerStarted?: (state: ProcessAgentSubmissionJournalState) => Promise<void> | void;
    toolRequestRecorded?: (state: ProcessAgentSubmissionJournalState & {
      toolRequest: unknown;
    }) => Promise<void> | void;
    checkpointReady?: (state: ProcessAgentSubmissionJournalState & {
      checkpointLeafId: string;
    }) => Promise<void> | void;
    committed?: (state: ProcessAgentSubmissionJournalState & {
      committedLeafId: string;
    }) => Promise<void> | void;
  };
}
interface AgentSubmissionToolRequest {
  readonly toolCalls: ReadonlyArray<{
    type: 'toolCall';
    id: string;
    name: string;
  }>;
}
/**
 * Internal durable-submission executor surface that the submission
 * coordinators drive. `Session` declares conformance so signature drift is
 * caught at compile time.
 */
interface AgentSubmissionSession {
  inspectSubmissionInput(input: AgentSubmissionInput): AgentSubmissionInspection;
  reconstructSubmissionResult(input: AgentSubmissionInput): PromptResponse | undefined;
  processSubmissionInput(input: AgentSubmissionInput, options?: ProcessAgentSubmissionOptions): CallHandle<unknown>;
  repairInterruptedToolCalls(input: AgentSubmissionInput, toolRequest: AgentSubmissionToolRequest): Promise<string | undefined>;
  recoverInterruptedStream(streamKey: string, turnCheckpointLeafId?: string): Promise<boolean>;
  recordSubmissionTerminal(input: AgentSubmissionInterruption): Promise<void>;
}
interface AgentSubmissionObserver {
  onEvent?: (event: AttachedAgentEvent) => Promise<void> | void;
}
interface AgentSubmissionAttachment {
  readonly completion: Promise<unknown>;
  detach(): void;
}
interface AgentSubmissionObserverRegistry {
  attach(submissionId: string, observer: AgentSubmissionObserver): AgentSubmissionAttachment;
  publish(submissionId: string, event: AttachedAgentEvent): Promise<void>;
  complete(submissionId: string, result: unknown): void;
  fail(submissionId: string, error: unknown): void;
}
interface AttachedAgentSubmissionReceipt {
  readonly submissionId: string;
  readonly result?: unknown;
}
type AttachedAgentSubmissionAdmission = (payload: DirectAgentPayload, onEvent?: (event: AttachedAgentEvent) => Promise<void> | void, waitForResult?: boolean) => Promise<AttachedAgentSubmissionReceipt>;
declare function createDispatchAgentSubmissionInput(input: DispatchInput): DispatchAgentSubmissionInput;
declare function createDirectAgentSubmissionInput(options: {
  agent: string;
  id: string;
  payload: DirectAgentPayload;
}): DirectAgentSubmissionInput;
declare function createAgentSubmissionSessionHandler(agent: CreatedAgent, input: AgentSubmissionInput, execute: (session: AgentSubmissionSession) => Promise<unknown> | unknown): (ctx: FlueContextInternal) => Promise<unknown>;
declare function createAgentSubmissionObserverRegistry(): AgentSubmissionObserverRegistry;
/**
 * Reconciliation disposition for an interrupted submission. Coordinators
 * use it for observer notification and replacement-attempt scheduling:
 *
 * - `replacement` — a new attempt was claimed; start processing it.
 * - `completed` — the canonical response had already completed; the
 *   submission settled as success and `result` carries the reconstructed
 *   response (or undefined when the session could not reproduce one).
 * - `requeued` — provably-unstarted work went back to the queue.
 * - `failed` — the submission was terminalized with `error`.
 * - `stale` — another attempt owns or already settled the submission;
 *   nothing for this caller to notify or start.
 */
type ReconciliationResult = {
  readonly disposition: 'replacement';
  readonly submission: AgentSubmission;
} | {
  readonly disposition: 'completed';
  readonly result: unknown;
} | {
  readonly disposition: 'requeued';
} | {
  readonly disposition: 'failed';
  readonly error: Error;
} | {
  readonly disposition: 'stale';
};
/**
 * Shared reconciliation decision tree for an interrupted running submission.
 * Used by both the Cloudflare and Node agent coordinators.
 *
 * The `createContext` callback builds a `FlueContextInternal` for handler
 * execution. The shared function selects the appropriate payload internally
 * (read-only for inspection/repair, processing for terminal handlers).
 */
declare function reconcileInterruptedSubmission(submissions: AgentSubmissionStore, submission: AgentSubmission, agent: CreatedAgent, createContext: (payload: unknown, dispatchId: string | undefined) => FlueContextInternal, lease?: {
  ownerId: string;
  leaseExpiresAt: number;
}): Promise<ReconciliationResult>;
/** Synthetic request for the submission's kind: an agent route for direct prompts, the dispatch path for dispatches. */
declare function submissionSyntheticRequest(input: AgentSubmissionInput): Request;
interface ProcessSubmissionOptions {
  /** The submission store for state queries and settlement. */
  submissions: AgentSubmissionStore;
  /** The claimed submission to process. */
  submission: AgentSubmission;
  /** Resolve a created agent by name. Must throw if absent. */
  resolveAgent: (name: string) => CreatedAgent;
  /** Build a context for this submission. */
  createContext: (payload: unknown, dispatchId: string | undefined) => FlueContextInternal;
  /** Observer registry for direct submission events and settlement. */
  observers: Pick<AgentSubmissionObserverRegistry, 'publish' | 'complete' | 'fail'>;
  /**
   * Optional abort signal. When aborted, the session finishes the current
   * turn and throws AbortError. Used by the Node coordinator for graceful
   * shutdown.
   */
  signal?: AbortSignal;
  /**
   * Called when the signal is an AbortError and should be treated as a
   * shutdown — the submission is not settled (stays in 'running'), only the
   * observer is notified. Return `true` to suppress normal settlement.
   */
  isShutdownAbort?: (error: unknown) => boolean;
  /**
   * Optional wrapper around the execution call. Used by the Cloudflare
   * coordinator to run within `runWithInstanceContext`.
   */
  wrapExecution?: <T>(fn: () => Promise<T>) => Promise<T>;
  /**
   * Called in the finally block after settlement. Used by the Cloudflare
   * coordinator to trigger post-settlement reconciliation.
   */
  onSettled?: () => void;
}
/**
 * Shared submission processing logic used by both Node and Cloudflare
 * coordinators. Validates the submission, creates a context, wires event
 * forwarding for direct submissions, runs the agent handler, and settles
 * the submission on success or failure.
 */
declare function processSubmission(opts: ProcessSubmissionOptions): Promise<void>;
//#endregion
//#region src/agent-execution-store.d.ts
/** Default maximum total attempts before terminalization. */
declare const DURABILITY_DEFAULT_MAX_ATTEMPTS = 10;
/** Default submission timeout in milliseconds (one hour). */
declare const DURABILITY_DEFAULT_TIMEOUT_MS = 3600000;
/** Default lease duration for submission ownership in milliseconds (30 seconds). */
declare const LEASE_DURATION_MS = 30000;
type AgentSubmissionStatus = 'queued' | 'running' | 'settled';
interface AgentSubmission {
  readonly sequence: number;
  readonly submissionId: string;
  readonly sessionKey: string;
  readonly kind: 'dispatch' | 'direct';
  readonly input: AgentSubmissionInput;
  readonly status: AgentSubmissionStatus;
  readonly acceptedAt: number;
  readonly attemptId?: string;
  readonly inputAppliedAt?: number;
  readonly recoveryRequestedAt?: number;
  readonly startedAt?: number;
  readonly error?: string;
  readonly attemptCount: number;
  readonly maxRetry: number;
  readonly timeoutAt: number;
  readonly ownerId?: string;
  readonly leaseExpiresAt: number;
}
interface SubmissionAttemptRef {
  readonly submissionId: string;
  readonly attemptId: string;
}
interface SubmissionClaimRef extends SubmissionAttemptRef {
  readonly ownerId: string;
  readonly leaseExpiresAt: number;
}
interface SubmissionDurability {
  readonly maxRetry: number;
  readonly timeoutAt: number;
}
/**
 * Flue-owned durable evidence that a submission attempt was started and has
 * not yet settled. The Cloudflare coordinator inserts a marker immediately
 * before starting an attempt fiber and deletes it when the attempt settles;
 * reconciliation treats a fresh marker as proof that the attempt may still
 * be running and must not be reconciled as interrupted.
 */
interface AgentAttemptMarker {
  readonly submissionId: string;
  readonly attemptId: string;
  readonly createdAt: number;
}
interface AgentDispatchReceipt {
  readonly submissionId: string;
  readonly acceptedAt: number;
}
type AgentDispatchAdmission = {
  readonly kind: 'submission';
  readonly submission: AgentSubmission;
} | {
  readonly kind: 'retained_receipt';
  readonly receipt: AgentDispatchReceipt;
} | {
  readonly kind: 'conflict';
};
type AgentTurnJournalPhase = 'before_provider' | 'provider_started' | 'tool_request_recorded' | 'committed';
interface AgentTurnJournal {
  readonly submissionId: string;
  readonly sessionKey: string;
  readonly kind: 'dispatch' | 'direct';
  readonly attemptId: string;
  readonly operationId: string;
  readonly turnId: string;
  readonly phase: AgentTurnJournalPhase;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly checkpointLeafId?: string;
  readonly toolRequest?: unknown;
  readonly streamKey?: string;
  readonly streamConsumedAt?: number;
  readonly committed: boolean;
  readonly committedLeafId?: string;
}
interface CreateTurnJournalInput {
  readonly submissionId: string;
  readonly sessionKey: string;
  readonly kind: 'dispatch' | 'direct';
  readonly attemptId: string;
  readonly operationId: string;
  readonly turnId: string;
  readonly phase: AgentTurnJournalPhase;
  readonly checkpointLeafId?: string;
  readonly toolRequest?: unknown;
}
/**
 * Durable submission lifecycle storage.
 *
 * This is one contract for every backend — there are no SQL-only or
 * "expert" tiers. The per-method invariants below are written in terms of
 * observable behavior, not storage primitives, so a non-SQL backend
 * (MongoDB, a key-value store) implements them natively. Where a method is
 * described as atomic, concurrent callers must never both observe success;
 * whether that is achieved with transactions, conditional updates, or
 * unique indexes is the adapter's choice. Verify an implementation with
 * `defineStoreContractTests` from `@flue/runtime/test-utils`.
 *
 * Stability: the turn-journal, stream-chunk, and lease method groups (and
 * the {@link AgentTurnJournalPhase} union) mirror the durable-execution
 * engine and are subject to change until 1.0. This applies to every
 * backend equally.
 */
interface AgentSubmissionStore {
  /** Return the submission, or `null` when the id is unknown. */
  getSubmission(submissionId: string): Promise<AgentSubmission | null>;
  /** Return the submission's turn journal, or `null` when none was ever begun. */
  getTurnJournal(submissionId: string): Promise<AgentTurnJournal | null>;
  /** True while any submission is queued or running. */
  hasUnsettledSubmissions(): Promise<boolean>;
  /**
   * Queued submissions that are each the oldest unsettled submission of
   * their session, in admission order. At most one runnable head exists
   * per session; later queued work in the same session is excluded until
   * everything admitted before it has settled.
   */
  listRunnableSubmissions(): Promise<AgentSubmission[]>;
  /** All running submissions, in admission order. */
  listRunningSubmissions(): Promise<AgentSubmission[]>;
  /**
   * Create the submission's journal, or replace an existing one in place:
   * the new turn's identity and phase are written, stream and commit state
   * are reset, and the revision increases. Returns whether a journal was
   * written.
   */
  beginTurnJournal(input: CreateTurnJournalInput): Promise<boolean>;
  /**
   * Advance the phase of the uncommitted journal owned by `attempt`,
   * merging any provided options into the journal (absent options keep
   * their stored values). Returns `false` — without writing — when the
   * journal is missing, already committed, or owned by another attempt.
   */
  updateTurnJournalPhase(attempt: SubmissionAttemptRef, phase: AgentTurnJournalPhase, options?: {
    checkpointLeafId?: string;
    toolRequest?: unknown;
    streamKey?: string;
  }): Promise<boolean>;
  /**
   * Transition the journal to `committed`, recording `committedLeafId`.
   * Only an UNCOMMITTED journal owned by `attempt` transitions; a second
   * commit, a stale attempt, or a missing journal returns `false` and
   * leaves the stored commit untouched.
   */
  commitTurnJournal(attempt: SubmissionAttemptRef, committedLeafId: string): Promise<boolean>;
  /**
   * Stamp the journal's stream-consumed timestamp at most once. Succeeds
   * only when the uncommitted journal is owned by `attempt`, stores the
   * same `streamKey`, and has not been marked before; otherwise `false`.
   */
  markStreamConsumed(attempt: SubmissionAttemptRef, streamKey: string): Promise<boolean>;
  /**
   * Recovery handoff: atomically move a running submission and its
   * uncommitted journal from `attempt` to `nextAttemptId`, increment
   * `attemptCount`, clear any pending recovery request, and (when given)
   * install the new lease. Returns the updated submission, or `null` —
   * without writing — when the submission is not running under `attempt`.
   */
  replaceTurnJournalAttempt(attempt: SubmissionAttemptRef, nextAttemptId: string, lease?: {
    ownerId: string;
    leaseExpiresAt: number;
  }): Promise<AgentSubmission | null>;
  /**
   * Insert a segment keyed by (`streamKey`, `segmentIndex`). When that key
   * already exists, return `false` WITHOUT overwriting the stored body.
   */
  appendStreamChunkSegment(streamKey: string, segmentIndex: number, body: string): Promise<boolean>;
  /** All segments for the stream, ordered by `segmentIndex` ascending. */
  getStreamChunkSegments(streamKey: string): Promise<Array<{
    segmentIndex: number;
    body: string;
  }>>;
  /** Remove every segment for the stream; a no-op when none exist. */
  deleteStreamChunkSegments(streamKey: string): Promise<void>;
  /**
   * Idempotent admission keyed by dispatch id. An exact replay (same id,
   * same payload) returns the already-admitted submission; the same id
   * with a different payload returns `conflict`; an id whose settled row
   * was removed by session deletion returns its retained receipt. Throws
   * while the target session is being deleted.
   */
  admitDispatch(input: DispatchInput): Promise<AgentDispatchAdmission>;
  /**
   * Admit a direct prompt as a queued submission. Idempotent for an exact
   * replay of the same submission id and payload. Throws while the target
   * session is being deleted.
   */
  admitDirect(input: DirectAgentSubmissionInput): Promise<AgentSubmission>;
  /**
   * Atomic compare-and-set. Transition the submission from queued to
   * running ONLY when it is currently queued and is the runnable head of
   * its session (no earlier unsettled submission in the same session),
   * recording the attempt id, owner, lease expiry, and start time,
   * incrementing `attemptCount`, resetting `maxRetry` to the system
   * default, and initializing `timeoutAt` when still unset (a previously
   * initialized timeout is preserved across requeue/reclaim). Returns the
   * claimed submission, or `null` when any condition fails. Two concurrent
   * claims for the same submission must never both succeed.
   */
  claimSubmission(claim: SubmissionClaimRef): Promise<AgentSubmission | null>;
  /**
   * Record once that the submission's input was canonically applied,
   * installing the supplied durability (or defaults) on first application.
   * Gated on a running submission owned by `attempt`; otherwise `false`.
   */
  markSubmissionInputApplied(attempt: SubmissionAttemptRef, durability?: SubmissionDurability): Promise<boolean>;
  /**
   * Stamp `recoveryRequestedAt` once. Gated on a running submission owned
   * by `attempt`; otherwise `false`.
   */
  requestSubmissionRecovery(attempt: SubmissionAttemptRef): Promise<boolean>;
  /**
   * Return a running submission to queued — clearing its attempt, owner,
   * and lease — ONLY while input has not been applied and `attempt` owns
   * the submission; otherwise `false`.
   */
  requeueSubmissionBeforeInputApplied(attempt: SubmissionAttemptRef): Promise<boolean>;
  /**
   * Settle the submission successfully. Gated on a running submission
   * owned by `attempt`: a stale attempt or an already-settled submission
   * returns `false` and preserves the first terminal state.
   */
  completeSubmission(attempt: SubmissionAttemptRef): Promise<boolean>;
  /**
   * Settle the submission with an error message. Same gating as
   * {@link completeSubmission}: the first terminal state wins.
   */
  failSubmission(attempt: SubmissionAttemptRef, error: unknown): Promise<boolean>;
  /**
   * Durably record that the attempt was started. Idempotent: re-inserting
   * the same (submissionId, attemptId) keeps the original `createdAt`.
   */
  insertAttemptMarker(attempt: SubmissionAttemptRef): Promise<void>;
  /** Delete the marker matching both ids exactly; a no-op when absent. */
  deleteAttemptMarker(attempt: SubmissionAttemptRef): Promise<void>;
  /** All attempt markers. */
  listAttemptMarkers(): Promise<AgentAttemptMarker[]>;
  /**
   * Extend the lease expiry (now + `LEASE_DURATION_MS`) for each listed
   * submission that is running AND owned by `ownerId`. Submissions owned
   * by another coordinator, settled, or unknown are silently skipped.
   */
  renewLeases(ownerId: string, submissionIds: string[]): Promise<void>;
  /**
   * Running submissions whose lease has expired (a positive
   * `leaseExpiresAt` in the past). Queued and settled submissions are
   * never returned.
   */
  listExpiredSubmissions(): Promise<AgentSubmission[]>;
  /**
   * Delete all settled submission state for the session. Three phases:
   * (1) reject when any submission in the session is queued or running,
   * else durably write a deletion marker that blocks new admissions;
   * (2) invoke `deleteSessionTree` (the runtime's snapshot deletion) —
   * when it throws, remove the marker so the session returns to a usable
   * state and rethrow; (3) retain a receipt for each settled dispatch
   * admitted before the marker, remove those submissions and their
   * journals/chunks, then remove the marker. Concurrent calls for the
   * same session key share one in-flight deletion.
   */
  deleteSession(sessionKey: string, deleteSessionTree: () => Promise<void>): Promise<void>;
  /**
   * List session keys with a durable deletion marker (deletion started but
   * never completed, e.g. the process crashed mid-deletion). Coordinators
   * resume these at startup by calling {@link deleteSession} again —
   * otherwise the marker blocks all admissions for the session forever.
   */
  listPendingSessionDeletions(): Promise<string[]>;
}
interface AgentExecutionStore {
  readonly sessions: SessionStore;
  readonly submissions: AgentSubmissionStore;
}
/** The complete set of stores a {@link PersistenceAdapter} provides. */
interface PersistenceStores {
  /** Agent session snapshots and durable submission lifecycle storage. */
  readonly executionStore: AgentExecutionStore;
  /** Workflow run records, lookup, and listing. */
  readonly runStore: RunStore;
  /** Durable append-only event streams for agents and workflow runs. */
  readonly eventStreamStore: EventStreamStore;
}
/**
 * A persistence adapter provides the {@link PersistenceStores} bundle backed
 * by a specific database. Users configure persistence by creating a `db.ts`
 * file in their source root and default-exporting an adapter.
 *
 * Adapter packages export a factory function that returns this interface.
 * The built-in `sqlite()` adapter is available from `@flue/runtime/node`.
 *
 * Lifecycle: the framework calls `migrate()` (if present) once at startup
 * to bring the store to the current schema/format version, then awaits
 * `connect()` once to obtain every store — an unreachable or misconfigured
 * database fails at boot, not inside the first request. On shutdown,
 * `close()` is called to release resources.
 *
 * Versioning obligation (storage-agnostic): an adapter durably records its
 * schema/format version when it first creates the store, and fails loudly —
 * before reading or writing any data — when opened against a store recorded
 * with an unknown or newer version (e.g. throw
 * `PersistedSchemaVersionError`, exported from `@flue/runtime/adapter`).
 * The built-in SQL adapters implement this with a one-row `flue_meta`
 * key/value table (key `'schema_version'`); non-SQL adapters implement the
 * same obligation natively (a key, a meta document, etc.).
 */
interface PersistenceAdapter {
  /**
   * Open the database and return every store. Awaited once at startup, so
   * async pool setup, remote handshakes, and — for adapters without
   * {@link migrate} — the schema-version check belong here.
   */
  connect(): PersistenceStores | Promise<PersistenceStores>;
  /**
   * Bring the store to the current schema/format version.
   * Called once at startup before {@link connect}. Creates any missing
   * schema, durably records the schema/format version when the store is
   * first created, and fails loudly when the store records an unknown or
   * newer version. Adapters that create schema implicitly (e.g. LMDB) may
   * omit this method, but must still uphold the versioning obligation in
   * their store-creating paths.
   */
  migrate?(): void | Promise<void>;
  /** Gracefully release resources (connection pools, file handles). */
  close?(): void | Promise<void>;
}
//#endregion
export { createDirectAgentSubmissionInput as A, AttachedAgentSubmissionAdmission as C, ProcessSubmissionOptions as D, ProcessAgentSubmissionOptions as E, DispatchInput as F, DispatchQueue as I, FlueContextConfig as L, processSubmission as M, reconcileInterruptedSubmission as N, createAgentSubmissionObserverRegistry as O, submissionSyntheticRequest as P, FlueContextInternal as R, AgentSubmissionSession as S, DispatchAgentSubmissionInput as T, SubmissionDurability as _, AgentSubmission as a, AgentSubmissionObserver as b, AgentTurnJournalPhase as c, DURABILITY_DEFAULT_TIMEOUT_MS as d, LEASE_DURATION_MS as f, SubmissionClaimRef as g, SubmissionAttemptRef as h, AgentExecutionStore as i, createDispatchAgentSubmissionInput as j, createAgentSubmissionSessionHandler as k, CreateTurnJournalInput as l, PersistenceStores as m, AgentDispatchAdmission as n, AgentSubmissionStore as o, PersistenceAdapter as p, AgentDispatchReceipt as r, AgentTurnJournal as s, AgentAttemptMarker as t, DURABILITY_DEFAULT_MAX_ATTEMPTS as u, AgentSubmissionInput as v, DirectAgentSubmissionInput as w, AgentSubmissionObserverRegistry as x, AgentSubmissionInterruption as y, createFlueContext as z };