//#region src/errors.d.ts
/**
 * Complete error framework for Flue.
 *
 * This file contains both the error vocabulary (concrete error classes) and
 * the framework utilities (renderers, type guards, request parsing helpers).
 * Previously split across `errors.ts` and `error-utils.ts`, but consolidated
 * for better LLM comprehension.
 *
 * ──── Why this file exists ────────────────────────────────────────────────
 *
 * Concentrating every error in one file is deliberate. When all errors are
 * visible together, it's easy to:
 *
 *   - Keep message tone and detail level consistent across the codebase.
 *   - Notice duplicates ("oh, we already have an error for this case").
 *   - Establish norms by example — when adding a new error, look at the
 *     neighbors above and copy the pattern.
 *
 * Application code throughout the codebase should reach for one of these
 * classes rather than constructing a `FlueError` ad hoc. If no existing class
 * fits, add one here. That's the entire convention.
 *
 * ──── Two audiences: caller vs. developer ─────────────────────────────────
 *
 * The reader of an error message is one of two distinct audiences:
 *
 *   - The *caller*: an HTTP client. Possibly third-party, possibly hostile,
 *     possibly an end user who shouldn't even know we're built on Flue.
 *     Sees `message` and `details` always.
 *
 *   - The *developer*: the human running the service (`flue dev`, `flue run`,
 *     local debugging). Sees `dev` in addition, but only when the generated
 *     runtime is configured for local development.
 *
 * Every error class must classify its prose by audience. The required-but-
 * possibly-empty shape of both `details` and `dev` is the discipline:
 * forgetting either field is a TypeScript error, and writing `''` is a
 * deliberate "I have nothing for that audience" decision.
 *
 * Concretely:
 *
 *   - `message`     One sentence. Caller-safe. Always rendered.
 *   - `details`     Longer caller-safe prose. About the request itself, the
 *                   contract, what the caller can do to fix it. Always
 *                   rendered. NEVER includes:
 *                     - sibling/neighbor enumeration (leaks namespace)
 *                     - filesystem paths or "agents/" / "skills/" / etc.
 *                       (leaks framework internals)
 *                     - source-code-level fix instructions ("add ... to your
 *                       agent definition") (caller can't act on these)
 *                     - build-time or runtime mechanics
 *   - `dev`         Longer dev-audience prose. Available alternatives,
 *                   filesystem layout, framework guidance, source-code-level
 *                   fix instructions. Rendered ONLY in local development.
 *
 * When in doubt, put information in `dev`. The default is conservative.
 *
 * ──── Conventions for new error classes ───────────────────────────────────
 *
 *   - Class name: PascalCase, suffixed with `Error`. E.g. `AgentNotFoundError`.
 *   - The class owns its `type` constant (snake_case). Set once in the
 *     subclass constructor, never passed by callers. Renaming the wire type
 *     is then a one-line change.
 *   - Constructor takes ONLY structured input data (the values used to build
 *     the message). The constructor assembles `message`, `details`, and
 *     `dev` from that data, so call sites never reinvent phrasing.
 *   - `details` and `dev` are both required strings. Pass `''` only when
 *     there's genuinely nothing more to say for that audience.
 *   - For HTTP errors, the class sets its own `status` (and `headers` where
 *     relevant). Callers do not pick HTTP status codes ad-hoc.
 *
 * Worked example (matches `AgentNotFoundError` below):
 *
 *     new AgentNotFoundError({ name, available });
 *     // builds:
 *     //   message: `Agent "foo" is not registered.`
 *     //   details: `Verify the agent name is correct.`
 *     //   dev:     `Available agents: "echo", "greeter". Agents are
 *     //            loaded from the project root's "agents/" directory at
 *     //            build time. ...`
 *
 * The wire response in production omits `dev`; in `flue dev` / `flue run`
 * it includes `dev`. That separation is what lets the dev field be richly
 * helpful without leaking namespace state to public callers.
 *
 * Counter-example to avoid:
 *
 *     class AgentNotFoundError extends FlueHttpError {
 *       constructor(message: string) {                       // ✗ free-form
 *         super({                                            // ✗ wrong type
 *           type: 'agent_error',
 *           message,
 *           details: 'Available: "x", "y", "z"',             // ✗ leaks names
 *           dev: '',                                         // ✗ wasted field
 *           status: 500,                                     // ✗ wrong status
 *         });
 *       }
 *     }
 *
 * The structured-constructor pattern below is what prevents that drift.
 */
