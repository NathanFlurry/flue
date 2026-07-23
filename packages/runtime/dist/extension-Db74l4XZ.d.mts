import { et as SandboxFactory, tt as SessionEnv } from "./types-BNTnuyZv.mjs";
import { t as SqlStorage } from "./sql-storage-DNzKo_Mr.mjs";
import { DurableObject } from "cloudflare:workers";

//#region src/cloudflare/cf-sandbox.d.ts
/**
 * Minimal structural surface of a `@cloudflare/sandbox` Durable Object stub
 * (the value returned by `getSandbox()`). Kept structural so `@flue/runtime`
 * does not depend on `@cloudflare/sandbox` and stays importable on Node;
 * only the methods Flue calls are listed. A wrong object fails loudly on
 * the first method call.
 */
interface CloudflareSandboxStub {
  exec(command: string, options?: {
    cwd?: string;
    env?: Record<string, string>;
    timeout?: number;
  }): Promise<{
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode?: number;
  }>;
  readFile(path: string, options?: {
    encoding?: string;
  }): Promise<{
    content: string;
  }>;
  writeFile(path: string, content: string, options?: {
    encoding?: string;
  }): Promise<unknown>;
  exists(path: string): Promise<{
    exists: boolean;
  }>;
  mkdir(path: string, options?: {
    recursive?: boolean;
  }): Promise<unknown>;
  deleteFile(path: string): Promise<unknown>;
}
interface CloudflareSandboxOptions {
  /** Working directory inside the container. Defaults to `/workspace`. */
  cwd?: string;
}
/**
 * Wrap a Cloudflare Sandbox Durable Object stub into a Flue
 * {@link SandboxFactory}:
 *
 * ```ts
 * import { getSandbox } from '@cloudflare/sandbox';
 * import { cloudflareSandbox } from '@flue/runtime/cloudflare';
 *
 * export default defineAgent(({ id, env }) => ({
 *   sandbox: cloudflareSandbox(getSandbox(env.Sandbox, id)),
 * }));
 * ```
 */
declare function cloudflareSandbox(sandbox: CloudflareSandboxStub, options?: CloudflareSandboxOptions): SandboxFactory;
declare function cfSandboxToSessionEnv(sandbox: CloudflareSandboxStub, cwd?: string): SessionEnv;
//#endregion
//#region src/cloudflare/context.d.ts
interface CloudflareContext {
  env: Record<string, unknown>;
  storage: {
    sql: SqlStorage;
  };
  durableObjectIdentity?: FlueDurableObjectIdentity;
}
interface FlueDurableObjectIdentity {
  /** Wrangler binding name, e.g. "FLUE_DRAFT_WORKFLOW". */
  bindingName: string;
  /** Durable Object class name, e.g. "FlueDraftWorkflow". */
  className: string;
  /** Instance name passed to idFromName/getAgentByName. */
  name: string;
  /** Durable Object id rendered by DurableObjectState.id.toString(). */
  id: string;
}
declare function runWithCloudflareContext<T>(ctx: CloudflareContext, fn: () => T): T;
declare function getCloudflareContext(): CloudflareContext;
declare function getDurableObjectIdentity(): FlueDurableObjectIdentity;
//#endregion
//#region src/cloudflare/extension.d.ts
/**
 * Minimal structural view of the Cloudflare Agents SDK `Agent` base class
 * that Flue passes to `extend()` callbacks. `@flue/runtime` does not depend
 * on the `agents` package, so this models the documented extension surface
 * (state, lifecycle, scheduling, queueing) instead of importing the real
 * class. Pass an explicit `TBase` to `extend()` to type against a richer
 * class shape.
 */
interface CloudflareAgentLike<State = Record<string, unknown>> {
  state: State;
  setState(state: State): void;
  onStart(props?: Record<string, unknown>): Promise<void> | void;
  schedule<T = string>(when: Date | string | number, callback: keyof this, payload?: T, options?: {
    retry?: unknown;
    idempotent?: boolean;
  }): Promise<unknown>;
  scheduleEvery<T = string>(intervalSeconds: number, callback: keyof this, payload?: T, options?: {
    retry?: unknown;
  }): Promise<unknown>;
  queue<T = unknown>(callback: keyof this, payload: T, options?: {
    retry?: unknown;
  }): Promise<string>;
}
type ExtensionClass<TInstance extends object = CloudflareAgentLike> = new (...args: any[]) => TInstance;
/**
 * The class shape Flue hands to `base` and `wrap`: every class the generated
 * Cloudflare entry passes in extends the Agents SDK `Agent`, which is a real,
 * branded `DurableObject`. The `cloudflare:workers` import is type-only, so
 * this module's runtime graph stays free of that virtual module; consumers of
 * `@flue/runtime/cloudflare` are expected to have Cloudflare's workers types
 * configured (any Wrangler project does).
 *
 * This is deliberately a concrete constructor type rather than a
 * `<TClass extends ...>` generic: inside a generic callback the class is an
 * opaque type parameter, and TypeScript will not infer a downstream wrapper's
 * type parameters (e.g. Sentry's `instrumentDurableObjectWithSentry`) from a
 * type parameter's constraint, so a generic signature here forces consumers
 * back to the runtime assertions this type exists to eliminate.
 */
type GeneratedDurableObjectClass<TInstance extends object = CloudflareAgentLike, TEnv = any> = new (ctx: DurableObjectState, env: TEnv) => TInstance & DurableObject<TEnv>;
interface CloudflareExtension<TBase extends object = CloudflareAgentLike, TEnv = any> {
  base?: (Base: GeneratedDurableObjectClass<TBase, TEnv>) => ExtensionClass<TBase>;
  wrap?: (Final: GeneratedDurableObjectClass<TBase, TEnv>) => GeneratedDurableObjectClass<TBase, TEnv>;
}
/** Runtime-resolved extension; classes are opaque to the generated entry. */
interface ResolvedCloudflareExtension {
  base(Base: ExtensionClass<any>): ExtensionClass<any>;
  wrap(Final: ExtensionClass<any>): ExtensionClass<any>;
}
declare function extend<TBase extends object = CloudflareAgentLike, TEnv = any>(extension: CloudflareExtension<TBase, TEnv>): CloudflareExtension<TBase, TEnv>;
declare function resolveCloudflareExtension(mod: Record<string, unknown>, name: string, kind: 'Agent' | 'Workflow'): ResolvedCloudflareExtension;
//#endregion
export { ResolvedCloudflareExtension as a, CloudflareContext as c, getDurableObjectIdentity as d, runWithCloudflareContext as f, cloudflareSandbox as g, cfSandboxToSessionEnv as h, GeneratedDurableObjectClass as i, FlueDurableObjectIdentity as l, CloudflareSandboxStub as m, CloudflareExtension as n, extend as o, CloudflareSandboxOptions as p, ExtensionClass as r, resolveCloudflareExtension as s, CloudflareAgentLike as t, getCloudflareContext as u };