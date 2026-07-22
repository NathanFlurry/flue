import * as fs from "node:fs";
import * as path$1 from "node:path";
import { pathToFileURL } from "node:url";
import * as v from "valibot";
//#region src/lib/config-paths.ts
/**
* Config file basenames searched, in priority order. TypeScript first because
* Flue's audience writes TS agents; the rest mirror Vite's supported set.
*/
const CONFIG_BASENAMES = Object.freeze([
	"flue.config.ts",
	"flue.config.mts",
	"flue.config.mjs",
	"flue.config.js",
	"flue.config.cjs",
	"flue.config.cts"
]);
function resolveConfigCandidates(opts) {
	if (opts.configFile !== void 0) return [path$1.resolve(opts.cwd, opts.configFile)];
	return CONFIG_BASENAMES.map((basename) => path$1.join(opts.searchFrom, basename));
}
//#endregion
//#region src/lib/source-root.ts
function resolveSourceRoot(root) {
	for (const sourceDirectory of [".flue", "src"]) {
		const candidate = path$1.join(root, sourceDirectory);
		try {
			if (fs.statSync(candidate).isDirectory()) return candidate;
		} catch {}
	}
	return root;
}
//#endregion
//#region src/lib/config.ts
/**
* Configure how the Flue CLI finds and builds a project.
*
* Use {@link defineConfig} in a `flue.config.ts` file for type checking and
* editor completion.
*/
/**
* Provides type checking and editor completion for `flue.config.ts`. Returns
* the configuration unchanged.
*
* ```ts
* import { defineConfig } from '@flue/cli/config';
*
* export default defineConfig({
*   target: 'node',
* });
* ```
*/
function defineConfig(config) {
	return config;
}
const NonEmptyPathSchema = v.pipe(v.string(), v.minLength(1, "Path must not be empty."));
const UserFlueConfigSchema = v.strictObject({
	target: v.optional(v.unknown()),
	root: v.optional(NonEmptyPathSchema),
	output: v.optional(NonEmptyPathSchema)
});
/**
* Resolve the absolute path of the user's `flue.config.*` file, or
* `undefined` if none is found and the user didn't ask for one. Relative `cwd`
* values resolve from the process working directory; relative `configFile`
* values resolve from the normalized `cwd`.
*
* Throws if `configFile` is an explicit path that doesn't exist on disk —
* that's a typo, not a "config not configured" situation.
*/
function resolveConfigPath(opts) {
	const cwd = path$1.resolve(opts.cwd);
	if (opts.configFile) {
		const explicit = path$1.resolve(cwd, opts.configFile);
		if (!fs.existsSync(explicit)) throw new Error(`[flue] Config file not found: ${opts.configFile}`);
		return explicit;
	}
	for (const basename of CONFIG_BASENAMES) {
		const candidate = path$1.join(cwd, basename);
		if (fs.existsSync(candidate)) return candidate;
	}
}
/**
* Load a config file's `default` export. We rely on Node's native dynamic
* `import()` for everything: plain JS, ESM, and TypeScript via type-stripping
* (Node ≥ 22.18 / ≥ 23.6 enable this by default). The CLI's bin entrypoint
* pre-validates the Node version, so by the time we reach this function the
* runtime is known to support the formats we accept.
*
* Cache-bust via a query param so repeated loads (e.g. a future dev-server
* config-watcher) get a fresh module instead of the cached one.
*
* Errors that come out of strip-mode (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`)
* are repackaged with a hint pointing at the constraint, since the original
* Node message is terse.
*
* Returns the raw module default — caller is responsible for validation.
*/
async function loadConfigModule(absConfigPath) {
	const fileUrl = `${pathToFileURL(absConfigPath).href}?t=${Date.now()}`;
	try {
		return await import(fileUrl);
	} catch (err) {
		const code = err.code;
		if (code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX") throw new Error(`[flue] ${path$1.basename(absConfigPath)} uses TypeScript syntax that Node's type-stripping loader doesn't support (e.g. \`enum\`, \`namespace\` with runtime code, parameter properties, decorators). Rewrite using only erasable types (or move the config to plain JS).\n  Original: ${err.message}`);
		if (code === "ERR_UNKNOWN_FILE_EXTENSION") throw new Error(`[flue] Cannot load ${path$1.basename(absConfigPath)}: this Node (v${process.versions.node}) does not support TypeScript natively. Upgrade to Node ≥ 22.18 or ≥ 23.6.`);
		throw err;
	}
}
/**
* Discover, load, validate, merge, and resolve a Flue config. The single
* entry point the CLI calls. Internal — not exported from the public
* `@flue/cli/config` subpath.
*
* Precedence (highest first):
*   1. Inline values (`opts.inline.*`)
*   2. `flue.config.ts`
*   3. Built-in defaults
*
* Throws if validation fails or if no `target` is supplied anywhere.
*/
async function resolveConfig(opts) {
	const cwd = path$1.resolve(opts.cwd);
	const searchFrom = path$1.resolve(opts.searchFrom ?? cwd);
	const configPath = opts.configFile !== void 0 ? resolveConfigPath({
		cwd,
		configFile: opts.configFile
	}) : resolveConfigPath({
		cwd: searchFrom,
		configFile: void 0
	});
	let fileConfig = {};
	let viteConfig = {};
	if (configPath) {
		const configModule = await loadConfigModule(configPath);
		const raw = configModule.default;
		if (raw == null || typeof raw !== "object") throw new Error(`[flue] ${path$1.relative(cwd, configPath) || configPath} must export a config object as the default export.`);
		const result = v.safeParse(UserFlueConfigSchema, raw);
		if (!result.success) throw new Error(formatValidationError(configPath, result.issues));
		fileConfig = normalizeUserConfigTarget(configPath, result.output);
		const rawViteConfig = configModule.vite;
		if (rawViteConfig !== void 0) {
			if (rawViteConfig == null || typeof rawViteConfig !== "object" || Array.isArray(rawViteConfig)) throw new Error(`[flue] ${path$1.relative(cwd, configPath) || configPath} must export \`vite\` as a Vite config object.`);
			viteConfig = rawViteConfig;
		}
	}
	const configDir = configPath ? path$1.dirname(configPath) : searchFrom;
	const inlineResult = v.safeParse(UserFlueConfigSchema, opts.inline ?? {});
	if (!inlineResult.success) throw new Error(formatValidationError("inline options", inlineResult.issues));
	const inline = normalizeUserConfigTarget("inline options", inlineResult.output);
	const merged = {
		target: inline.target ?? fileConfig.target,
		root: inline.root ?? fileConfig.root,
		output: inline.output ?? fileConfig.output
	};
	if (!merged.target) throw new Error("[flue] Missing required `target`. Set it via `--target <node|cloudflare>` or in `flue.config.ts` as `target: \"node\"` (or `\"cloudflare\"`).");
	const root = resolvePath(merged.root, {
		baseDir: inline.root === void 0 ? configDir : cwd,
		fallback: configDir
	});
	const output = resolvePath(merged.output, {
		baseDir: inline.output === void 0 ? configDir : cwd,
		fallback: path$1.join(root, "dist")
	});
	const sourceRoot = resolveSourceRoot(root);
	if (output === root || output === sourceRoot) throw new Error(`[flue] \`output\` resolves to the project ${output === root ? "root" : "source root"} (${output}). Build artifacts must go in a separate directory, e.g. \`dist/\`.`);
	return {
		configPath,
		viteConfig,
		flueConfig: {
			target: merged.target,
			root,
			sourceRoot,
			output
		}
	};
}
/** Resolve a possibly-relative path to an absolute one. */
function resolvePath(value, opts) {
	if (value === void 0) return opts.fallback;
	if (path$1.isAbsolute(value)) return value;
	return path$1.resolve(opts.baseDir, value);
}
function normalizeUserConfigTarget(source, config) {
	const target = config.target;
	if (target === void 0 || target === "node" || target === "cloudflare") return {
		...config,
		target
	};
	if (isFlueTarget(target)) return {
		...config,
		target
	};
	throw new Error(`[flue] Invalid config in ${source}:\n  • target: Expected "node", "cloudflare", or a target object returned by defineTarget().`);
}
function isFlueTarget(value) {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value;
	const build = candidate.build;
	const routing = candidate.routing;
	return typeof candidate.name === "string" && candidate.name.length > 0 && typeof build === "object" && build !== null && typeof build.name === "string" && typeof build.generateEntryPoint === "function" && (build.bundle === "vite" || build.bundle === "vite-cloudflare") && typeof routing === "object" && routing !== null && typeof routing.forward === "function";
}
function formatValidationError(configPath, issues) {
	const lines = [`[flue] Invalid config in ${configPath}:`];
	for (const issue of issues) {
		const dotPath = v.getDotPath(issue);
		const where = dotPath ? `  • ${dotPath}: ` : "  • ";
		lines.push(`${where}${issue.message}`);
	}
	return lines.join("\n");
}
//#endregion
export { resolveConfigCandidates as i, resolveConfig as n, resolveConfigPath as r, defineConfig as t };
