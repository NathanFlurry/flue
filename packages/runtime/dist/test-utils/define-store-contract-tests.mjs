import { defineEventStreamStoreContractTests } from "./define-event-stream-store-contract-tests.mjs";
import { afterEach, describe, expect, it } from "vitest";
//#region src/test-utils/define-run-store-contract-tests.ts
function defineRunStoreContractTests(label, backend) {
	describe(label, () => {
		let cleanup;
		async function create() {
			cleanup = backend.cleanup;
			return backend.create();
		}
		afterEach(async () => {
			await cleanup?.();
			cleanup = void 0;
		});
		it("persists an active run record when createRun() is called", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
			expect(await store.getRun("run_01DAILYREPORT")).toMatchObject({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				status: "active",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
		});
		it("preserves the existing record when createRun() replays a run id", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
			await store.endRun({
				runId: "run_01DAILYREPORT",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false,
				result: { delivered: true }
			});
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T11:00:00.000Z",
				payload: { report: "replayed" }
			});
			expect(await store.getRun("run_01DAILYREPORT")).toMatchObject({
				status: "completed",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" },
				endedAt: "2026-06-01T10:05:00.000Z",
				result: { delivered: true }
			});
			expect(await store.lookupRun("run_01DAILYREPORT")).toMatchObject({
				status: "completed",
				startedAt: "2026-06-01T10:00:00.000Z"
			});
		});
		it("finalizes a completed run record when endRun() reports success", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
			await store.endRun({
				runId: "run_01DAILYREPORT",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false,
				result: { delivered: true }
			});
			expect(await store.getRun("run_01DAILYREPORT")).toMatchObject({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				status: "completed",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" },
				endedAt: "2026-06-01T10:05:00.000Z",
				isError: false,
				durationMs: 3e5,
				result: { delivered: true }
			});
		});
		it("finalizes an errored run record when endRun() reports failure", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
			await store.endRun({
				runId: "run_01DAILYREPORT",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: true,
				error: { message: "delivery failed" }
			});
			expect(await store.getRun("run_01DAILYREPORT")).toMatchObject({
				status: "errored",
				isError: true,
				error: { message: "delivery failed" }
			});
		});
		it("treats endRun() as a no-op when no record exists for the run id", async () => {
			const store = await create();
			await store.endRun({
				runId: "run_01MISSING",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false
			});
			expect(await store.getRun("run_01MISSING")).toBeNull();
			expect((await store.listRuns()).runs).toEqual([]);
		});
		it("returns the pointer projection without payload or result when lookupRun() resolves a run", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: { report: "weekly" }
			});
			await store.endRun({
				runId: "run_01DAILYREPORT",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false,
				result: { delivered: true }
			});
			expect(await store.lookupRun("run_01DAILYREPORT")).toEqual({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				status: "completed",
				startedAt: "2026-06-01T10:00:00.000Z",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false
			});
		});
		it("returns null when lookupRun() receives an unknown run id", async () => {
			expect(await (await create()).lookupRun("run_01MISSING")).toBeNull();
		});
		it("lists run pointers newest first when listRuns() is called", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: {}
			});
			await store.createRun({
				runId: "run_02DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:02:00.000Z",
				payload: {}
			});
			await store.createRun({
				runId: "run_03DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:01:00.000Z",
				payload: {}
			});
			expect((await store.listRuns()).runs.map((pointer) => pointer.runId)).toEqual([
				"run_02DAILYREPORT",
				"run_03DAILYREPORT",
				"run_01DAILYREPORT"
			]);
		});
		it("filters run pointers when status or workflow name is requested", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: {}
			});
			await store.endRun({
				runId: "run_01DAILYREPORT",
				endedAt: "2026-06-01T10:05:00.000Z",
				durationMs: 3e5,
				isError: false
			});
			await store.createRun({
				runId: "run_02DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:01:00.000Z",
				payload: {}
			});
			await store.endRun({
				runId: "run_02DAILYREPORT",
				endedAt: "2026-06-01T10:06:00.000Z",
				durationMs: 3e5,
				isError: true
			});
			await store.createRun({
				runId: "run_01INVOICE",
				workflowName: "invoice",
				startedAt: "2026-06-01T10:02:00.000Z",
				payload: {}
			});
			expect((await store.listRuns({ status: "errored" })).runs.map((pointer) => pointer.runId)).toEqual(["run_02DAILYREPORT"]);
			expect((await store.listRuns({ workflowName: "daily-report" })).runs.map((pointer) => pointer.runId)).toEqual(["run_02DAILYREPORT", "run_01DAILYREPORT"]);
		});
		it("continues run listing when a cursor is supplied", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: {}
			});
			await store.createRun({
				runId: "run_02DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:01:00.000Z",
				payload: {}
			});
			await store.createRun({
				runId: "run_03DAILYREPORT",
				workflowName: "daily-report",
				startedAt: "2026-06-01T10:02:00.000Z",
				payload: {}
			});
			const firstPage = await store.listRuns({ limit: 2 });
			expect(firstPage.runs.map((pointer) => pointer.runId)).toEqual(["run_03DAILYREPORT", "run_02DAILYREPORT"]);
			expect(firstPage.nextCursor).toEqual(expect.any(String));
			const secondPage = await store.listRuns({
				limit: 2,
				cursor: firstPage.nextCursor
			});
			expect(secondPage.runs.map((pointer) => pointer.runId)).toEqual(["run_01DAILYREPORT"]);
			expect(secondPage.nextCursor).toBeUndefined();
		});
		it("continues run listing when the page boundary lands on a non-Latin1 workflow name", async () => {
			const store = await create();
			await store.createRun({
				runId: "run_01NIPPO",
				workflowName: "日報",
				startedAt: "2026-06-01T10:00:00.000Z",
				payload: {}
			});
			await store.createRun({
				runId: "run_02NIPPO",
				workflowName: "日報",
				startedAt: "2026-06-01T10:01:00.000Z",
				payload: {}
			});
			const firstPage = await store.listRuns({ limit: 1 });
			expect(firstPage.runs.map((pointer) => pointer.runId)).toEqual(["run_02NIPPO"]);
			expect(firstPage.nextCursor).toEqual(expect.any(String));
			expect((await store.listRuns({
				limit: 1,
				cursor: firstPage.nextCursor
			})).runs).toMatchObject([{
				runId: "run_01NIPPO",
				workflowName: "日報"
			}]);
		});
	});
}
//#endregion
//#region src/test-utils/define-store-contract-tests.ts
/**
* Shared contract tests for AgentExecutionStore implementations.
*
* Adapter packages call {@link defineStoreContractTests} with a factory
* function that creates their backend. The tests exercise every method
* on `SessionStore` and `AgentSubmissionStore` with identical behavioral
* assertions regardless of the underlying storage engine.
*
* @example
* ```ts
* import { defineStoreContractTests } from '@flue/runtime/test-utils';
*
* defineStoreContractTests('My Backend', {
*   async create() { return myStore; },
*   async cleanup() { await myStore.close(); },
* });
* ```
*/
function dispatchInput(overrides = {}) {
	return {
		dispatchId: "dispatch-1",
		agent: "assistant",
		id: "agent-1",
		input: { text: "Hello" },
		acceptedAt: "2026-06-03T00:00:00.000Z",
		...overrides
	};
}
function directInput(overrides = {}) {
	return {
		kind: "direct",
		submissionId: "direct-1",
		agent: "assistant",
		id: "agent-1",
		payload: { message: "Hello" },
		acceptedAt: "2026-06-03T00:00:00.000Z",
		...overrides
	};
}
function attempt(submissionId, attemptId) {
	return {
		submissionId,
		attemptId
	};
}
function claim(submissionId, attemptId, ownerId = "test-owner") {
	return {
		submissionId,
		attemptId,
		ownerId,
		leaseExpiresAt: Date.now() + 3e4
	};
}
function sessionData() {
	return {
		version: 6,
		affinityKey: "affinity-1",
		entries: [{
			type: "message",
			id: "entry-1",
			parentId: null,
			timestamp: "2026-06-03T00:00:00.000Z",
			message: {
				role: "user",
				content: "Hello",
				timestamp: 0
			}
		}, {
			type: "message",
			id: "entry-2",
			parentId: "entry-1",
			timestamp: "2026-06-03T00:00:01.000Z",
			message: {
				role: "assistant",
				content: [{
					type: "text",
					text: "Hi"
				}],
				api: "openai-chat-completions",
				provider: "test",
				model: "test-model",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						total: 0
					}
				},
				stopReason: "stop",
				timestamp: 1
			}
		}],
		leafId: "entry-2",
		taskSessions: [],
		metadata: { label: "example" },
		createdAt: "2026-06-03T00:00:00.000Z",
		updatedAt: "2026-06-03T00:00:01.000Z"
	};
}
/**
* Register the standard AgentExecutionStore contract tests under the given
* describe label. Each test gets a fresh store from `backend.create()`.
*/
function defineStoreContractTests(label, backend) {
	describe(label, () => {
		let _cleanup;
		async function create() {
			_cleanup = backend.cleanup;
			return backend.create();
		}
		afterEach(async () => {
			await _cleanup?.();
			_cleanup = void 0;
		});
		describe("sessions", () => {
			it("loads null for missing sessions", async () => {
				expect(await (await create()).sessions.load("missing")).toBeNull();
			});
			it("loads the saved session data when a session was saved", async () => {
				const store = await create();
				await store.sessions.save("s1", sessionData());
				expect(await store.sessions.load("s1")).toEqual(sessionData());
			});
			it("round-trips session images larger than a single database value", async () => {
				const store = await create();
				const imageData = "a".repeat(2097153);
				const data = {
					...sessionData(),
					entries: [{
						type: "message",
						id: "image-entry",
						parentId: null,
						timestamp: "2026-06-03T00:00:00.000Z",
						message: {
							role: "user",
							content: [{
								type: "image",
								data: imageData,
								mimeType: "image/png"
							}],
							timestamp: 0
						}
					}],
					leafId: "image-entry"
				};
				await store.sessions.save("image-session", data);
				expect(await store.sessions.load("image-session")).toEqual(data);
			});
			it("replaces existing session entries when session data is overwritten", async () => {
				const store = await create();
				const data = sessionData();
				await store.sessions.save("s1", data);
				const updated = {
					...data,
					entries: data.entries.slice(0, 1),
					leafId: "entry-1",
					updatedAt: "2026-06-04T00:00:00.000Z"
				};
				await store.sessions.save("s1", updated);
				expect(await store.sessions.load("s1")).toEqual(updated);
			});
			it("deletes existing sessions", async () => {
				const store = await create();
				await store.sessions.save("s1", sessionData());
				await store.sessions.delete("s1");
				expect(await store.sessions.load("s1")).toBeNull();
			});
			it("silently handles deleting nonexistent sessions", async () => {
				await expect((await create()).sessions.delete("missing")).resolves.toBeUndefined();
			});
		});
		describe("dispatch admission", () => {
			it("admits one queued dispatch row when the same submission is replayed", async () => {
				const store = await create();
				const first = await store.submissions.admitDispatch(dispatchInput());
				expect(await store.submissions.admitDispatch(dispatchInput())).toEqual(first);
				expect(first).toMatchObject({
					kind: "submission",
					submission: {
						submissionId: "dispatch-1",
						sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
						status: "queued"
					}
				});
			});
			it("returns conflict when one dispatch id is reused with another payload", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				expect(await store.submissions.admitDispatch(dispatchInput({ input: { text: "Different" } }))).toEqual({ kind: "conflict" });
			});
		});
		describe("direct admission", () => {
			it("round-trips direct submission images", async () => {
				const store = await create();
				const input = directInput({ payload: {
					message: "Hello",
					images: [{
						type: "image",
						data: "image-data",
						mimeType: "image/png"
					}]
				} });
				expect((await store.submissions.admitDirect(input)).input).toEqual(input);
				expect((await store.submissions.getSubmission(input.submissionId))?.input).toEqual(input);
			});
			it("rejects replay when a direct submission image has different bytes", async () => {
				const store = await create();
				await store.submissions.admitDirect(directInput({ payload: {
					message: "Hello",
					images: [{
						type: "image",
						data: "first-image",
						mimeType: "image/png"
					}]
				} }));
				await expect(store.submissions.admitDirect(directInput({ payload: {
					message: "Hello",
					images: [{
						type: "image",
						data: "second-image",
						mimeType: "image/png"
					}]
				} }))).rejects.toThrow("unexpected result");
			});
		});
		describe("submission ordering", () => {
			it("orders direct and dispatched submissions together within one session", async () => {
				const store = await create();
				const direct = await store.submissions.admitDirect(directInput());
				await store.submissions.admitDispatch(dispatchInput());
				const other = await store.submissions.admitDirect(directInput({
					submissionId: "direct-2",
					id: "agent-2"
				}));
				expect(await store.submissions.listRunnableSubmissions()).toEqual([direct, other]);
				expect(await store.submissions.claimSubmission(claim("dispatch-1", "attempt-blocked"))).toBeNull();
			});
			it("lists queued dispatches in admission order and selects one runnable head per session", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.admitDispatch(dispatchInput({ dispatchId: "dispatch-2" }));
				await store.submissions.admitDispatch(dispatchInput({
					dispatchId: "dispatch-3",
					id: "agent-2"
				}));
				expect(await store.submissions.listRunnableSubmissions()).toEqual([expect.objectContaining({ submissionId: "dispatch-1" }), expect.objectContaining({ submissionId: "dispatch-3" })]);
			});
		});
		describe("claim semantics", () => {
			it("claims only runnable session heads while allowing separate sessions to claim independently", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.admitDispatch(dispatchInput({ dispatchId: "dispatch-2" }));
				await store.submissions.admitDispatch(dispatchInput({
					dispatchId: "dispatch-3",
					id: "agent-2"
				}));
				const first = await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				const blocked = await store.submissions.claimSubmission(claim("dispatch-2", "attempt-2"));
				const other = await store.submissions.claimSubmission(claim("dispatch-3", "attempt-3"));
				expect(first).toMatchObject({
					submissionId: "dispatch-1",
					status: "running",
					attemptId: "attempt-1",
					startedAt: expect.any(Number)
				});
				expect(blocked).toBeNull();
				expect(other).toMatchObject({
					submissionId: "dispatch-3",
					status: "running",
					attemptId: "attempt-3"
				});
				expect(await store.submissions.listRunningSubmissions()).toEqual([first, other]);
				expect(await store.submissions.listRunnableSubmissions()).toEqual([]);
			});
		});
		describe("lifecycle transitions", () => {
			it("records input application and recovery requests only for the owning attempt", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				expect(await store.submissions.markSubmissionInputApplied(attempt("dispatch-1", "attempt-1"))).toBe(true);
				expect(await store.submissions.markSubmissionInputApplied(attempt("dispatch-1", "stale-attempt"))).toBe(false);
				expect(await store.submissions.requestSubmissionRecovery(attempt("dispatch-1", "attempt-1"))).toBe(true);
				expect(await store.submissions.requestSubmissionRecovery(attempt("dispatch-1", "stale-attempt"))).toBe(false);
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({
					status: "running",
					attemptId: "attempt-1",
					inputAppliedAt: expect.any(Number),
					recoveryRequestedAt: expect.any(Number)
				});
			});
			it("requeues interrupted attempts only before canonical input application", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput({ dispatchId: "requeue-safe" }));
				await store.submissions.admitDispatch(dispatchInput({
					dispatchId: "requeue-unsafe",
					id: "agent-2"
				}));
				await store.submissions.claimSubmission(claim("requeue-safe", "attempt-safe"));
				await store.submissions.claimSubmission(claim("requeue-unsafe", "attempt-unsafe"));
				await store.submissions.markSubmissionInputApplied(attempt("requeue-unsafe", "attempt-unsafe"));
				expect(await store.submissions.requeueSubmissionBeforeInputApplied(attempt("requeue-safe", "attempt-safe"))).toBe(true);
				expect(await store.submissions.requeueSubmissionBeforeInputApplied(attempt("requeue-unsafe", "attempt-unsafe"))).toBe(false);
				expect(await store.submissions.getSubmission("requeue-safe")).toMatchObject({ status: "queued" });
				expect(await store.submissions.getSubmission("requeue-unsafe")).toMatchObject({ status: "running" });
			});
			it("reports unsettled visibility until a claimed dispatch completes", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				expect(await store.submissions.hasUnsettledSubmissions()).toBe(true);
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				expect(await store.submissions.listRunningSubmissions()).toHaveLength(1);
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				expect(await store.submissions.hasUnsettledSubmissions()).toBe(false);
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({ status: "settled" });
			});
			it("ignores stale-attempt settlement and keeps the first owning terminal state", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.completeSubmission(attempt("dispatch-1", "stale-attempt"));
				await store.submissions.failSubmission(attempt("dispatch-1", "attempt-1"), /* @__PURE__ */ new Error("first failure"));
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				await store.submissions.failSubmission(attempt("dispatch-1", "attempt-1"), /* @__PURE__ */ new Error("later failure"));
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({
					status: "settled",
					error: "first failure"
				});
			});
		});
		describe("durability", () => {
			it("initializes attempt_count to 0 and timeout_at to 0 at admission", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({
					attemptCount: 0,
					maxRetry: 10,
					timeoutAt: 0
				});
			});
			it("sets attempt_count to 1 and applies system defaults at claim time", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				const before = Date.now();
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				const claimed = await store.submissions.getSubmission("dispatch-1");
				if (!claimed) throw new Error("Expected claimed submission to exist.");
				expect(claimed.attemptCount).toBe(1);
				expect(claimed.maxRetry).toBe(10);
				expect(claimed.timeoutAt).toBeGreaterThanOrEqual(before + 60 * 6e4);
			});
			it("applies custom durability when input is marked applied", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				const customTimeout = Date.now() + 360 * 6e4;
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.markSubmissionInputApplied(attempt("dispatch-1", "attempt-1"), {
					maxRetry: 5,
					timeoutAt: customTimeout
				});
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({
					attemptCount: 1,
					maxRetry: 5,
					timeoutAt: customTimeout
				});
			});
			it("increments attempt_count on recovery via replaceTurnJournalAttempt", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({ attemptCount: 1 });
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				});
				expect(await store.submissions.replaceTurnJournalAttempt(attempt("dispatch-1", "attempt-1"), "attempt-2")).toMatchObject({
					attemptCount: 2,
					attemptId: "attempt-2"
				});
			});
			it("increments attempt_count and preserves timeout_at when reclaiming after requeue", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				const first = await store.submissions.getSubmission("dispatch-1");
				if (!first) throw new Error("Expected claimed submission to exist.");
				expect(first.attemptCount).toBe(1);
				await store.submissions.requeueSubmissionBeforeInputApplied(attempt("dispatch-1", "attempt-1"));
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-2"));
				expect(await store.submissions.getSubmission("dispatch-1")).toMatchObject({
					attemptCount: 2,
					timeoutAt: first.timeoutAt
				});
			});
		});
		describe("stream chunks", () => {
			it("saves, reads, and deletes ordered stream segments", async () => {
				const store = await create();
				await store.submissions.appendStreamChunkSegment("stream-1", 0, "[\"a\"]");
				await store.submissions.appendStreamChunkSegment("stream-1", 1, "[\"b\"]");
				expect(await store.submissions.getStreamChunkSegments("stream-1")).toEqual([{
					segmentIndex: 0,
					body: "[\"a\"]"
				}, {
					segmentIndex: 1,
					body: "[\"b\"]"
				}]);
				await store.submissions.deleteStreamChunkSegments("stream-1");
				expect(await store.submissions.getStreamChunkSegments("stream-1")).toEqual([]);
			});
			it("rejects duplicate stream segment indexes", async () => {
				const store = await create();
				expect(await store.submissions.appendStreamChunkSegment("stream-1", 0, "[\"a\"]")).toBe(true);
				expect(await store.submissions.appendStreamChunkSegment("stream-1", 0, "[\"b\"]")).toBe(false);
				expect(await store.submissions.getStreamChunkSegments("stream-1")).toEqual([{
					segmentIndex: 0,
					body: "[\"a\"]"
				}]);
			});
		});
		describe("turn journal lifecycle", () => {
			it("creates, advances, and commits a turn journal through all phases", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				expect(await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				})).toBe(true);
				expect(await store.submissions.updateTurnJournalPhase(attempt("dispatch-1", "attempt-1"), "provider_started", { streamKey: "dispatch-1:turn-1:attempt-1" })).toBe(true);
				expect(await store.submissions.updateTurnJournalPhase(attempt("dispatch-1", "attempt-1"), "tool_request_recorded", { toolRequest: { toolCalls: ["lookup"] } })).toBe(true);
				expect(await store.submissions.getTurnJournal("dispatch-1")).toMatchObject({
					phase: "tool_request_recorded",
					committed: false,
					streamKey: "dispatch-1:turn-1:attempt-1",
					toolRequest: { toolCalls: ["lookup"] }
				});
				expect(await store.submissions.commitTurnJournal(attempt("dispatch-1", "attempt-1"), "leaf-1")).toBe(true);
				expect(await store.submissions.getTurnJournal("dispatch-1")).toMatchObject({
					phase: "committed",
					committed: true,
					committedLeafId: "leaf-1"
				});
			});
			it("marks a stream as consumed once", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				});
				await store.submissions.updateTurnJournalPhase(attempt("dispatch-1", "attempt-1"), "provider_started", { streamKey: "dispatch-1:turn-1:attempt-1" });
				expect(await store.submissions.markStreamConsumed(attempt("dispatch-1", "attempt-1"), "dispatch-1:turn-1:attempt-1")).toBe(true);
				expect(await store.submissions.markStreamConsumed(attempt("dispatch-1", "attempt-1"), "dispatch-1:turn-1:attempt-1")).toBe(false);
				expect(await store.submissions.getTurnJournal("dispatch-1")).toMatchObject({ streamConsumedAt: expect.any(Number) });
			});
			it("returns false when a committed turn journal is committed again", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				});
				await store.submissions.commitTurnJournal(attempt("dispatch-1", "attempt-1"), "leaf-1");
				expect(await store.submissions.commitTurnJournal(attempt("dispatch-1", "attempt-1"), "leaf-1")).toBe(false);
			});
			it("resets journal on new turn after commit", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				});
				await store.submissions.commitTurnJournal(attempt("dispatch-1", "attempt-1"), "leaf-1");
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-2",
					turnId: "turn-2",
					phase: "before_provider"
				});
				expect(await store.submissions.getTurnJournal("dispatch-1")).toMatchObject({
					phase: "before_provider",
					committed: false,
					operationId: "op-2",
					turnId: "turn-2"
				});
			});
			it("replaces the journal attempt and returns the updated submission", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.beginTurnJournal({
					submissionId: "dispatch-1",
					sessionKey: "agent-session:[\"agent-1\",\"default\",\"default\"]",
					kind: "dispatch",
					attemptId: "attempt-1",
					operationId: "op-1",
					turnId: "turn-1",
					phase: "before_provider"
				});
				expect(await store.submissions.replaceTurnJournalAttempt(attempt("dispatch-1", "attempt-1"), "attempt-2")).toMatchObject({
					submissionId: "dispatch-1",
					status: "running",
					attemptId: "attempt-2"
				});
				expect(await store.submissions.getTurnJournal("dispatch-1")).toMatchObject({ attemptId: "attempt-2" });
			});
		});
		describe("session deletion", () => {
			it("rejects deletion while submissions are queued or running", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await expect(store.submissions.deleteSession("agent-session:[\"agent-1\",\"default\",\"default\"]", async () => {})).rejects.toThrow("Session cannot be deleted while durable agent submissions are queued or running.");
			});
			it("blocks new submissions until session deletion completes", async () => {
				const store = await create();
				const sessionKey = "agent-session:[\"agent-1\",\"default\",\"default\"]";
				let releaseDeletion = () => {};
				const deletionReleased = new Promise((resolve) => {
					releaseDeletion = resolve;
				});
				const deletion = store.submissions.deleteSession(sessionKey, () => deletionReleased);
				await expect(store.submissions.admitDispatch(dispatchInput())).rejects.toThrow("Durable agent submission admission is unavailable while this session is being deleted.");
				releaseDeletion();
				await deletion;
				expect(await store.submissions.admitDispatch(dispatchInput())).toMatchObject({
					kind: "submission",
					submission: { status: "queued" }
				});
			});
			it("shares session deletion work while deletion is in progress", async () => {
				const store = await create();
				const sessionKey = "agent-session:[\"agent-1\",\"default\",\"default\"]";
				let releaseDeletion = () => {};
				const deletionReleased = new Promise((resolve) => {
					releaseDeletion = resolve;
				});
				let signalDeletionStarted = () => {};
				const deletionStarted = new Promise((resolve) => {
					signalDeletionStarted = resolve;
				});
				let deletionCalls = 0;
				const first = store.submissions.deleteSession(sessionKey, async () => {
					deletionCalls += 1;
					signalDeletionStarted();
					await deletionReleased;
				});
				const second = store.submissions.deleteSession(sessionKey, async () => {
					deletionCalls += 1;
				});
				await deletionStarted;
				expect(deletionCalls).toBe(1);
				releaseDeletion();
				await Promise.all([first, second]);
				expect(deletionCalls).toBe(1);
			});
			it("cleans up deletion marker when snapshot deletion fails", async () => {
				const store = await create();
				await expect(store.submissions.deleteSession("agent-session:[\"agent-1\",\"default\",\"default\"]", async () => {
					throw new Error("snapshot deletion failed");
				})).rejects.toThrow("snapshot deletion failed");
				expect(await store.submissions.admitDispatch(dispatchInput())).toMatchObject({
					kind: "submission",
					submission: { status: "queued" }
				});
			});
			it("lists the pending deletion marker until deletion completes", async () => {
				const store = await create();
				const sessionKey = "agent-session:[\"agent-1\",\"default\",\"default\"]";
				let releaseDeletion = () => {};
				const deletionReleased = new Promise((resolve) => {
					releaseDeletion = resolve;
				});
				let signalDeletionStarted = () => {};
				const deletionStarted = new Promise((resolve) => {
					signalDeletionStarted = resolve;
				});
				const deletion = store.submissions.deleteSession(sessionKey, () => {
					signalDeletionStarted();
					return deletionReleased;
				});
				await deletionStarted;
				expect(await store.submissions.listPendingSessionDeletions()).toEqual([sessionKey]);
				releaseDeletion();
				await deletion;
				expect(await store.submissions.listPendingSessionDeletions()).toEqual([]);
			});
			it("clears terminal rows when a settled session is deleted", async () => {
				const store = await create();
				const sessionKey = "agent-session:[\"agent-1\",\"default\",\"default\"]";
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				await store.submissions.deleteSession(sessionKey, async () => {});
				expect(await store.submissions.getSubmission("dispatch-1")).toBeNull();
			});
			it("returns retained receipt after deletion removed the settled dispatch row", async () => {
				const store = await create();
				const sessionKey = "agent-session:[\"agent-1\",\"default\",\"default\"]";
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				await store.submissions.deleteSession(sessionKey, async () => {});
				expect(await store.submissions.admitDispatch(dispatchInput())).toEqual({
					kind: "retained_receipt",
					receipt: {
						submissionId: "dispatch-1",
						acceptedAt: Date.parse("2026-06-03T00:00:00.000Z")
					}
				});
			});
		});
		describe("attempt markers", () => {
			it("lists inserted markers with creation timestamps", async () => {
				const store = await create();
				const before = Date.now();
				await store.submissions.insertAttemptMarker(attempt("dispatch-1", "attempt-1"));
				const markers = await store.submissions.listAttemptMarkers();
				expect(markers).toEqual([{
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					createdAt: expect.any(Number)
				}]);
				const [marker] = markers;
				expect(marker).toBeDefined();
				if (!marker) throw new Error("Expected an attempt marker.");
				expect(marker.createdAt).toBeGreaterThanOrEqual(before);
			});
			it("keeps one marker with the original timestamp when the same attempt is inserted twice", async () => {
				const store = await create();
				await store.submissions.insertAttemptMarker(attempt("dispatch-1", "attempt-1"));
				const first = await store.submissions.listAttemptMarkers();
				await store.submissions.insertAttemptMarker(attempt("dispatch-1", "attempt-1"));
				expect(await store.submissions.listAttemptMarkers()).toEqual(first);
			});
			it("deletes only the marker matching both submission and attempt", async () => {
				const store = await create();
				await store.submissions.insertAttemptMarker(attempt("dispatch-1", "attempt-1"));
				await store.submissions.insertAttemptMarker(attempt("dispatch-1", "attempt-2"));
				await store.submissions.deleteAttemptMarker(attempt("dispatch-1", "attempt-1"));
				expect(await store.submissions.listAttemptMarkers()).toEqual([expect.objectContaining({
					submissionId: "dispatch-1",
					attemptId: "attempt-2"
				})]);
			});
			it("silently handles deleting nonexistent markers", async () => {
				await expect((await create()).submissions.deleteAttemptMarker(attempt("missing", "attempt-1"))).resolves.toBeUndefined();
			});
		});
		describe("renewLeases()", () => {
			it("extends lease timestamp for owned running submissions", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				const expiry = Date.now() + 5e3;
				await store.submissions.claimSubmission({
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					ownerId: "owner-a",
					leaseExpiresAt: expiry
				});
				await store.submissions.renewLeases("owner-a", ["dispatch-1"]);
				const submission = await store.submissions.getSubmission("dispatch-1");
				if (!submission) throw new Error("Expected renewed submission to exist.");
				expect(submission.leaseExpiresAt).toBeGreaterThan(expiry);
			});
			it("ignores submissions owned by a different coordinator", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				const expiry = Date.now() + 5e3;
				await store.submissions.claimSubmission({
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					ownerId: "owner-a",
					leaseExpiresAt: expiry
				});
				await store.submissions.renewLeases("owner-b", ["dispatch-1"]);
				const submission = await store.submissions.getSubmission("dispatch-1");
				if (!submission) throw new Error("Expected submission to exist.");
				expect(submission.leaseExpiresAt).toBe(expiry);
			});
			it("ignores settled submissions", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission(claim("dispatch-1", "attempt-1"));
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				await store.submissions.renewLeases("test-owner", ["dispatch-1"]);
			});
		});
		describe("listExpiredSubmissions()", () => {
			it("returns running submissions with expired leases", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission({
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					ownerId: "owner-a",
					leaseExpiresAt: 1
				});
				const expired = await store.submissions.listExpiredSubmissions();
				expect(expired).toHaveLength(1);
				const submission = expired[0];
				if (!submission) throw new Error("Expected one expired submission.");
				expect(submission.submissionId).toBe("dispatch-1");
			});
			it("excludes submissions with future lease expiry", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission({
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					ownerId: "owner-a",
					leaseExpiresAt: Date.now() + 6e4
				});
				expect(await store.submissions.listExpiredSubmissions()).toHaveLength(0);
			});
			it("excludes settled submissions", async () => {
				const store = await create();
				await store.submissions.admitDispatch(dispatchInput());
				await store.submissions.claimSubmission({
					submissionId: "dispatch-1",
					attemptId: "attempt-1",
					ownerId: "owner-a",
					leaseExpiresAt: 1
				});
				await store.submissions.completeSubmission(attempt("dispatch-1", "attempt-1"));
				expect(await store.submissions.listExpiredSubmissions()).toHaveLength(0);
			});
			it("returns empty when no submissions exist", async () => {
				expect(await (await create()).submissions.listExpiredSubmissions()).toHaveLength(0);
			});
		});
		describe("edge cases", () => {
			it("reports no unsettled submissions initially", async () => {
				expect(await (await create()).submissions.hasUnsettledSubmissions()).toBe(false);
			});
			it("getSubmission returns null for unknown ids", async () => {
				expect(await (await create()).submissions.getSubmission("nonexistent")).toBeNull();
			});
			it("getTurnJournal returns null for unknown submissions", async () => {
				expect(await (await create()).submissions.getTurnJournal("nonexistent")).toBeNull();
			});
		});
	});
}
//#endregion
export { defineEventStreamStoreContractTests, defineRunStoreContractTests, defineStoreContractTests };
