import { $ as SessionEnv, X as SandboxFactory, it as ShellResult, u as BashFactory, y as FileStat } from "./types-DU_ZkvZJ.mjs";

//#region src/sandbox.d.ts
/**
 * Wrap a just-bash factory into a {@link SandboxFactory}:
 * `createAgent(() => ({ sandbox: bash(() => new Bash({ fs })) }))`.
 */
declare function bash(factory: BashFactory): SandboxFactory;
declare function bashFactoryToSessionEnv(factory: BashFactory): Promise<SessionEnv>;
/**
 * Interface that remote sandbox providers must implement.
 *
 * `exec()` cancellation is expressed two ways. Sandbox adapters should honor at
 * least one — preferably `timeoutMs`, since most provider SDKs expose a
 * native timeout option but few support mid-flight cancellation:
 *
 *   - `timeoutMs?: number` (milliseconds): the **primary** cancellation
 *     contract. Forward to the provider's native timeout option (E2B
 *     `timeoutMs`, Daytona `timeout`, Modal `timeout`, etc.). Providers
 *     with coarser granularity may round the value up, never down.
 *     Required for parity with the LLM bash tool, which always passes a
 *     deadline hint when the model requests one.
 *   - `signal?: AbortSignal` (optional): for sandbox adapters whose SDK supports
 *     mid-flight cancellation (Mirage's executor, in-process bash). Lets
 *     Programmatic callers do ad-hoc `abort()`. Sandbox adapters that can't honor it
 *     should ignore it; the deadline is still enforced via `timeoutMs`.
 *
 * Sandbox adapters that support both should observe whichever fires first.
 */
interface SandboxApi {
  readFile(path: string): Promise<string>;
  readFileBuffer(path: string): Promise<Uint8Array>;
  writeFile(path: string, content: string | Uint8Array): Promise<void>;
  stat(path: string): Promise<FileStat>;
  readdir(path: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string, options?: {
    recursive?: boolean;
  }): Promise<void>;
  rm(path: string, options?: {
    recursive?: boolean;
    force?: boolean;
  }): Promise<void>;
  exec(command: string, options?: {
    cwd?: string;
    env?: Record<string, string>;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ShellResult>;
}
/** Wrap a SandboxApi into SessionEnv. No just-bash, no intermediate filesystem layer. */
declare function createSandboxSessionEnv(api: SandboxApi, cwd: string): SessionEnv;
//#endregion
export { createSandboxSessionEnv as i, bash as n, bashFactoryToSessionEnv as r, SandboxApi as t };