import { _ as ConversationRecord, a as StoredAttachment, c as createAttachmentRef, f as AttachmentRef, i as PutAttachmentInput, l as sameAttachmentRef, n as GetAttachmentInput, o as attachmentBytesEqual, r as InMemoryAttachmentStore, s as copyAttachmentBytes, t as AttachmentStore, u as verifyAttachmentBytes, v as SubmissionSettledRecord } from "./attachment-store-f4bU64q4.mjs";
import { D as createDispatchAgentSubmissionInput, G as ConversationStreamReadResult, H as ConversationStreamBatch, K as ConversationStreamStore, M as DispatchInput, U as ConversationStreamIdentity, V as ConversationProducerClaim, W as ConversationStreamMeta, Y as StreamListenerRegistry, a as AgentSubmission, c as DURABILITY_DEFAULT_TIMEOUT_MS, d as PersistenceStores, f as SubmissionAttemptRef, g as AgentSubmissionInput, h as SubmissionSettlementObligation, i as AgentExecutionStore, l as LEASE_DURATION_MS, m as SubmissionDurability, n as AgentDispatchAdmission, o as AgentSubmissionStore, p as SubmissionClaimRef, q as InMemoryConversationStreamStore, r as AgentDispatchReceipt, s as DURABILITY_DEFAULT_MAX_ATTEMPTS, t as AgentAttemptMarker, u as PersistenceAdapter } from "./agent-execution-store-eENqoxpL.mjs";
import { a as ListRunsResponse, c as RunRecord, f as decodeRunCursor, i as ListRunsOpts, l as RunStatus, n as DEFAULT_LIST_LIMIT, o as MAX_LIST_LIMIT, p as encodeRunCursor, r as EndRunInput, s as RunPointer, t as CreateRunInput, u as RunStore } from "./run-store-DM9Ik0nz.mjs";
import { a as MAX_READ_LIMIT, c as formatOffset, i as EventStreamStore, l as parseOffset, n as EventStreamMeta, r as EventStreamReadResult, t as DEFAULT_READ_LIMIT } from "./event-stream-store-BPAMdqnQ.mjs";
import { a as AttachmentIntegrityError, f as PersistedSchemaVersionError, i as AttachmentConflictError, s as ConversationStreamStoreError } from "./errors-DMGWYuc2.mjs";
import { n as SqlConversationDialectTx, r as defineSqlConversationStreamStore, t as SqlConversationDialect } from "./sql-conversation-stream-store-BaJRUiBv.mjs";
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
  kind: 'submission';
  id: string;
  part: '';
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
declare function submissionChunkOwner(submissionId: string): PersistedChunkOwner;
/**
 * Extract and chunk a submission's attachments (present only on a `kind:
 * 'user'` message) for oversized-row-safe storage. Applies to both direct
 * and dispatch submissions — attachments are a property of the message, not
 * the transport.
 */
declare function prepareSubmissionAttachments(input: AgentSubmissionInput): ExtractedImages<AgentSubmissionInput>;
declare function hydratePersistedSubmissionAttachments(input: AgentSubmissionInput, rows: readonly PersistedChunkRow[]): AgentSubmissionInput;
declare function matchesPersistedSubmissionAttachments(input: AgentSubmissionInput, persistedInput: AgentSubmissionInput, rows: readonly PersistedChunkRow[]): boolean;
declare function samePersistedChunks(left: readonly PersistedChunkRow[], right: readonly PersistedImageChunk[]): boolean;
//#endregion
//#region src/adapter-helpers.d.ts
/**
 * Agent-mode submissions (HTTP and dispatch) always target the
 * default harness. Named harnesses exist for multi-harness workflows
 * (for example, named internal scopes), but external submissions do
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
 * submission metadata. Both dispatch and direct payloads carry the same
 * `message: DeliveredMessage` field — validated identically here regardless
 * of transport `kind`.
 */
declare function isSubmissionPayload(input: unknown, ctx: SubmissionPayloadContext): input is AgentSubmission['input'];
/** The queued row that {@link admitSubmissionWithBackend} writes on first admission. */
interface SubmissionInsertRow {
  readonly submissionId: string;
  readonly sessionKey: string;
  readonly kind: 'dispatch' | 'direct';
  readonly payload: string;
  readonly acceptedAt: number;
}
/**
 * The minimal shape {@link admitSubmissionWithBackend} needs from a persisted
 * submission row: the transport `kind` and serialized `payload` it compares
 * against the incoming admission.
 */
