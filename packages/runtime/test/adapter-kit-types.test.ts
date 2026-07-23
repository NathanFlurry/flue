import {
	type AgentExecutionStore,
	type AgentSubmission,
	type AgentSubmissionInput,
	type AgentSubmissionStore,
	agentStreamPath,
	assertAgentDispatchAdmissionInput,
	Bash,
	bashFactoryToSessionEnv,
	type CreateRunInput,
	type ConversationStreamStore,
	configureFlueRuntime,
	type createAgentSubmissionSessionHandler,
	createDefaultFlueApp,
	createDirectAgentSubmissionInput,
	createFlueContext,
	createSqlRunStore,
	type AttachmentStore,
	type EventStreamReadResult,
	type EventStreamStore,
	type FlueForwardRouter,
	type FlueForwardRunIndex,
	failRecoveredRun,
	generateWorkflowRunId,
	handleAgentRequest,
	handleRunRouteRequest,
	handleStreamHead,
	handleStreamRead,
	handleWorkflowRequest,
	hasRegisteredProvider,
	InMemoryFs,
	isStreamExcludedEvent,
	processSubmission,
	type RunStore,
	reconcileInterruptedSubmission,
	resolveModel,
	type SqlConversationDialect,
	SqliteEventStreamStore,
	type SubmissionDurability,
	submissionSyntheticRequest,
} from '@flue/runtime/adapter-kit';
import { describe, expect, it } from 'vitest';

describe('adapter-kit type surface', () => {
	it('type-checks target-authoring imports from one public subpath', () => {
		const values = [
			Bash,
			InMemoryFs,
			SqliteEventStreamStore,
			agentStreamPath,
			assertAgentDispatchAdmissionInput,
			bashFactoryToSessionEnv,
			configureFlueRuntime,
			createDefaultFlueApp,
			createDirectAgentSubmissionInput,
			createFlueContext,
			createSqlRunStore,
			failRecoveredRun,
			generateWorkflowRunId,
			handleAgentRequest,
			handleRunRouteRequest,
			handleStreamHead,
			handleStreamRead,
			handleWorkflowRequest,
			hasRegisteredProvider,
			isStreamExcludedEvent,
			processSubmission,
			reconcileInterruptedSubmission,
			resolveModel,
			submissionSyntheticRequest,
		];
		type Surface = {
			executionStore: AgentExecutionStore;
			submission: AgentSubmission;
			submissionStore: AgentSubmissionStore;
			createRun: CreateRunInput;
			directInput: AgentSubmissionInput;
			attachmentStore: AttachmentStore;
			conversationStreamStore: ConversationStreamStore;
			readResult: EventStreamReadResult;
			eventStreamStore: EventStreamStore;
			router: FlueForwardRouter;
			runIndex: FlueForwardRunIndex;
			runStore: RunStore;
			conversationDialect: SqlConversationDialect;
			durability: SubmissionDurability;
			sessionHandlerFactory: typeof createAgentSubmissionSessionHandler;
		};
		const _typeOnly: Surface | undefined = undefined;

		expect(values.length).toBeGreaterThan(20);
		expect(_typeOnly).toBeUndefined();
	});
});
