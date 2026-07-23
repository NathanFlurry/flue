import { I as SqliteEventStreamStore } from "../conversation-projections-BKbw82D2.mjs";
import { c as composeTimeoutSignal, o as writeFileCreatingParents, s as abortErrorFor } from "../sandbox-tx-XM70E.mjs";
import { i as ensureSqlConversationStreamTables, n as SqliteConversationStreamStore } from "../conversation-stream-store-V_NsFv3v.mjs";
import { a as ensureSqlAgentExecutionTables, i as createSqlAgentExecutionStoreFromSql, n as SqliteAttachmentStore, r as ensureSqlAttachmentTable, t as createSqlRunStore } from "../sql-run-store-BKhM1AJo.mjs";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
//#region src/node/agent-execution-store.ts
/**
* Node agent execution store and built-in SQLite persistence adapter.
*
* Uses the same SQL store implementation as Cloudflare (DO SQLite) but runs
* against `node:sqlite`'s `DatabaseSync`. Pass `:memory:` (default) for
* process-lifetime storage, or a file path for persistent storage.
*/
/**
* Adapt `node:sqlite` {@link DatabaseSync} to the Cloudflare {@link SqlStorage}
* shape expected by the shared SQL store implementation.
*
* `node:sqlite`'s `.all()` only works for statements that return rows (SELECT,
* INSERT/UPDATE...RETURNING). Write-only statements (CREATE, INSERT, UPDATE
* without RETURNING) must use `.run()` instead. We distinguish by checking
* whether the query expects result rows.
*/
function createNodeSqlStorage(db) {
	return { exec(query, ...bindings) {
		const stmt = db.prepare(query);
		const expectsRows = queryExpectsRows(query);
		let rows;
		if (expectsRows) rows = stmt.all(...bindings);
		else {
			stmt.run(...bindings);
			rows = [];
		}
		return { toArray() {
			return rows;
		} };
	} };
}
/** Check whether a SQL query is expected to return result rows. */
function queryExpectsRows(query) {
	const trimmed = query.trimStart().toUpperCase();
	if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || trimmed.startsWith("PRAGMA")) return true;
	if (/\bRETURNING\b/i.test(query)) return true;
	return false;
}
/**
* Create an in-memory transaction wrapper for `node:sqlite`.
*/
function createNodeTransactionSync(db) {
	return (closure) => {
		db.exec("BEGIN");
		try {
			const result = closure();
			db.exec("COMMIT");
			return result;
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
	};
}
/** Open a `node:sqlite` database and return the handle, SQL adapter, and transaction wrapper. */
function openDatabase(path) {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	if (path !== ":memory:") db.exec("PRAGMA journal_mode=WAL");
	return {
		db,
		sql: createNodeSqlStorage(db),
		runTransaction: createNodeTransactionSync(db)
	};
}
/**
* Built-in SQLite persistence adapter for Node.js.
*
* @param path - SQLite database file path. Omit or pass `':memory:'` for an
*   in-memory database (data lost on process exit). Pass a file path for
*   persistent storage across restarts.
*
* @example
* ```ts
* // src/db.ts
* import { sqlite } from '@flue/runtime/node';
* export default sqlite('./data/flue.db');
* ```
*/
function sqlite(path) {
	if (path !== void 0 && path !== ":memory:" && path.trim() === "") throw new Error("[flue] sqlite() requires a non-empty file path, or omit the argument for an in-memory database.");
	const resolvedPath = path ?? ":memory:";
	let state;
	function ensureOpen() {
		if (!state) state = openDatabase(resolvedPath);
		return state;
	}
	return {
		migrate() {
			const { sql } = ensureOpen();
			ensureSqlAgentExecutionTables(sql);
			createSqlRunStore(sql);
			new SqliteEventStreamStore(sql);
			ensureSqlConversationStreamTables(sql);
			ensureSqlAttachmentTable(sql);
		},
		connect() {
			const { sql, runTransaction } = ensureOpen();
			return {
				executionStore: createSqlAgentExecutionStoreFromSql(sql, runTransaction),
				runStore: createSqlRunStore(sql),
				eventStreamStore: new SqliteEventStreamStore(sql),
				conversationStreamStore: new SqliteConversationStreamStore(sql, runTransaction),
				attachmentStore: new SqliteAttachmentStore(sql, runTransaction)
			};
		},
		close() {
			state?.db.close();
			state = void 0;
		}
	};
}
//#endregion
//#region src/node/local-env.ts
/**
* Pure-Node `SessionEnv` backed by the host filesystem and `child_process`.
*
* Internal implementation behind the `local()` sandbox factory (see
* `./local.ts`). Not exported from `@flue/runtime/node` — user code reaches
* this through `local(...)`. `exec` shells out via `child_process.spawn`;
* file methods call `node:fs/promises` directly.
*/
/** Cap on captured stdout+stderr (matches the old `exec` maxBuffer lift). */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** Grace period between SIGTERM and SIGKILL when tearing down a process group. */
const KILL_GRACE_MS = 2e3;
/**
* Shell used for `exec()`. The model-facing tool is named `bash` and the
* default virtual sandbox emulates bash, so prefer real bash over Node's
* default `/bin/sh` — on hosts where sh is dash (Debian/Ubuntu CI images)
* bashisms like `[[ ]]` and `set -o pipefail` would otherwise fail with
* syntax errors the model can't explain. Falls back to the platform default
* shell when bash is absent (minimal images, Windows). Probed once per
* process, lazily on first exec.
*
* The probe resolves an absolute path (using the host `process.env` PATH)
* so exec() never depends on the sandbox env's PATH to find its own shell —
* `/bin/sh` was absolute, and a sandbox with an overridden PATH must still
* be able to run commands.
*/
let resolvedShell;
function resolveShell() {
	if (resolvedShell === void 0) if (process.platform === "win32") resolvedShell = true;
	else {
		const probe = spawnSync("bash", ["-c", "command -v bash"], { encoding: "utf8" });
		const found = probe.status === 0 ? probe.stdout.trim() : "";
		resolvedShell = found.startsWith("/") ? found : true;
	}
	return resolvedShell;
}
/**
* Run `command` through the shell from `resolveShell()` in its own process group and
* collect output. On abort (caller signal or timeout) the entire group is
* signalled (SIGTERM, escalating to SIGKILL) so compound commands can't
* orphan grandchildren on the host — `child_process.exec`'s `signal` option
* kills only the shell itself, leaving e.g. backgrounded dev servers alive.
*
* Always resolves with a `ShellResult`; spawn failures surface as
* `exitCode: 1` with the error message on stderr, matching the previous
* `exec`-based behavior for non-zero exits.
*/
function execShell(command, opts) {
	return new Promise((resolve) => {
		const child = spawn(command, {
			cwd: opts.cwd,
			env: opts.env,
			shell: resolveShell(),
			detached: process.platform !== "win32",
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		});
		let stdout = "";
		let stderr = "";
		let truncated = false;
		let settled = false;
		let killTimer;
		const killTree = (sig) => {
			if (child.pid === void 0) return;
			try {
				process.kill(-child.pid, sig);
			} catch {
				try {
					child.kill(sig);
				} catch {}
			}
		};
		const onAbort = () => {
			killTree("SIGTERM");
			killTimer = setTimeout(() => killTree("SIGKILL"), KILL_GRACE_MS);
			killTimer.unref();
		};
		const settle = (result) => {
			if (settled) return;
			settled = true;
			if (killTimer !== void 0) clearTimeout(killTimer);
			opts.signal?.removeEventListener("abort", onAbort);
			resolve(result);
		};
		if (opts.signal?.aborted) onAbort();
		else opts.signal?.addEventListener("abort", onAbort, { once: true });
		const onData = (chunk, target) => {
			if (target === "stdout") stdout += chunk;
			else stderr += chunk;
			if (!truncated && stdout.length + stderr.length > MAX_OUTPUT_BYTES) {
				truncated = true;
				killTree("SIGTERM");
			}
		};
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk) => onData(chunk, "stdout"));
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk) => onData(chunk, "stderr"));
		child.once("error", (err) => {
			killTree("SIGTERM");
			settle({
				stdout,
				stderr: stderr || String(err.message ?? err),
				exitCode: 1
			});
		});
		child.once("close", (code) => {
			if (truncated) {
				settle({
					stdout,
					stderr: `${stderr}\n[flue] local exec output exceeded ${MAX_OUTPUT_BYTES} bytes; process tree killed`,
					exitCode: 1
				});
				return;
			}
			settle({
				stdout,
				stderr,
				exitCode: code ?? 1
			});
		});
	});
}
/**
* Shell-essential env vars inherited from `process.env` by default. Pulled
* once at sandbox construction.
*
* Invariant: nothing on this list should be sensitive on a typical host.
* Adding entries here is a security-relevant decision — secrets, tokens,
* cloud-provider creds, and agent sockets MUST NOT appear. To expose
* anything else, callers opt in explicitly via `options.env`.
*/
const DEFAULT_LOCAL_ENV_ALLOWLIST = [
	"PATH",
	"HOME",
	"USER",
	"LOGNAME",
	"HOSTNAME",
	"SHELL",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"TZ",
	"TERM",
	"TMPDIR",
	"TMP",
	"TEMP"
];
/**
* Snapshot `process.env` through the allowlist, then layer user overrides.
* Called once per sandbox; the result is captured in a closure and reused
* across every `exec()` so per-call cost stays minimal and the env shape
* is stable for the sandbox's lifetime (host mutations to `process.env`
* after construction are NOT picked up).
*/
function resolveBaseEnv(userEnv) {
	if (userEnv !== void 0 && (typeof userEnv !== "object" || Array.isArray(userEnv))) throw new TypeError("[flue] local() `env` must be a Record<string, string | undefined>. To inherit the full host env, pass `env: { ...process.env }`.");
	const base = {};
	for (const key of DEFAULT_LOCAL_ENV_ALLOWLIST) {
		const value = process.env[key];
		if (value !== void 0) base[key] = value;
	}
	if (!userEnv) return base;
	for (const [key, value] of Object.entries(userEnv)) if (value === void 0) delete base[key];
	else base[key] = value;
	return base;
}
function createLocalSessionEnv(options = {}) {
	const cwd = path.resolve(options.cwd ?? process.cwd());
	const baseEnv = resolveBaseEnv(options.env);
	const resolvePath = (p) => path.isAbsolute(p) ? p : path.resolve(cwd, p);
	return {
		async exec(command, opts) {
			const signal = opts?.signal;
			if (signal?.aborted) throw abortErrorFor(signal);
			const { mergedSignal } = composeTimeoutSignal(opts?.timeoutMs, signal);
			const result = await execShell(command, {
				cwd: opts?.cwd ? resolvePath(opts.cwd) : cwd,
				env: opts?.env ? {
					...baseEnv,
					...opts.env
				} : baseEnv,
				signal: mergedSignal
			});
			if (signal?.aborted) throw abortErrorFor(signal);
			return result;
		},
		async readFile(p) {
			return fs.readFile(resolvePath(p), "utf8");
		},
		async readFileBuffer(p) {
			const buf = await fs.readFile(resolvePath(p));
			return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
		},
		async writeFile(p, content) {
			const resolved = resolvePath(p);
			await writeFileCreatingParents(() => fs.writeFile(resolved, content), () => fs.mkdir(path.dirname(resolved), { recursive: true }));
		},
		async stat(p) {
			const resolved = resolvePath(p);
			const l = await fs.lstat(resolved);
			const s = l.isSymbolicLink() ? await fs.stat(resolved) : l;
			return {
				isFile: s.isFile(),
				isDirectory: s.isDirectory(),
				isSymbolicLink: l.isSymbolicLink(),
				size: s.size,
				mtime: s.mtime
			};
		},
		async readdir(p) {
			return fs.readdir(resolvePath(p));
		},
		async exists(p) {
			try {
				await fs.access(resolvePath(p));
				return true;
			} catch {
				return false;
			}
		},
		async mkdir(p, opts) {
			await fs.mkdir(resolvePath(p), { recursive: opts?.recursive ?? false });
		},
		async rm(p, opts) {
			await fs.rm(resolvePath(p), {
				recursive: opts?.recursive ?? false,
				force: opts?.force ?? false
			});
		},
		cwd,
		resolvePath
	};
}
//#endregion
//#region src/node/local.ts
function local(options = {}) {
	return { createSessionEnv: async () => createLocalSessionEnv(options) };
}
//#endregion
export { local, sqlite };
