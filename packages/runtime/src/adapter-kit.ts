/**
 * Public target-authoring primitives for platform adapters.
 *
 * This subpath is for deployment targets that wire Flue's runtime coordinator
 * pieces without importing target-private internals.
 */

export { Bash, InMemoryFs } from 'just-bash';
export { fauxAssistantMessage } from '@earendil-works/pi-ai';
export { registerFauxProvider } from '@earendil-works/pi-ai/compat';

export type {
	AgentAttemptMarker,
	AgentDispatchAdmission,
	AgentDispatchReceipt,
	AgentExecutionStore,
	AgentSubmission,
	AgentSubmissionStore,
	PersistenceAdapter,
	PersistenceStores,
	SubmissionAttemptRef,
	SubmissionClaimRef,
	SubmissionDurability,
	SubmissionSettlementObligation,
} from './agent-execution-store.ts';
export type { FlueContextConfig, FlueContextInternal } from './client.ts';
export { createFlueContext } from './client.ts';
export type { FlueTraceCarrier } from './execution-interceptor.ts';
export {
	AttachmentConflictError,
	AttachmentIntegrityError,
	SubmissionAbortedError,
} from './errors.ts';
export type { ConversationAppendOptions, ConversationRecordScope } from './conversation-writer.ts';
export { ConversationRecordWriter } from './conversation-writer.ts';
export { resolveModel } from './internal.ts';
export type {
	AgentSubmissionInput,
	AgentSubmissionInspection,
	AgentSubmissionInterruption,
	AgentSubmissionSession,
	AttachedAgentSubmissionAdmission,
	InterruptedToolCallRef,
	ProcessAgentSubmissionOptions,
	ProcessSubmissionOptions,
} from './runtime/agent-submissions.ts';
export {
	agentSubmissionDispatchId,
	createAgentSubmissionSessionHandler,
	createDirectAgentSubmissionInput,
	createDispatchAgentSubmissionInput,
	materializeAgentSubmissionSession,
	processSubmission,
	reconcileInterruptedSubmission,
	submissionSyntheticRequest,
} from './runtime/agent-submissions.ts';
export type {
	AttachmentStore,
	GetAttachmentInput,
	PutAttachmentInput,
	StoredAttachment,
} from './runtime/attachment-store.ts';
export {
	attachmentBytesEqual,
	copyAttachmentBytes,
	createAttachmentRef,
	InMemoryAttachmentStore,
	sameAttachmentRef,
	verifyAttachmentBytes,
} from './runtime/attachment-store.ts';
export type {
	ConversationProducerClaim,
	ConversationStreamBatch,
	ConversationStreamIdentity,
	ConversationStreamMeta,
	ConversationStreamReadResult,
	ConversationStreamStore,
} from './runtime/conversation-stream-store.ts';
export { InMemoryConversationStreamStore } from './runtime/conversation-stream-store.ts';
export type { DispatchInput, DispatchQueue } from './runtime/dispatch-queue.ts';
export type {
	EventStreamMeta,
	EventStreamReadResult,
	EventStreamStore,
} from './runtime/event-stream-store.ts';
export {
	agentStreamPath,
	DEFAULT_READ_LIMIT,
	formatOffset,
	MAX_READ_LIMIT,
	parseOffset,
	SqliteEventStreamStore,
} from './runtime/event-stream-store.ts';
export type {
	CustomRuntime,
	FlueForwardRouter,
	FlueForwardRunIndex,
	FlueForwardTarget,
	FlueRuntime,
	FlueRuntimeTarget,
	HandleRunRouteOptions,
} from './runtime/flue-app.ts';
export {
	configureFlueRuntime,
	createDefaultFlueApp,
	handleRunRouteRequest,
} from './runtime/flue-app.ts';
export type {
	CreateAgentContextFn,
	CreateAgentContextOptions,
	CreateDetachedWorkflowContextFn,
	CreateDetachedWorkflowContextOptions,
	CreateWorkflowContextFn,
	CreateWorkflowContextOptions,
	FailRecoveredRunOptions,
	HandleAgentOptions,
	HandleWorkflowOptions,
	InvokeWorkflowAttachedOptions,
	StartWorkflowAdmissionFn,
	WorkflowAttachedInvocationResult,
	WorkflowSchedulingPhases,
} from './runtime/handle-agent.ts';
export {
	admitDetachedWorkflow,
	assertAgentDispatchAdmissionInput,
	failRecoveredRun,
	handleAgentRequest,
	handleWorkflowRequest,
	invokeWorkflowAttached,
} from './runtime/handle-agent.ts';
export {
	handleAgentAttachmentRead,
	handleAgentConversationHead,
	handleAgentConversationRead,
} from './runtime/handle-conversation-routes.ts';
export { handleStreamHead, handleStreamRead } from './runtime/handle-stream-routes.ts';
export { generateWorkflowRunId } from './runtime/ids.ts';
export { hasRegisteredProvider } from './runtime/providers.ts';
export type {
	CreateRunInput,
	EndRunInput,
	ListRunsOpts,
	ListRunsResponse,
	RunPointer,
	RunRecord,
	RunStatus,
	RunStore,
	WorkflowRunPointer,
} from './runtime/run-store.ts';
export {
	DEFAULT_LIST_LIMIT,
	decodeRunCursor,
	encodeRunCursor,
	isStreamExcludedEvent,
	MAX_LIST_LIMIT,
} from './runtime/run-store.ts';
export type {
	SqlConversationDialect,
	SqlConversationDialectTx,
} from './runtime/sql-conversation-stream-store.ts';
export { defineSqlConversationStreamStore } from './runtime/sql-conversation-stream-store.ts';
export { bashFactoryToSessionEnv } from './sandbox.ts';
export { createSessionStorageKey } from './session-identity.ts';
export { createSqlRunStore } from './sql-run-store.ts';
export type { AgentDefinition, DeliveredMessage } from './types.ts';
