import { Q as SessionEntry, Z as SessionData, et as SessionStore, lt as TaskSessionRef, m as CompactionEntry, z as MessageEntry } from "./types-DU_ZkvZJ.mjs";
import { F as DispatchInput, T as DispatchAgentSubmissionInput, _ as SubmissionDurability, a as AgentSubmission, c as AgentTurnJournalPhase, d as DURABILITY_DEFAULT_TIMEOUT_MS, f as LEASE_DURATION_MS, g as SubmissionClaimRef, h as SubmissionAttemptRef, i as AgentExecutionStore, j as createDispatchAgentSubmissionInput, l as CreateTurnJournalInput, m as PersistenceStores, n as AgentDispatchAdmission, o as AgentSubmissionStore, p as PersistenceAdapter, r as AgentDispatchReceipt, s as AgentTurnJournal, t as AgentAttemptMarker, u as DURABILITY_DEFAULT_MAX_ATTEMPTS, w as DirectAgentSubmissionInput } from "./agent-execution-store-CE1hBnxy.mjs";
import { a as MAX_READ_LIMIT, c as formatOffset, i as EventStreamStore, l as parseOffset, n as EventStreamMeta, r as EventStreamReadResult, t as DEFAULT_READ_LIMIT } from "./event-stream-store-BOWKLZ04.mjs";
import { a as ListRunsResponse, c as RunRecord, d as decodeRunCursor, f as encodeRunCursor, i as ListRunsOpts, l as RunStatus, n as DEFAULT_LIST_LIMIT, o as MAX_LIST_LIMIT, r as EndRunInput, s as RunPointer, t as CreateRunInput, u as RunStore } from "./run-store-BfURMBYG.mjs";
import { i as PersistedSchemaVersionError } from "./errors-DzYDTxkE.mjs";
//#region src/adapter-helpers.d.ts
/**
 * Agent-mode submissions (HTTP and dispatch) always target the
 * default harness. Named harnesses exist for multi-harness workflows
 * (`ctx.init(agent, { name: 'setup' })`), but external submissions do
 * not select a harness — they implicitly use `'default'`.
 *
 * Exported for adapter implementations that construct session storage keys.
 */
declare const SUBMISSION_HARNESS_NAME = "default";
/**
 * Agent-mode submissions always target the default session of the
 * default harness; external submissions cannot select a session.
 *
 * Exported for adapter implementations that construct session storage keys.
 */
declare const SUBMISSION_SESSION_NAME = "default";
/**
 * Context needed for submission payload validation.
 *
 * Adapters extract these fields from their storage-specific row/document
 * type before calling {@link isSubmissionPayload}.
 */
interface SubmissionPayloadContext {
  readonly kind: string;
  readonly submissionId: string;
  readonly sessionKey: string;
  readonly acceptedAt: number;
}
/**
 * Validate that a parsed JSON payload matches the expected submission shape.
 *
 * Used after `JSON.parse(payload)` to verify the deserialized object is a
 * well-formed `AgentSubmissionInput` that is consistent with the stored
 * submission metadata.
 */
declare function isSubmissionPayload(input: unknown, ctx: SubmissionPayloadContext): input is AgentSubmission['input'];
/**
 * Parse an ISO timestamp string into epoch milliseconds.
 * Throws with a `[flue]` error if the value is not a finite number.
 */
declare function parseAcceptedAt(value: string, label: string): number;
/**
 * Deduplicate concurrent `deleteSession` calls for the same session key.
 *
 * If a deletion is already in progress for the given key, returns the
 * existing promise. Otherwise, calls `runDeletion` and tracks the result.
 * The tracking entry is removed after the promise settles (success or failure).
 */
declare function deduplicateSessionDeletion(pending: Map<string, Promise<void>>, sessionKey: string, runDeletion: () => Promise<void>): Promise<void>;
/**
 * Clamp a caller-supplied page/chunk limit to a safe range.
 *
 * Invalid, non-finite, and non-positive values fall back to `defaultLimit`;
 * valid values are capped at `maxLimit`. Used by run listings
 * (`DEFAULT_LIST_LIMIT`/`MAX_LIST_LIMIT`) and event stream reads
 * (`DEFAULT_READ_LIMIT`/`MAX_READ_LIMIT`).
 */
declare function clampLimit(limit: number | undefined, defaultLimit: number, maxLimit: number): number;
//#endregion
//#region src/session-identity.d.ts
declare function createSessionStorageKey(instanceId: string, harness: string, session: string): string;
//#endregion
//#region src/schema-version.d.ts
/**
 * Current schema/format version of Flue's built-in persisted stores.
 *
 * Bump this when a persisted format changes incompatibly, together with
 * `migrate()` logic that brings older stores to the new version.
 */