interface SubmissionAdmissionRow {
  readonly kind?: unknown;
  readonly payload?: unknown;
}
/**
 * Storage callbacks for {@link admitSubmissionWithBackend}.
 *
 * Every callback runs inside the transaction the caller has already opened.
 * Callbacks may return plain values (synchronous backends) or native
 * `Promise`s — non-native thenables are not supported.
 */
interface SubmissionAdmissionBackend<Row extends SubmissionAdmissionRow> {
  /** Look up a retained dispatch receipt. Only consulted for `kind: 'dispatch'`. */
  getDispatchReceipt(submissionId: string): AgentDispatchReceipt | null | Promise<AgentDispatchReceipt | null>;
  /** Insert the queued submission row, ignoring a duplicate `submissionId`. */
  insertIfAbsent(row: SubmissionInsertRow): void | Promise<void>;
  /** Read back the submission row for `submissionId`, if present. */
  getExisting(submissionId: string): Row | undefined | Promise<Row | undefined>;
  /** Read the persisted attachment chunks for the submission. */
  readChunks(owner: PersistedChunkOwner): readonly PersistedChunkRow[] | Promise<readonly PersistedChunkRow[]>;
  /** Replace the persisted attachment chunks for the submission. */
  replaceChunks(owner: PersistedChunkOwner, chunks: readonly PersistedChunkRow[]): void | Promise<void>;
  /** Parse a persisted row (plus its attachment chunks) into an {@link AgentSubmission}. */
  parseSubmission(row: Row, chunks: readonly PersistedChunkRow[]): AgentSubmission;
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
declare function admitSubmissionWithBackend<Row extends SubmissionAdmissionRow>(input: AgentSubmissionInput, backend: SubmissionAdmissionBackend<Row>): AgentDispatchAdmission | Promise<AgentDispatchAdmission>;
/**
 * Parse an ISO timestamp string into epoch milliseconds.
 * Throws with a `[flue]` error if the value is not a finite number.
 */
declare function parseAcceptedAt(value: string, label: string): number;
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
 * Bump this when a persisted format changes incompatibly. Pre-1.0 stores with
 * another version are rejected and must be cleared.
 */
declare const FLUE_SCHEMA_VERSION = 5;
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
export { type AgentAttemptMarker, type AgentDispatchAdmission, type AgentDispatchReceipt, type AgentExecutionStore, type AgentSubmission, type AgentSubmissionInput, type AgentSubmissionStore, AttachmentConflictError, AttachmentIntegrityError, type AttachmentRef, type AttachmentStore, type ConversationProducerClaim, type ConversationRecord, type ConversationStreamBatch, type ConversationStreamIdentity, type ConversationStreamMeta, type ConversationStreamReadResult, type ConversationStreamStore, ConversationStreamStoreError, type CreateRunInput, DEFAULT_LIST_LIMIT, DEFAULT_READ_LIMIT, DURABILITY_DEFAULT_MAX_ATTEMPTS, DURABILITY_DEFAULT_TIMEOUT_MS, type DispatchInput, type EndRunInput, type EventStreamMeta, type EventStreamReadResult, type EventStreamStore, FLUE_SCHEMA_VERSION, type GetAttachmentInput, InMemoryAttachmentStore, InMemoryConversationStreamStore, LEASE_DURATION_MS, type ListRunsOpts, type ListRunsResponse, MAX_LIST_LIMIT, MAX_READ_LIMIT, type PersistedChunkOwner, type PersistedChunkRow, type PersistedChunkStore, PersistedSchemaVersionError, type PersistenceAdapter, type PersistenceStores, type PutAttachmentInput, type RunPointer, type RunRecord, type RunStatus, type RunStore, SUBMISSION_HARNESS_NAME, SUBMISSION_SESSION_NAME, type SqlConversationDialect, type SqlConversationDialectTx, type StoredAttachment, StreamListenerRegistry, type SubmissionAdmissionBackend, type SubmissionAdmissionRow, type SubmissionAttemptRef, type SubmissionClaimRef, type SubmissionDurability, type SubmissionInsertRow, type SubmissionPayloadContext, type SubmissionSettledRecord, type SubmissionSettlementObligation, admitSubmissionWithBackend, assertSupportedFlueSchemaVersion, attachmentBytesEqual, clampLimit, copyAttachmentBytes, createAttachmentRef, createDispatchAgentSubmissionInput, createSessionStorageKey, decodeRunCursor, defineSqlConversationStreamStore, encodeRunCursor, formatOffset, hydratePersistedSubmissionAttachments, isSubmissionPayload, matchesPersistedSubmissionAttachments, parseAcceptedAt, parseOffset, prepareSubmissionAttachments, sameAttachmentRef, samePersistedChunks, submissionChunkOwner, verifyAttachmentBytes };