interface FlueErrorOptions {
  /**
   * Stable, machine-readable identifier (snake_case). Set once per subclass.
   * Callers don't pass this — the subclass constructor does.
   */
  type: string;
  /**
   * One-sentence summary of what went wrong. Caller-safe — always rendered
   * on the wire.
   */
  message: string;
  /**
   * Caller-audience longer-form explanation. Always rendered on the wire.
   *
   * Must be safe to expose to any HTTP client, including third-party or
   * hostile callers. Do NOT include sibling enumeration, filesystem paths,
   * framework-internal mechanics, or source-code fix instructions — those
   * belong in `dev`.
   *
   * Required: pass `''` only when there's genuinely nothing more to say to
   * the caller. The required-but-possibly-empty shape is intentional — it
   * forces a deliberate decision rather than a thoughtless omission.
   */
  details: string;
  /**
   * Developer-audience longer-form explanation. Rendered on the wire ONLY
   * when the generated runtime is configured for local development.
   *
   * Use this for everything that helps the developer running the service
   * but shouldn't reach a public caller: available alternatives, filesystem
   * paths, framework guidance, source-code fix instructions, configuration
   * hints.
   *
   * Required: pass `''` only when there's genuinely nothing dev-specific
   * to add (e.g. a malformed-JSON error has nothing to say to the dev that
   * isn't already in `details`).
   */
  dev: string;
  /**
   * Optional structured machine-readable data. Use only when downstream
   * tooling genuinely benefits — most errors should leave this unset.
   */
  meta?: Record<string, unknown>;
  /**
   * The underlying error, when wrapping. Logged server-side; never sent
   * over the wire.
   */
  cause?: unknown;
}
/**
 * Base class for every error Flue throws. Do not instantiate directly in
 * application code — extend it via a subclass below. If a use case isn't
 * covered, add a new subclass here rather than throwing a raw `FlueError`.
 *
 * Exported (and re-exported from the package root) as the catchable base:
 * application code distinguishes Flue failures from arbitrary errors with
 * `err instanceof FlueError`, then narrows via the concrete subclasses or
 * the stable `type` field. Message strings are not API.
 */
declare class FlueError extends Error {
  readonly type: string;
  readonly details: string;
  readonly dev: string;
  readonly meta: Record<string, unknown> | undefined;
  readonly cause: unknown;
  constructor(options: FlueErrorOptions);
}
/**
 * A persisted store records a schema/format version this runtime does not
 * support. Thrown when opening a database stamped by a newer Flue version
 * (e.g. after a rollback) or carrying an unrecognized version marker.
 *
 * Not an HTTP error — this fires when a store is opened (startup, adapter
 * `migrate()`, Durable Object initialization), before any request is served.
 */
declare class PersistedSchemaVersionError extends FlueError {
  constructor({
    storedVersion,
    supportedVersion
  }: {
    storedVersion: string;
    supportedVersion: number;
  });
}
declare class SandboxOperationUnsupportedError extends FlueError {
  constructor({
    operation,
    provider,
    options
  }: {
    operation: string;
    provider: string;
    options: readonly string[];
  });
}
declare class SessionNotFoundError extends FlueError {
  constructor({
    session,
    harness
  }: {
    session: string;
    harness: string;
  });
}
declare class SessionAlreadyExistsError extends FlueError {
  constructor({
    session,
    harness
  }: {
    session: string;
    harness: string;
  });
}
declare class SessionBusyError extends FlueError {
  constructor({
    session,
    activeOperation
  }: {
    session: string;
    activeOperation: string;
  });
}
declare class SessionDeletedError extends FlueError {
  constructor({
    session
  }: {
    session: string;
  });
}
declare class SkillNotRegisteredError extends FlueError {
  constructor({
    skill,
    available,
    skillsDir
  }: {
    skill: string;
    available: readonly string[];
    skillsDir: string;
  });
}
declare class ProviderRegistrationError extends FlueError {
  constructor({
    providerId
  }: {
    providerId: string;
  });
}
declare class ModelNotConfiguredError extends FlueError {
  constructor({
    callSite
  }: {
    callSite: string;
  });
}
declare class TaskDepthExceededError extends FlueError {
  constructor({
    maxDepth
  }: {
    maxDepth: number;
  });
}
declare class SubagentNotDeclaredError extends FlueError {
  constructor({
    subagent,
    available
  }: {
    subagent: string;
    available: readonly string[];
  });
}
declare class ToolNameConflictError extends FlueError {
  constructor({
    name,
    conflict,
    source,
    reserved
  }: {
    name: string;
    conflict: 'reserved' | 'duplicate'; /** Where the conflicting tool came from: agent/call `tools` or a sandbox adapter's `tools()`. */
    source: 'custom' | 'adapter';
    reserved?: readonly string[];
  });
}
/**
 * One validation failure from a tool-arguments schema, in Standard Schema's
 * issues shape (https://standardschema.dev). `path` segments are the property
 * keys leading to the failing value.
 */