declare const FLUE_SCHEMA_VERSION = 1;
/**
 * Throw {@link PersistedSchemaVersionError} unless the stored version matches
 * the current {@link FLUE_SCHEMA_VERSION}.
 *
 * Adapters call this with the version value they recorded at store creation.
 * A version greater than the current one means the store was written by a
 * newer Flue version and must not be read; any other mismatch means the
 * version marker is unrecognized.
 */
declare function assertSupportedFlueSchemaVersion(storedVersion: string): void;
//#endregion
//#region src/persisted-images.d.ts
interface PersistedImageChunk {
  imageId: string;
  index: number;
  count: number;
  data: string;
}
interface ExtractedImages<T> {
  value: T;
  chunks: PersistedImageChunk[];
}
//#endregion
//#region src/persisted-image-placement.d.ts
interface PersistedChunkOwner {
  kind: 'session_entry' | 'submission';
  id: string;
  part: string;
}
interface PersistedChunkRow {
  imageId: string;
  index: number;
  count: number;
  data: string;
}
interface PersistedChunkStore<Result = void> {
  read(owner: PersistedChunkOwner): Result extends Promise<unknown> ? Promise<PersistedChunkRow[]> : PersistedChunkRow[];
  replace(owner: PersistedChunkOwner, chunks: readonly PersistedImageChunk[]): Result;
  delete(owner: PersistedChunkOwner): Result;
  deleteMany(owners: readonly PersistedChunkOwner[]): Result;
  deleteOwner(kind: PersistedChunkOwner['kind'], id: string): Result;
}
declare function sessionEntryChunkOwner(sessionId: string, entryId: string): PersistedChunkOwner;
declare function submissionChunkOwner(submissionId: string): PersistedChunkOwner;
declare function prepareSessionEntry(entry: SessionEntry): ExtractedImages<SessionEntry>;
declare function prepareDirectSubmission(input: DirectAgentSubmissionInput): ExtractedImages<DirectAgentSubmissionInput>;
declare function hydratePersistedSessionEntry(entry: SessionEntry, rows: readonly PersistedChunkRow[]): SessionEntry;
declare function hydratePersistedDirectSubmission(input: DirectAgentSubmissionInput, rows: readonly PersistedChunkRow[]): DirectAgentSubmissionInput;
declare function matchesPersistedDirectSubmission(input: DirectAgentSubmissionInput, persistedInput: DirectAgentSubmissionInput, rows: readonly PersistedChunkRow[]): boolean;
declare function samePersistedChunks(left: readonly PersistedChunkRow[], right: readonly PersistedImageChunk[]): boolean;
//#endregion
export { type AgentAttemptMarker, type AgentDispatchAdmission, type AgentDispatchReceipt, type AgentExecutionStore, type AgentSubmission, type AgentSubmissionStore, type AgentTurnJournal, type AgentTurnJournalPhase, type CompactionEntry, type CreateRunInput, type CreateTurnJournalInput, DEFAULT_LIST_LIMIT, DEFAULT_READ_LIMIT, DURABILITY_DEFAULT_MAX_ATTEMPTS, DURABILITY_DEFAULT_TIMEOUT_MS, type DirectAgentSubmissionInput, type DispatchAgentSubmissionInput, type DispatchInput, type EndRunInput, type EventStreamMeta, type EventStreamReadResult, type EventStreamStore, FLUE_SCHEMA_VERSION, LEASE_DURATION_MS, type ListRunsOpts, type ListRunsResponse, MAX_LIST_LIMIT, MAX_READ_LIMIT, type MessageEntry, type PersistedChunkOwner, type PersistedChunkRow, type PersistedChunkStore, PersistedSchemaVersionError, type PersistenceAdapter, type PersistenceStores, type RunPointer, type RunRecord, type RunStatus, type RunStore, SUBMISSION_HARNESS_NAME, SUBMISSION_SESSION_NAME, type SessionData, type SessionEntry, type SessionStore, type SubmissionAttemptRef, type SubmissionClaimRef, type SubmissionDurability, type SubmissionPayloadContext, type TaskSessionRef, assertSupportedFlueSchemaVersion, clampLimit, createDispatchAgentSubmissionInput, createSessionStorageKey, decodeRunCursor, deduplicateSessionDeletion, encodeRunCursor, formatOffset, hydratePersistedDirectSubmission, hydratePersistedSessionEntry, isSubmissionPayload, matchesPersistedDirectSubmission, parseAcceptedAt, parseOffset, prepareDirectSubmission, prepareSessionEntry, samePersistedChunks, sessionEntryChunkOwner, submissionChunkOwner };