interface ToolValidationIssue {
  readonly message: string;
  readonly path?: readonly PropertyKey[];
}
/**
 * Model-supplied tool arguments failed the tool's valibot `parameters`
 * schema. Thrown from the tool's wrapped `execute`; the agent loop converts
 * the throw into an error tool-result built from `message`, so the model sees
 * the issues and can retry with corrected arguments. `meta.issues` carries
 * the structured issues in Standard Schema's shape.
 */
declare class ToolInputValidationError extends FlueError {
  constructor({
    tool,
    issues
  }: {
    tool: string;
    issues: readonly ToolValidationIssue[];
  });
}
/**
 * A session operation ran but did not complete successfully — the underlying
 * model call errored, or a durable input could not be persisted or recovered.
 * `reason` carries the underlying failure text; it is part of the message so
 * logs and serialized events stay informative, but it is prose, not API.
 */
declare class OperationFailedError extends FlueError {
  constructor({
    operation,
    reason
  }: {
    operation: string;
    reason: string;
  });
}
/**
 * A durable submission was interrupted (process crash, restart, or shutdown)
 * and recovery settled it as failed because resuming or replaying the work
 * was not provably safe. `meta.phase` carries where the interruption left
 * the submission:
 *
 * - `'retry_exhausted_before_input'` — every attempt was interrupted while
 *   the submission was claimed but unstarted, and the shared attempt budget
 *   ran out. No provider work ever happened, so the generic retry-exhaustion
 *   error would misdescribe the failure; the shared `attemptCount`/
 *   `maxAttempts` budget itself is intentional.
 * - `'before_input_marker'` — interrupted after the submission input was
 *   persisted to the session but before the input-application marker was
 *   recorded. Recovery cannot prove the input was never applied, so it does
 *   not replay it.
 * - `'after_input_application'` — interrupted after input application
 *   without a completed response that recovery could safely resume. When the
 *   interruption left tool calls whose outcomes could not be confirmed,
 *   `meta.interruptedTools` lists them; an unresolved tool call is never
 *   assumed to have completed and is never retried automatically.
 */
declare class SubmissionInterruptedError extends FlueError {
  constructor(input: {
    phase: 'retry_exhausted_before_input';
    attemptCount: number;
    maxAttempts: number;
  } | {
    phase: 'before_input_marker';
  } | {
    phase: 'after_input_application';
    interruptedTools?: ReadonlyArray<{
      readonly name: string;
      readonly id: string;
    }>;
  });
}
/**
 * A durable submission exhausted its recovery attempt budget after its input
 * was applied: repeated attempts (interruption, restart, or transient
 * failure) consumed `maxAttempts` without a completed response.
 */
declare class SubmissionRetryExhaustedError extends FlueError {
  constructor({
    attemptCount,
    maxAttempts
  }: {
    attemptCount: number;
    maxAttempts: number;
  });
}
/** A durable submission exceeded its configured processing timeout. */
declare class SubmissionTimeoutError extends FlueError {
  constructor();
}
//#endregion
export { ToolInputValidationError as _, ProviderRegistrationError as a, SessionBusyError as c, SkillNotRegisteredError as d, SubagentNotDeclaredError as f, TaskDepthExceededError as g, SubmissionTimeoutError as h, PersistedSchemaVersionError as i, SessionDeletedError as l, SubmissionRetryExhaustedError as m, ModelNotConfiguredError as n, SandboxOperationUnsupportedError as o, SubmissionInterruptedError as p, OperationFailedError as r, SessionAlreadyExistsError as s, FlueError as t, SessionNotFoundError as u, ToolNameConflictError as v, ToolValidationIssue as y };