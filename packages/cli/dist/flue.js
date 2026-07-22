#!/usr/bin/env node
import { _ as success, a as discoverChannels, c as blue, d as dim, f as error, g as section, h as row, i as discoverAgents, l as brand, m as red, n as cloudflareViteConfigPath, o as discoverWorkflows, p as note, r as createCloudflareViteConfig, s as viteInputDir, t as build, u as brandRows } from "./build-erJ_1d3i.mjs";
import { i as resolveConfigCandidates, n as resolveConfig, r as resolveConfigPath } from "./config-s4eXpZMe.mjs";
import * as fs from "node:fs";
import * as path$1 from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { parseArgs, parseEnv } from "node:util";
import { formatOffset } from "@flue/runtime/adapter";
import { createFlueClient } from "@flue/sdk";
import { determineAgent } from "@vercel/detect-agent";
import MiniSearch from "minisearch";
//#region src/lib/env.ts
function selectEnvFile(envFile, baseDir) {
	if (!envFile) return path$1.join(baseDir, ".env");
	const absolute = path$1.isAbsolute(envFile) ? envFile : path$1.resolve(baseDir, envFile);
	if (!fs.existsSync(absolute)) throw new Error(`[flue] --env points at a path that doesn't exist: ${envFile}`);
	return absolute;
}
function parseEnvFile(file) {
	if (!fs.existsSync(file)) return {};
	return parseEnv(fs.readFileSync(file, "utf-8"));
}
function createEnvLoader(file, initialEnvironment = process.env) {
	const original = { ...initialEnvironment };
	const managed = /* @__PURE__ */ new Set();
	const restore = () => {
		for (const key of managed) {
			const existing = original[key];
			if (existing === void 0) delete process.env[key];
			else process.env[key] = existing;
		}
	};
	const apply = () => {
		const selected = parseEnvFile(file);
		for (const key of Object.keys(selected)) managed.add(key);
		restore();
		for (const [key, value] of Object.entries(selected)) if (original[key] === void 0) process.env[key] = value;
	};
	return {
		file,
		apply,
		restore,
		async withApplied(fn) {
			apply();
			try {
				return await fn();
			} finally {
				restore();
			}
		}
	};
}
//#endregion
//#region src/lib/dev.ts
/**
* Flue dev server.
*
* Watches the project root, rebuilds on file changes, and reloads the
* underlying server. Distinct from `flue run`: dev is the long-running,
* edit-and-iterate command, while `flue run` is the one-shot
* production-style invoker (build → run → exit).
*
* # Watching
*
* Watching uses `node:fs.watch` recursive (Node 20+). Debounced 150ms. The
* Node path treats every non-ignored change as a rebuild trigger; the
* Cloudflare path filters to "structural" changes only.
*/
/** Default port for `flue dev`. F=3, L=5, U=8, E=3 on a phone keypad. */
const DEFAULT_DEV_PORT = 3583;
/**
* Start a Flue dev server. Resolves only when the server is shut down (e.g.
* via SIGINT). Errors during the initial build/start are thrown synchronously;
* errors during subsequent rebuilds are logged but do NOT exit the dev server
* — the user is editing code, after all, and we want to recover when they fix it.
*/
async function dev(options) {
	const root = path$1.resolve(options.root);
	const sourceRoot = path$1.resolve(options.sourceRoot);
	const output = path$1.resolve(options.output ?? path$1.join(root, "dist"));
	const port = options.port ?? 3583;
	const envFile = options.envLoader?.file ?? selectEnvFile(options.envFile, root);
	const envLoader = options.envLoader ?? createEnvLoader(envFile);
	if (!options.envLoader) envLoader.apply();
	const buildOptions = {
		root,
		sourceRoot,
		output,
		target: options.target,
		mode: options.devMode === "cloudflare-vite" ? "development" : "build",
		log: "silent",
		configFile: options.configFile,
		envFile: fs.existsSync(envFile) ? envFile : void 0
	};
	try {
		if (options.devMode === "cloudflare-vite") await envLoader.withApplied(() => build(buildOptions));
		else await build(buildOptions);
	} catch (err) {
		throw new Error(`Initial build failed: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (options.devMode === "cloudflare-vite") envLoader.restore();
	const reloader = options.devMode === "node-like" ? new NodeReloader({
		root,
		output,
		port
	}) : new CloudflareReloader({
		root,
		sourceRoot,
		port
	});
	await reloader.start();
	brandRows("flue dev", [
		["target", targetName$1(options.target)],
		["server", reloader.url],
		["config", options.configFile ? displayPath$1(root, options.configFile) : void 0],
		["env", fs.existsSync(envFile) ? displayPath$1(root, envFile) : void 0],
		["source", path$1.relative(root, sourceRoot) || "."],
		["output", path$1.relative(root, output) || "."]
	]);
	section("agents", discoverAgents(sourceRoot).map((agent) => agent.name));
	section("workflows", discoverWorkflows(sourceRoot).map((workflow) => workflow.name));
	section("channels", discoverChannels(sourceRoot).map((channel) => channel.name));
	console.error("");
	if (reloader.url) {
		const exampleAgent = pickExampleAgentName(sourceRoot);
		if (exampleAgent) note(`connect with: flue connect ${exampleAgent} local`);
	}
	note("watching for changes; Ctrl+C to stop");
	console.error("");
	options.onReady?.();
	const rebuilder = createRebuilder(reloader, options.devMode === "cloudflare-vite" ? () => envLoader.withApplied(() => build(buildOptions)) : () => build(buildOptions));
	const watcher = createWatcher({
		root,
		sourceRoot,
		output,
		envFile,
		configFiles: options.configFiles ?? [],
		onChange: (relPath) => {
			const isEnvFile = relPath === envFile;
			if (!isEnvFile && !reloader.shouldRebuildOn(relPath)) return;
			if (isEnvFile && options.devMode === "node-like") try {
				envLoader.apply();
			} catch (err) {
				error(`Environment reload failed: ${err instanceof Error ? err.message : String(err)}`);
				return;
			}
			console.error(`${dim("changed")} ${relPath}`);
			rebuilder.schedule(isEnvFile);
		}
	});
	let shuttingDown = false;
	const shutdown = async (signal, exitCode) => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.error(`\n${dim(signal)} shutting down`);
		watcher.close();
		try {
			await reloader.stop();
		} catch (err) {
			error(`Shutdown failed: ${err instanceof Error ? err.message : String(err)}`);
		}
		success("stopped");
		process.exit(exitCode);
	};
	process.on("SIGINT", () => void shutdown("SIGINT", 130));
	process.on("SIGTERM", () => void shutdown("SIGTERM", 143));
	process.on("exit", () => {
		try {
			reloader.killSync?.();
		} catch {}
	});
	await new Promise(() => {});
}
function targetName$1(target) {
	return typeof target === "string" ? target : target.name;
}
function displayPath$1(root, filePath) {
	const relative = path$1.relative(root, filePath);
	return relative && !relative.startsWith("..") && !path$1.isAbsolute(relative) ? relative : filePath;
}
function createRebuilder(reloader, rebuild) {
	let running = false;
	let queued = false;
	let queuedForce = false;
	let pendingForce = false;
	let debounceTimer = null;
	const runOnce = async (force) => {
		running = true;
		const start = Date.now();
		console.error(`${dim("rebuild")} started`);
		try {
			const { changed } = await rebuild();
			await reloader.reload(changed || force);
			success(`rebuilt in ${Date.now() - start}ms`);
			console.error("");
		} catch (err) {
			error(`Rebuild failed: ${err instanceof Error ? err.message : String(err)}`);
			note("fix the error; dev is still watching");
			console.error("");
		} finally {
			running = false;
			if (queued) {
				const nextForce = queuedForce;
				queued = false;
				queuedForce = false;
				runOnce(nextForce);
			}
		}
	};
	return { schedule(forceReload = false) {
		if (forceReload) pendingForce = true;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			const force = pendingForce;
			pendingForce = false;
			if (running) {
				queued = true;
				if (force) queuedForce = true;
			} else runOnce(force);
		}, 150);
	} };
}
/**
* Watch the root for changes. Uses `fs.watch` recursive (Node 20+).
*
* Watched roots:
*   - `<root>` — authored source and any project-local modules it imports,
*     plus project configuration files, including Wrangler configuration.
*
* Ignored:
*   - The build output directory (`output`, defaults to `<root>/dist`).
*     Critical to break the build → file-change → rebuild loop.
*   - `node_modules/`
*   - Dotfiles and dot-directories (any path segment starting with `.`),
*     with one exception: `.flue/` is allowed through only when it is the
*     selected source directory.
*   - Editor backup/swap suffixes
*/
function createWatcher(options) {
	const { root, sourceRoot, output, envFile, configFiles, onChange } = options;
	const watchers = [];
	const watchesDotFlue = sourceRoot === path$1.join(root, ".flue");
	const ignoredConfigFiles = new Set(configFiles.map((file) => path$1.resolve(file)));
	const outputRelToRoot = path$1.relative(root, output).split(path$1.sep).join("/");
	const isIgnoredPath = (relPath) => {
		const normalized = relPath.replace(/\\/g, "/");
		if (ignoredConfigFiles.has(path$1.resolve(root, relPath))) return true;
		if (watchesDotFlue && (normalized === ".flue" || normalized.startsWith(".flue/"))) return false;
		if (outputRelToRoot && !outputRelToRoot.startsWith("..") && (normalized === outputRelToRoot || normalized.startsWith(`${outputRelToRoot}/`))) return true;
		const parts = normalized.split("/");
		for (const part of parts) {
			if (part === "node_modules") return true;
			if (part.startsWith(".")) return true;
		}
		const base = parts[parts.length - 1] ?? "";
		if (!base) return true;
		if (base.endsWith("~") || base.endsWith(".swp") || base.endsWith(".swx")) return true;
		return false;
	};
	try {
		const w = fs.watch(root, { recursive: true }, (_event, filename) => {
			if (!filename) return;
			const rel = filename.toString();
			if (isIgnoredPath(rel)) return;
			onChange(rel);
		});
		watchers.push(w);
	} catch (err) {
		error(`Failed to watch ${root}: ${err instanceof Error ? err.message : String(err)}`);
	}
	try {
		const envDirectory = path$1.dirname(envFile);
		const envBasename = path$1.basename(envFile);
		const w = fs.watch(envDirectory, (_event, filename) => {
			if (filename?.toString() === envBasename) onChange(envFile);
		});
		watchers.push(w);
	} catch {}
	return { close() {
		for (const w of watchers) try {
			w.close();
		} catch {}
	} };
}
var NodeReloader = class {
	child = null;
	draining = null;
	serverPath;
	root;
	port;
	url;
	constructor(opts) {
		this.root = opts.root;
		this.port = opts.port;
		this.serverPath = path$1.join(opts.output, "server.mjs");
		this.url = `http://localhost:${this.port}`;
	}
	async start() {
		await this.spawnAndWait();
	}
	shouldRebuildOn(_relPath) {
		return true;
	}
	async reload(_buildChanged) {
		await this.killChild();
		await this.spawnAndWait();
	}
	async stop() {
		await this.killChild();
	}
	killSync() {
		for (const child of [this.child, this.draining]) {
			if (!child || child.exitCode !== null || child.signalCode !== null) continue;
			try {
				child.kill("SIGKILL");
			} catch {}
		}
	}
	async spawnAndWait() {
		const child = spawn(process.execPath, [this.serverPath], {
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			],
			cwd: this.root,
			env: {
				...process.env,
				PORT: String(this.port),
				FLUE_MODE: "local"
			}
		});
		this.child = child;
		const pipe = (data) => {
			const text = data.toString().trimEnd();
			for (const line of text.split("\n")) {
				if (!line.trim()) continue;
				if (line.includes("[flue] Server listening") || line.includes("[flue] Agents:") || line.includes("[flue] Mode: local")) continue;
				console.error(formatChildLogLine(line));
			}
		};
		child.stdout?.on("data", pipe);
		child.stderr?.on("data", pipe);
		child.on("exit", (code, signal) => {
			if (this.child === child) {
				this.child = null;
				if (code !== 0 && code !== null) error(`Node server exited unexpectedly (code=${code}, signal=${signal ?? "none"})`);
			}
		});
	}
	async killChild() {
		const child = this.child;
		this.child = null;
		if (!child || child.exitCode !== null || child.signalCode !== null) return;
		this.draining = child;
		await new Promise((resolve) => {
			let timer;
			let resolved = false;
			const done = () => {
				if (!resolved) {
					resolved = true;
					clearTimeout(timer);
					if (this.draining === child) this.draining = null;
					resolve();
				}
			};
			child.once("exit", done);
			try {
				child.kill("SIGTERM");
			} catch {
				done();
				return;
			}
			timer = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					done();
				}
			}, 1e3);
		});
	}
};
function formatChildLogLine(line) {
	const flueStructured = line.match(/^\[flue\]\s+\[([^\]]+)\]\s*(.*)$/);
	if (flueStructured) {
		const code = flueStructured[1]?.replace(/_/g, " ") ?? "error";
		const message = flueStructured[2] ?? "";
		return `${red("flue")}: ${red(code)}: ${message}`;
	}
	const fluePlain = line.match(/^\[flue\]\s+(.*)$/);
	if (fluePlain) return `${blue("flue")}: ${fluePlain[1] ?? ""}`;
	return line;
}
var CloudflareReloader = class {
	server = null;
	root;
	sourceRoot;
	port;
	configPath;
	entryPath;
	url;
	constructor(opts) {
		this.root = opts.root;
		this.sourceRoot = opts.sourceRoot;
		this.port = opts.port;
		const inputDir = viteInputDir(opts.root);
		this.configPath = cloudflareViteConfigPath(opts.root);
		this.entryPath = path$1.join(inputDir, "_entry.ts");
	}
	async start() {
		const { createServer } = await import("vite");
		this.server = await createServer({
			...createCloudflareViteConfig(this.root, this.configPath, [this.entryPath]),
			logLevel: "info",
			server: {
				host: "127.0.0.1",
				port: this.port,
				strictPort: true
			}
		});
		await this.server.listen();
		this.url = this.server.resolvedUrls?.local[0]?.replace(/\/$/, "") ?? `http://127.0.0.1:${this.port}`;
	}
	shouldRebuildOn(relPath) {
		const normalized = relPath.replace(/\\/g, "/");
		if (normalized === "wrangler.jsonc" || normalized === "wrangler.json" || normalized === "wrangler.toml") return true;
		return isSourceStructurePath(this.root, this.sourceRoot, normalized);
	}
	async reload(buildChanged) {
		if (buildChanged) await this.server?.restart();
	}
	async stop() {
		await this.server?.close();
		this.server = null;
	}
};
function isSourceStructurePath(root, sourceRoot, relPath) {
	const prefix = path$1.relative(root, sourceRoot).replace(/\\/g, "/");
	const sourceRelative = prefix ? relPath.startsWith(`${prefix}/`) ? relPath.slice(prefix.length + 1) : null : relPath;
	if (sourceRelative === null) return false;
	if (sourceRelative.startsWith("agents/") || sourceRelative.startsWith("workflows/") || sourceRelative.startsWith("channels/")) return true;
	return /^(?:app|cloudflare)\.(?:ts|mts|js|mjs)$/.test(sourceRelative);
}
function pickExampleAgentName(sourceRoot) {
	return discoverAgents(sourceRoot)[0]?.name ?? null;
}
//#endregion
//#region bin/_blueprints.generated.ts
const BLUEPRINTS = [
	{
		slug: "discord",
		kind: "channel",
		version: 1,
		website: "https://discord.com",
		aliases: []
	},
	{
		slug: "github",
		kind: "channel",
		version: 1,
		website: "https://github.com",
		aliases: []
	},
	{
		slug: "google-chat",
		kind: "channel",
		version: 1,
		website: "https://developers.google.com/workspace/chat",
		aliases: []
	},
	{
		slug: "intercom",
		kind: "channel",
		version: 1,
		website: "https://developers.intercom.com",
		aliases: []
	},
	{
		slug: "linear",
		kind: "channel",
		version: 1,
		website: "https://linear.app/developers",
		aliases: []
	},
	{
		slug: "messenger",
		kind: "channel",
		version: 1,
		website: "https://developers.facebook.com/docs/messenger-platform",
		aliases: []
	},
	{
		slug: "notion",
		kind: "channel",
		version: 1,
		website: "https://developers.notion.com",
		aliases: []
	},
	{
		slug: "resend",
		kind: "channel",
		version: 1,
		website: "https://resend.com",
		aliases: []
	},
	{
		slug: "salesforce-marketing-cloud",
		kind: "channel",
		version: 1,
		website: "https://developer.salesforce.com/docs/marketing/marketing-cloud/guide/ens.html",
		aliases: []
	},
	{
		slug: "shopify",
		kind: "channel",
		version: 1,
		website: "https://shopify.dev",
		aliases: []
	},
	{
		slug: "slack",
		kind: "channel",
		version: 1,
		website: "https://slack.com",
		aliases: []
	},
	{
		slug: "stripe",
		kind: "channel",
		version: 1,
		website: "https://stripe.com",
		aliases: []
	},
	{
		slug: "teams",
		kind: "channel",
		version: 1,
		website: "https://www.microsoft.com/microsoft-teams",
		aliases: []
	},
	{
		slug: "telegram",
		kind: "channel",
		version: 1,
		website: "https://core.telegram.org/bots/api",
		aliases: []
	},
	{
		slug: "twilio",
		kind: "channel",
		version: 1,
		website: "https://www.twilio.com/docs/messaging",
		aliases: []
	},
	{
		slug: "whatsapp",
		kind: "channel",
		version: 1,
		website: "https://developers.facebook.com/docs/whatsapp/cloud-api",
		aliases: []
	},
	{
		slug: "zendesk",
		kind: "channel",
		version: 1,
		website: "https://developer.zendesk.com",
		aliases: []
	},
	{
		slug: "libsql",
		kind: "database",
		version: 1,
		website: "https://github.com/tursodatabase/libsql",
		aliases: []
	},
	{
		slug: "mongodb",
		kind: "database",
		version: 1,
		website: "https://www.mongodb.com",
		aliases: []
	},
	{
		slug: "mysql",
		kind: "database",
		version: 1,
		website: "https://www.mysql.com",
		aliases: []
	},
	{
		slug: "postgres",
		kind: "database",
		version: 1,
		website: "https://www.postgresql.org",
		aliases: []
	},
	{
		slug: "redis",
		kind: "database",
		version: 1,
		website: "https://redis.io",
		aliases: []
	},
	{
		slug: "supabase",
		kind: "database",
		version: 1,
		website: "https://supabase.com",
		aliases: []
	},
	{
		slug: "turso",
		kind: "database",
		version: 1,
		website: "https://turso.tech",
		aliases: []
	},
	{
		slug: "valkey",
		kind: "database",
		version: 1,
		website: "https://valkey.io",
		aliases: []
	},
	{
		slug: "boxd",
		kind: "sandbox",
		version: 1,
		website: "https://boxd.sh",
		aliases: ["@boxd-sh/sdk"]
	},
	{
		slug: "cloudflare-shell",
		kind: "sandbox",
		version: 1,
		website: "https://developers.cloudflare.com/workers/runtime-apis/bindings/worker-loader/",
		aliases: ["@cloudflare/shell"]
	},
	{
		slug: "cloudflare",
		kind: "sandbox",
		version: 1,
		website: "https://developers.cloudflare.com/sandbox",
		aliases: ["@cloudflare/sandbox"]
	},
	{
		slug: "daytona",
		kind: "sandbox",
		version: 1,
		website: "https://daytona.io",
		aliases: ["@daytona/sdk"]
	},
	{
		slug: "e2b",
		kind: "sandbox",
		version: 1,
		website: "https://e2b.dev",
		aliases: []
	},
	{
		slug: "exedev",
		kind: "sandbox",
		version: 1,
		website: "https://exe.dev",
		aliases: ["exe"]
	},
	{
		slug: "islo",
		kind: "sandbox",
		version: 1,
		website: "https://islo.dev",
		aliases: []
	},
	{
		slug: "mirage",
		kind: "sandbox",
		version: 1,
		website: "https://docs.mirage.strukto.ai",
		aliases: ["@struktoai/mirage-node", "@struktoai/mirage-browser"]
	},
	{
		slug: "modal",
		kind: "sandbox",
		version: 1,
		website: "https://modal.com",
		aliases: []
	},
	{
		slug: "vercel",
		kind: "sandbox",
		version: 1,
		website: "https://vercel.com/sandbox",
		aliases: ["@vercel/sandbox"]
	},
	{
		slug: "braintrust",
		kind: "tooling",
		version: 2,
		website: "https://www.braintrust.dev",
		aliases: []
	},
	{
		slug: "sentry",
		kind: "tooling",
		version: 2,
		website: "https://sentry.io",
		aliases: []
	}
];
const KIND_ROOTS = [
	{
		kind: "channel",
		version: 1
	},
	{
		kind: "database",
		version: 1
	},
	{
		kind: "sandbox",
		version: 1
	},
	{
		kind: "tooling",
		version: 2
	}
];
//#endregion
//#region bin/flue.ts
function loadCliEnvironment(args) {
	try {
		const cwd = process.cwd();
		const searchFrom = args.explicitRoot ?? cwd;
		const configPath = args.configFile !== void 0 ? resolveConfigPath({
			cwd,
			configFile: args.configFile
		}) : resolveConfigPath({
			cwd: searchFrom,
			configFile: void 0
		});
		const baseDir = configPath ? path.dirname(configPath) : searchFrom;
		const envLoader = createEnvLoader(selectEnvFile(args.envFile, baseDir));
		envLoader.apply();
		return envLoader;
	} catch (err) {
		error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
/** Resolve CLI flags, config file values, and defaults into one config. */
async function resolveCliConfig(args) {
	const inline = {};
	if (args.target) inline.target = args.target;
	if (args.explicitRoot) inline.root = args.explicitRoot;
	if (args.explicitOutput) inline.output = args.explicitOutput;
	try {
		const { flueConfig, configPath } = await resolveConfig({
			cwd: process.cwd(),
			searchFrom: args.explicitRoot ?? process.cwd(),
			configFile: args.configFile,
			inline
		});
		return {
			cfg: flueConfig,
			configPath
		};
	} catch (err) {
		error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
async function resolveApplicationCommand(args) {
	const envLoader = loadCliEnvironment(args);
	const { cfg, configPath } = await resolveCliConfig(args);
	return {
		cfg,
		envLoader,
		configPath
	};
}
function printUsage(log = console.error) {
	log(`Usage:
  flue dev   [--target <node|cloudflare>] [--root <path>] [--output <path>] [--config <path>] [--port <number>] [--env <path>]
  flue run     <workflow> [--target node] [--payload <json>] [--root <path>] [--output <path>] [--config <path>] [--env <path>]
  flue connect <agent> <instance-id> [--target node] [--root <path>] [--output <path>] [--config <path>] [--env <path>]
  flue build   [--target <node|cloudflare>] [--root <path>] [--output <path>] [--config <path>] [--env <path>]
  flue init  --target <node|cloudflare> [--root <path>] [--force]
  flue add   [<kind> <name|url>] [--print]
  flue update <kind> <name|url> [--print]
  flue docs  [read <path> | search <query>]
  flue logs  <workflowRunId> [--server <url>] [--header 'Name: value'] [--follow|-f|--no-follow] [--since <offset>] [--types a,b,c] [--limit <n>] [--format pretty|ndjson]

Commands:
  dev    Long-running watch-mode dev server. Rebuilds and reloads on file changes.
  run      One-shot build + invoke a workflow (production-style; use for CI / scripted runs).
  connect  Build + open an interactive local connection to an agent instance.
  build    Build a deployable artifact to ./dist (production deploys).
  init   Scaffold a starter flue.config.ts in the target directory.
  add    Fetch a blueprint implementation guide for an AI coding agent to follow.
  update Fetch an updated blueprint implementation guide for an AI coding agent to follow.
  docs   Browse the Flue docs. No args lists pages; \`read\` prints a page as markdown; \`search\` prints JSON results.
  logs   Tail or replay workflow run events from a running Flue server. Read-only — does not invoke work.

Flags:
  --root <path>        Project root. Default: current working directory.
  --output <path>      Where the build artifacts are written. Default: <root>/dist.
  --config <path>      Path to a flue.config.{ts,mts,mjs,js,cjs,cts} file (relative to cwd).
                       Default: search the root dir (or cwd) for \`flue.config.*\`.
                       CLI flags always override values set in the config file.
  --port <number>      Port for the dev server. Default: ${DEFAULT_DEV_PORT}\n  --env <path>         Select one alternate .env-format file for build/dev/run/connect before config loads.
                       Without --env, these commands load <project>/.env when present. Shell values win.
  --print              (flue add/update) Print the raw blueprint Markdown to stdout regardless of whether the caller is an agent.
  --force              (flue init) Overwrite an existing flue.config.* in the target directory.

Examples:
  flue dev --target node
  flue dev --target cloudflare --port 8787
  flue run hello --target node
  flue run hello --target node --payload '{"name": "World"}' --env .env.staging
  flue connect assistant thread-1 --target node
  flue build --target node
  flue build --target cloudflare --root ./my-app
  flue build --target node --output ./build
  flue init --target node
  flue add
  flue add sandbox daytona | claude
  flue add channel slack | codex
  flue add sandbox https://e2b.dev | claude
  flue add channel https://developers.notion.com/reference/webhooks | codex
  flue update channel slack | claude
  flue docs
  flue docs read guide/sandboxes
  flue docs search "durable execution"
  flue logs run_01H...                              # tail a workflow run
  flue logs run_01H... --no-follow                  # replay a workflow run
  flue logs run_01H... --types tool,log,run_end --format ndjson

Note: set the model in \`createAgent(() => ({ model: "provider-id/model-id" }))\` or per-call \`{ model: ... }\` on prompt/skill/task.`);
}
const SHARED_PARSE_OPTIONS = {
	payload: { type: "string" },
	target: { type: "string" },
	root: { type: "string" },
	output: { type: "string" },
	config: { type: "string" },
	port: { type: "string" },
	env: {
		type: "string",
		multiple: true
	}
};
/** Every flag `parseFlags` knows how to parse, across all commands that use it. */
const SHARED_FLAGS = new Set(Object.keys(SHARED_PARSE_OPTIONS).map((name) => `--${name}`));
function fail(message, usage = false) {
	console.error(message);
	if (usage) printUsage();
	process.exit(1);
}
function parseCommandOptions(command, args, options, allowed, known = allowed, allowNegative = false) {
	const parsed = parseArgs({
		args,
		options,
		allowPositionals: true,
		allowNegative,
		strict: false,
		tokens: true
	});
	for (const token of (parsed.tokens ?? []).filter((token) => token.kind === "option")) {
		const optionName = token.rawName.startsWith("--no-") ? token.rawName.slice(5) : token.name;
		if (!known.has(token.rawName)) fail(`Unknown flag for \`flue ${command}\`: ${token.rawName}`, true);
		if (!allowed.has(token.rawName)) {
			const hint = command === "connect" && token.rawName === "--payload" ? "; enter prompts after connecting" : "";
			fail(`\`flue ${command}\` does not accept ${token.rawName}${hint}.`);
		}
		if (options[optionName]?.type === "string" && token.inlineValue === false && token.value !== void 0) {
			const separator = token.value.indexOf("=");
			const valueName = separator === -1 ? token.value : token.value.slice(0, separator);
			if (known.has(valueName)) fail(`Missing value for ${token.rawName}`);
		}
		if (options[optionName]?.type === "boolean" && token.value !== void 0) fail(`${token.rawName} does not accept a value`);
	}
	return {
		positionals: parsed.positionals,
		values: parsed.values
	};
}
function stringFlag(values, name, missingMessage) {
	const value = values[name];
	if (value === void 0) return void 0;
	if (typeof value !== "string" || value.length === 0) fail(missingMessage);
	return value;
}
function stringListFlag(values, name, missingMessage) {
	const value = values[name];
	const valuesList = value === void 0 ? [] : Array.isArray(value) ? value : [value];
	const strings = [];
	for (const item of valuesList) {
		if (typeof item !== "string" || item.length === 0) fail(missingMessage);
		strings.push(item);
	}
	return strings;
}
function booleanFlag(values, name, flag) {
	const value = values[name];
	if (value === void 0) return false;
	if (value !== true) fail(`${flag} does not accept a value`);
	return true;
}
function targetFlag(value) {
	if (value !== void 0 && value !== "node" && value !== "cloudflare") fail(`Invalid target: "${value}". Supported targets: node, cloudflare`);
	return value;
}
function parseFlags(command, args, allowed) {
	const { positionals, values } = parseCommandOptions(command, args, SHARED_PARSE_OPTIONS, allowed, SHARED_FLAGS);
	const envFiles = stringListFlag(values, "env", "Missing value for --env");
	if (envFiles.length > 1) fail("`--env` accepts one file. Combine values into one file or provide shell overrides.");
	const portStr = stringFlag(values, "port", "Invalid value for --port");
	let port = 0;
	if (portStr !== void 0) {
		port = parseInt(portStr, 10);
		if (Number.isNaN(port)) fail("Invalid value for --port");
	}
	return {
		positionals,
		target: targetFlag(stringFlag(values, "target", "Missing value for --target")),
		explicitRoot: pathFlag(values, "root", "Missing value for --root"),
		explicitOutput: pathFlag(values, "output", "Missing value for --output"),
		configFile: stringFlag(values, "config", "Missing value for --config"),
		payload: stringFlag(values, "payload", "Missing value for --payload") ?? "{}",
		port,
		envFile: envFiles[0]
	};
}
function pathFlag(values, name, missingMessage) {
	const value = stringFlag(values, name, missingMessage);
	return value ? path.resolve(value) : void 0;
}
function shellQuote(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
function printCloudflareRunUnsupported(workflow, payload) {
	console.error(`\`flue run --target cloudflare\` is not supported.

\`flue run\` is a one-shot Node.js invoker; Cloudflare builds need a Workers runtime.

For local development of a Cloudflare target, use \`flue dev\`:

  flue dev --target cloudflare

Then in another terminal:

  curl http://localhost:${DEFAULT_DEV_PORT}/workflows/${workflow} \\\n    -H "Content-Type: application/json" \\
    -d ${shellQuote(payload)}`);
	process.exit(1);
}
function printCloudflareConnectUnsupported() {
	console.error("`flue connect --target cloudflare` is not supported.\n\n`flue connect` currently starts a local Node.js process; Cloudflare connections require a Workers runtime.");
	process.exit(1);
}
function parseBlueprintCommandArgs(command, rest) {
	const { positionals, values } = parseCommandOptions(command, rest, { print: { type: "boolean" } }, new Set(["--print"]));
	const print = booleanFlag(values, "print", "--print");
	if (command === "add" && positionals.length === 0) return {
		command,
		kind: "",
		target: "",
		print
	};
	if (positionals.length < 2) {
		console.error(`Missing blueprint ${positionals.length === 0 ? "kind and name or URL" : "name or URL"}.\n\nUsage:\n  flue ${command} <kind> <name|url> [--print]`);
		process.exit(1);
	}
	const extra = positionals[2];
	if (extra !== void 0) {
		console.error(`Unexpected extra argument for \`flue ${command}\`: ${extra}`);
		printUsage();
		process.exit(1);
	}
	return {
		command,
		kind: positionals[0] ?? "",
		target: positionals[1] ?? "",
		print
	};
}
function parseDocsArgs(rest) {
	const [action, ...values] = rest;
	if (action === void 0) return {
		command: "docs",
		action: "list",
		value: ""
	};
	if (action === "read") {
		const value = values[0];
		if (!value) {
			console.error("Missing docs page path.\n\nUsage:\n  flue docs read <path>");
			process.exit(1);
		}
		const extra = values[1];
		if (extra !== void 0) {
			console.error(`Unexpected extra argument for \`flue docs read\`: ${extra}`);
			process.exit(1);
		}
		return {
			command: "docs",
			action: "read",
			value
		};
	}
	if (action === "search") {
		const value = values.join(" ").trim();
		if (!value) {
			console.error("Missing search query.\n\nUsage:\n  flue docs search <query>");
			process.exit(1);
		}
		return {
			command: "docs",
			action: "search",
			value
		};
	}
	console.error(`Unknown \`flue docs\` subcommand: ${action}\n\nUsage:
  flue docs                  List all documentation pages
  flue docs read <path>      Print a documentation page as markdown
  flue docs search <query>   Search the documentation (JSON results)
` + (action.includes("/") ? `\nDid you mean \`flue docs read ${action}\`?\n` : ""));
	process.exit(1);
}
function parseLogsHeader(value, headers) {
	if (!value) {
		console.error("Missing value for --header");
		process.exit(1);
	}
	const separator = value.indexOf(":");
	if (separator === -1) {
		console.error("Invalid value for --header (expected \"Name: value\")");
		process.exit(1);
	}
	const name = value.slice(0, separator).trim();
	const headerValue = value.slice(separator + 1).trim();
	if (name.toLowerCase() === "accept") {
		console.error(`Cannot set reserved \`flue logs\` header: ${name}`);
		process.exit(1);
	}
	try {
		if (headers.has(name)) {
			console.error(`Duplicate \`flue logs\` header: ${name}`);
			process.exit(1);
		}
		headers.set(name, headerValue);
	} catch {
		console.error("Invalid value for --header (expected \"Name: value\")");
		process.exit(1);
	}
}
function parseLogsArgs(rest) {
	const logsFlags = new Set([
		"--server",
		"--header",
		"--follow",
		"-f",
		"--no-follow",
		"--since",
		"--types",
		"--limit",
		"--format"
	]);
	const { positionals, values } = parseCommandOptions("logs", rest, {
		server: { type: "string" },
		header: {
			type: "string",
			multiple: true
		},
		follow: {
			type: "boolean",
			short: "f"
		},
		since: { type: "string" },
		types: { type: "string" },
		limit: { type: "string" },
		format: { type: "string" }
	}, logsFlags, logsFlags, true);
	const server = stringFlag(values, "server", "Missing value for --server") ?? `http://127.0.0.1:3583`;
	const headers = new Headers();
	const follow = values.follow;
	if (follow !== void 0 && typeof follow !== "boolean") fail("--follow does not accept a value");
	const since = stringFlag(values, "since", "Missing value for --since");
	let types;
	let limit;
	let format = "pretty";
	for (const header of stringListFlag(values, "header", "Missing value for --header")) parseLogsHeader(header, headers);
	const typesValue = stringFlag(values, "types", "Missing value for --types");
	if (typesValue !== void 0) {
		const parts = typesValue.split(",").map((t) => t.trim()).filter(Boolean);
		if (parts.length > 0) types = new Set(parts);
	}
	const limitValue = stringFlag(values, "limit", "Invalid value for --limit (expected a positive integer)");
	if (limitValue !== void 0) {
		limit = Number.parseInt(limitValue, 10);
		if (!Number.isFinite(limit) || limit <= 0) fail("Invalid value for --limit (expected a positive integer)");
	}
	const formatValue = stringFlag(values, "format", "Missing value for --format");
	if (formatValue !== void 0) {
		if (formatValue !== "pretty" && formatValue !== "ndjson") fail(`Invalid value for --format: "${formatValue}". Allowed: pretty, ndjson`);
		format = formatValue;
	}
	if (positionals.length < 1) fail("Missing required argument for `flue logs`: <runId>", true);
	if (positionals.length > 1) fail(`Unexpected extra arguments for \`flue logs\`: ${positionals.slice(1).join(" ")}`, true);
	const runId = positionals[0];
	if (!runId) fail("Missing required argument for `flue logs`: <runId>", true);
	return {
		command: "logs",
		runId,
		server,
		headers: Object.fromEntries(headers),
		follow,
		since,
		types,
		limit,
		format
	};
}
function parseInitArgs(rest) {
	const { positionals, values } = parseCommandOptions("init", rest, {
		target: { type: "string" },
		root: { type: "string" },
		force: { type: "boolean" }
	}, new Set([
		"--target",
		"--root",
		"--force"
	]));
	const target = targetFlag(stringFlag(values, "target", "Missing value for --target"));
	for (const positional of positionals) fail(`Unexpected argument for \`flue init\`: ${positional}`, true);
	if (!target) fail("Missing required --target flag for init command.", true);
	return {
		command: "init",
		target,
		explicitRoot: pathFlag(values, "root", "Missing value for --root"),
		force: booleanFlag(values, "force", "--force")
	};
}
function parseArgs$1(argv) {
	const [command, ...rest] = argv;
	if (command === "--help" || command === "-h" || command === "help") {
		printUsage(console.log);
		process.exit(0);
	}
	if (command === "--version" || command === "-v") {
		const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
		console.log(pkg.version);
		process.exit(0);
	}
	if (command === "add" || command === "update") return parseBlueprintCommandArgs(command, rest);
	if (command === "docs") return parseDocsArgs(rest);
	if (command === "init") return parseInitArgs(rest);
	if (command === "logs") return parseLogsArgs(rest);
	if (command === "build") {
		const flags = parseFlags("build", rest, new Set([
			"--target",
			"--root",
			"--output",
			"--config",
			"--env"
		]));
		if (flags.positionals.length > 0) {
			console.error(`Unexpected argument for \`flue build\`: ${flags.positionals[0]}`);
			printUsage();
			process.exit(1);
		}
		return {
			command: "build",
			target: flags.target,
			explicitRoot: flags.explicitRoot,
			explicitOutput: flags.explicitOutput,
			configFile: flags.configFile,
			envFile: flags.envFile
		};
	}
	if (command === "dev") {
		const flags = parseFlags("dev", rest, new Set([
			"--target",
			"--root",
			"--output",
			"--config",
			"--port",
			"--env"
		]));
		if (flags.positionals.length > 0) {
			console.error(`Unexpected argument for \`flue dev\`: ${flags.positionals[0]}`);
			printUsage();
			process.exit(1);
		}
		return {
			command: "dev",
			target: flags.target,
			explicitRoot: flags.explicitRoot,
			explicitOutput: flags.explicitOutput,
			configFile: flags.configFile,
			port: flags.port,
			envFile: flags.envFile
		};
	}
	if (command === "connect") {
		const flags = parseFlags("connect", rest, new Set([
			"--target",
			"--root",
			"--output",
			"--config",
			"--env"
		]));
		const [agent, instanceId, ...extra] = flags.positionals;
		if (!agent || !instanceId) {
			console.error("Missing agent name or instance id for connect command.");
			printUsage();
			process.exit(1);
		}
		if (extra.length > 0) {
			console.error(`Unexpected extra arguments for \`flue connect\`: ${extra.join(" ")}`);
			printUsage();
			process.exit(1);
		}
		if (flags.target === "cloudflare") printCloudflareConnectUnsupported();
		return {
			command: "connect",
			agent,
			instanceId,
			target: flags.target,
			explicitRoot: flags.explicitRoot,
			explicitOutput: flags.explicitOutput,
			configFile: flags.configFile,
			envFile: flags.envFile
		};
	}
	if (command === "run") {
		const flags = parseFlags("run", rest, new Set([
			"--target",
			"--payload",
			"--root",
			"--output",
			"--config",
			"--env"
		]));
		const [workflow, ...extra] = flags.positionals;
		if (!workflow) {
			console.error("Missing workflow name for run command.");
			printUsage();
			process.exit(1);
		}
		if (extra.length > 0) {
			console.error(`Unexpected extra arguments for \`flue run\`: ${extra.join(" ")}`);
			printUsage();
			process.exit(1);
		}
		if (flags.target === "cloudflare") printCloudflareRunUnsupported(workflow, flags.payload);
		try {
			JSON.parse(flags.payload);
		} catch {
			console.error(`Invalid JSON for --payload: ${flags.payload}`);
			process.exit(1);
		}
		return {
			command: "run",
			workflow,
			target: flags.target,
			payload: flags.payload,
			explicitRoot: flags.explicitRoot,
			explicitOutput: flags.explicitOutput,
			configFile: flags.configFile,
			envFile: flags.envFile
		};
	}
	printUsage();
	process.exit(1);
}
let textBuffer = "";
let thinkingBuffer = "";
function flushTextBuffer() {
	if (textBuffer) {
		for (const line of textBuffer.split("\n")) if (line) console.error(`  ${line}`);
		textBuffer = "";
	}
}
function flushThinkingBuffer() {
	if (thinkingBuffer) {
		for (const line of thinkingBuffer.split("\n")) if (line) console.error(`\x1b[2m  ${line}\x1b[0m`);
		thinkingBuffer = "";
	}
}
function flushBuffers() {
	flushTextBuffer();
	flushThinkingBuffer();
}
function logEvent(event) {
	switch (event.type) {
		case "text_delta": {
			flushThinkingBuffer();
			const lines = (textBuffer + (event.text ?? "")).split("\n");
			textBuffer = lines.pop() ?? "";
			for (const line of lines) console.error(`  ${line}`);
			break;
		}
		case "thinking_start":
			flushTextBuffer();
			console.error(dim("thinking"));
			break;
		case "thinking_delta": {
			flushTextBuffer();
			const lines = (thinkingBuffer + (event.delta ?? "")).split("\n");
			thinkingBuffer = lines.pop() ?? "";
			for (const line of lines) if (line) console.error(`\x1b[2m  ${line}\x1b[0m`);
			break;
		}
		case "thinking_end":
			flushThinkingBuffer();
			break;
		case "tool_start": {
			flushBuffers();
			let toolDetail = event.toolName;
			if (event.args) {
				if (event.toolName === "bash" && event.args.command) toolDetail += `  $ ${event.args.command.length > 120 ? `${event.args.command.slice(0, 120)}...` : event.args.command}`;
				else if (event.toolName === "read" && event.args.path) toolDetail += `  ${event.args.path}`;
				else if (event.toolName === "write" && event.args.path) toolDetail += `  ${event.args.path}`;
				else if (event.toolName === "edit" && event.args.path) toolDetail += `  ${event.args.path}`;
				else if (event.toolName === "grep" && event.args.pattern) toolDetail += `  ${event.args.pattern}`;
				else if (event.toolName === "glob" && event.args.pattern) toolDetail += `  ${event.args.pattern}`;
			}
			console.error(`${dim("tool")} ${toolDetail}`);
			break;
		}
		case "tool": {
			const status = event.isError ? "error" : "done";
			let resultPreview = "";
			if (event.result?.content?.[0]?.text) {
				const text = event.result.content[0].text;
				if (text.length > 200) resultPreview = `  (${text.length} chars)`;
				else if (event.isError) resultPreview = `  ${text}`;
			}
			console.error(`${dim(`tool ${status}`)} ${event.toolName}${resultPreview}`);
			break;
		}
		case "turn_start":
		case "turn_messages": break;
		case "turn":
			flushBuffers();
			break;
		case "compaction_start":
			flushBuffers();
			console.error(dim(`compaction start reason=${event.reason} tokens=${event.estimatedTokens}`));
			break;
		case "compaction":
			console.error(dim(`compaction done messages ${event.messagesBefore} → ${event.messagesAfter}`));
			break;
		case "log":
			flushBuffers();
			console.error(`${dim(event.level ?? "info")} ${event.message ?? ""}`);
			break;
		case "idle":
			flushBuffers();
			break;
		case "error":
			flushBuffers();
			error(`[${event.error?.type ?? "unknown"}] ${event.error?.message ?? ""}`);
			if (event.error?.details) {
				for (const line of String(event.error.details).split("\n")) if (line) console.error(`  ${line}`);
			}
			if (event.error?.dev) {
				for (const line of String(event.error.dev).split("\n")) if (line) console.error(`  ${line}`);
			}
			break;
		case "run_start":
		case "run_end": break;
		case "operation_start":
		case "operation": break;
	}
}
let localProcess;
function startLocalProcess(serverPath, target, name, id, cwd) {
	const child = spawn(process.execPath, [serverPath], {
		stdio: [
			"ignore",
			"pipe",
			"pipe",
			"ipc"
		],
		cwd,
		env: {
			...process.env,
			FLUE_MODE: "local",
			FLUE_INTERNAL_CLI_IPC: "1",
			FLUE_CLI_TARGET: target,
			FLUE_CLI_NAME: name,
			...id === void 0 ? {} : { FLUE_CLI_ID: id }
		}
	});
	const pipeOutput = (data) => {
		for (const line of data.toString().trimEnd().split("\n")) if (line.trim()) console.error(dim(line));
	};
	child.stdout?.on("data", pipeOutput);
	child.stderr?.on("data", pipeOutput);
	localProcess = child;
	return child;
}
function stopLocalProcess() {
	if (localProcess && !localProcess.killed) localProcess.kill("SIGTERM");
	localProcess = void 0;
}
function waitForLocalReady(child, expected) {
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => {
			cleanup();
			child.kill("SIGTERM");
			reject(/* @__PURE__ */ new Error("Local execution process did not become ready within 60 seconds."));
		}, 6e4);
		const onMessage = (raw) => {
			const message = raw;
			if (message.type === "error") {
				cleanup();
				reject(new Error(formatLocalError(message)));
				return;
			}
			if (message.type === "ready" && expected(message)) {
				cleanup();
				resolve();
			}
		};
		const onExit = (code) => {
			cleanup();
			reject(/* @__PURE__ */ new Error(`Local execution process exited before becoming ready${code === null ? "" : ` (code ${code})`}.`));
		};
		const cleanup = () => {
			clearTimeout(timeout);
			child.off("message", onMessage);
			child.off("exit", onExit);
		};
		child.on("message", onMessage);
		child.once("exit", onExit);
	});
}
function formatLocalError(message) {
	const error = message.error;
	if (!error) return "Unknown local execution error.";
	const messageText = error.message ?? "Unknown error";
	const lines = [`[${error.type ?? "unknown"}] ${messageText}`];
	if (error.details && error.details !== messageText) lines.push(error.details);
	if (error.dev && error.dev !== messageText && error.dev !== error.details) lines.push(error.dev);
	return lines.join("\n");
}
function sendLocalRequest(child, message, onStarted) {
	return new Promise((resolve, reject) => {
		const requestId = message.requestId;
		const onMessage = (raw) => {
			const incoming = raw;
			if (incoming.requestId !== requestId) return;
			if (incoming.type === "started") {
				onStarted?.(incoming);
				return;
			}
			if (incoming.type === "event") {
				logEvent(incoming.event);
				return;
			}
			if (incoming.type === "result") {
				cleanup();
				flushBuffers();
				resolve(incoming.result);
				return;
			}
			if (incoming.type === "error") {
				cleanup();
				flushBuffers();
				reject(new Error(formatLocalError(incoming)));
			}
		};
		const onExit = (code) => {
			cleanup();
			reject(/* @__PURE__ */ new Error(`Local execution process exited before returning a result${code === null ? "" : ` (code ${code})`}.`));
		};
		const cleanup = () => {
			child.off("message", onMessage);
			child.off("exit", onExit);
		};
		child.on("message", onMessage);
		child.once("exit", onExit);
		child.send?.(message);
	});
}
async function buildCommand(args) {
	const { cfg, configPath, envLoader } = await resolveApplicationCommand(args);
	try {
		await build({
			root: cfg.root,
			sourceRoot: cfg.sourceRoot,
			output: cfg.output,
			target: cfg.target,
			configFile: configPath,
			envFile: fs.existsSync(envLoader.file) ? envLoader.file : void 0
		});
	} catch (err) {
		error(`Build failed: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
}
const INTERNAL_DEV_SESSION = "FLUE_INTERNAL_DEV_SESSION";
const INTERNAL_DEV_READY = "ready";
function devConfigFiles(args) {
	const cwd = process.cwd();
	return resolveConfigCandidates({
		cwd,
		searchFrom: args.explicitRoot ?? cwd,
		configFile: args.configFile
	});
}
async function devCommand(args) {
	const { cfg, envLoader, configPath } = await resolveApplicationCommand(args);
	try {
		await dev({
			root: cfg.root,
			sourceRoot: cfg.sourceRoot,
			output: cfg.output,
			target: cfg.target,
			devMode: resolveDevMode(cfg.target),
			port: args.port || void 0,
			envFile: envLoader.file,
			envLoader,
			configFiles: devConfigFiles(args),
			configFile: configPath,
			onReady: () => process.send?.(INTERNAL_DEV_READY)
		});
	} catch (err) {
		error(`Dev server failed: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
}
function resolveDevMode(target) {
	if (target === "cloudflare") return "cloudflare-vite";
	if (target === "node") return "node-like";
	return target.build.bundle === "vite-cloudflare" ? "cloudflare-vite" : "node-like";
}
function targetName(target) {
	return typeof target === "string" ? target : target.name;
}
function readConfigFileState(file) {
	try {
		const stat = fs.statSync(file);
		return `${stat.mtimeMs}:${stat.size}`;
	} catch {
		return;
	}
}
function superviseDevCommand(args) {
	const configFiles = devConfigFiles(args);
	const configFilesByDirectory = /* @__PURE__ */ new Map();
	const configFileStates = new Map(configFiles.map((file) => [file, readConfigFileState(file)]));
	for (const file of configFiles) {
		const directory = path.dirname(file);
		const basenames = configFilesByDirectory.get(directory) ?? /* @__PURE__ */ new Set();
		basenames.add(path.basename(file));
		configFilesByDirectory.set(directory, basenames);
	}
	const watchers = [];
	let child;
	let restartTimer;
	let restartRequested = false;
	let replacementSession = false;
	let sessionReady = false;
	let shuttingDown = false;
	const closeWatchers = () => {
		for (const watcher of watchers.splice(0)) watcher.close();
	};
	const exit = (code) => {
		closeWatchers();
		process.exit(code);
	};
	const startSession = (replacement) => {
		const cliPath = process.argv[1];
		if (!cliPath) return exit(1);
		restartRequested = false;
		replacementSession = replacement;
		sessionReady = false;
		child = spawn(process.execPath, [cliPath, ...process.argv.slice(2)], {
			stdio: [
				"inherit",
				"inherit",
				"inherit",
				"ipc"
			],
			env: {
				...process.env,
				[INTERNAL_DEV_SESSION]: "1"
			}
		});
		const session = child;
		session.on("message", (message) => {
			if (message === INTERNAL_DEV_READY) sessionReady = true;
		});
		session.once("exit", (code, signal) => {
			if (child !== session) return;
			child = void 0;
			if (shuttingDown) exit(signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : code ?? 1);
			if (restartRequested) {
				if (!restartTimer) startSession(true);
				return;
			}
			if (replacementSession && !sessionReady) {
				error("Dev server restart failed. Waiting for a configuration change...");
				return;
			}
			exit(code ?? 1);
		});
	};
	const restart = (file) => {
		for (const configFile of configFiles) configFileStates.set(configFile, readConfigFileState(configFile));
		console.error(`${dim("config")} ${file} changed; restarting`);
		restartRequested = true;
		if (restartTimer) clearTimeout(restartTimer);
		restartTimer = setTimeout(() => {
			restartTimer = void 0;
			if (!child) startSession(true);
		}, 150);
		child?.kill("SIGTERM");
	};
	try {
		for (const [directory, basenames] of configFilesByDirectory) {
			const watcher = fs.watch(directory, (_event, filename) => {
				const basename = filename?.toString();
				if (basename !== void 0) {
					if (!basenames.has(basename)) return;
					restart(path.join(directory, basename));
					return;
				}
				for (const configFile of configFiles) if (configFileStates.get(configFile) !== readConfigFileState(configFile)) {
					restart(configFile);
					return;
				}
			});
			watcher.on("error", (err) => {
				error(`Config watcher failed: ${err instanceof Error ? err.message : String(err)}`);
				exit(1);
			});
			watchers.push(watcher);
		}
	} catch (err) {
		error(`Config watcher failed: ${err instanceof Error ? err.message : String(err)}`);
		exit(1);
	}
	const shutdown = (signal) => {
		if (shuttingDown) return;
		shuttingDown = true;
		if (restartTimer) clearTimeout(restartTimer);
		closeWatchers();
		if (!child) return exit(signal === "SIGINT" ? 130 : 143);
		child.kill(signal);
	};
	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));
	process.on("exit", () => child?.kill("SIGKILL"));
	startSession(false);
}
function displayPath(root, filePath) {
	const relative = path.relative(root, filePath);
	return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : filePath;
}
async function buildLocalTarget(args) {
	const { cfg, configPath, envLoader } = await resolveApplicationCommand(args);
	const envFile = fs.existsSync(envLoader.file) ? envLoader.file : void 0;
	if (resolveDevMode(cfg.target) === "cloudflare-vite") return {
		cfg,
		configPath,
		envFile,
		serverPath: void 0
	};
	try {
		await build({
			root: cfg.root,
			sourceRoot: cfg.sourceRoot,
			output: cfg.output,
			target: cfg.target,
			log: "silent",
			configFile: configPath,
			envFile
		});
	} catch (err) {
		error(`Build failed: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
	return {
		cfg,
		configPath,
		envFile,
		serverPath: path.join(cfg.output, "server.mjs")
	};
}
async function run(args) {
	const built = await buildLocalTarget(args);
	if (resolveDevMode(built.cfg.target) === "cloudflare-vite") printCloudflareRunUnsupported(args.workflow, args.payload);
	if (!built.serverPath) throw new Error("[flue] Node local workflow build did not produce an executable artifact.");
	brandRows("flue run", [
		["workflow", args.workflow],
		["target", targetName(built.cfg.target)],
		["config", built.configPath ? displayPath(built.cfg.root, built.configPath) : void 0],
		["env", built.envFile ? displayPath(built.cfg.root, built.envFile) : void 0]
	]);
	const child = startLocalProcess(built.serverPath, "workflow", args.workflow, void 0, built.cfg.root);
	try {
		await waitForLocalReady(child, (message) => message.target === "workflow" && message.name === args.workflow);
		const result = await sendLocalRequest(child, {
			type: "invoke",
			requestId: `req_${crypto.randomUUID()}`,
			payload: JSON.parse(args.payload)
		}, (message) => {
			row("run", message.runId);
			console.error("");
		});
		if (result !== void 0 && result !== null) console.log(JSON.stringify(result, null, 2));
		success("workflow completed");
	} catch (err) {
		error(`Workflow failed: ${err instanceof Error ? err.message : String(err)}`);
		stopLocalProcess();
		process.exit(1);
	}
	stopLocalProcess();
}
async function connectCommand(args) {
	const built = await buildLocalTarget(args);
	if (resolveDevMode(built.cfg.target) === "cloudflare-vite") printCloudflareConnectUnsupported();
	if (!built.serverPath) throw new Error("[flue] Node local agent build did not produce an executable artifact.");
	console.error(brand([
		"flue connect",
		`${args.agent}/${args.instanceId}`,
		"starting..."
	]));
	const child = startLocalProcess(built.serverPath, "agent", args.agent, args.instanceId, built.cfg.root);
	try {
		await waitForLocalReady(child, (message) => message.target === "agent" && message.name === args.agent && message.instanceId === args.instanceId);
	} catch (err) {
		error(`Connection failed: ${err instanceof Error ? err.message : String(err)}`);
		stopLocalProcess();
		process.exit(1);
	}
	success("connected");
	note("enter one prompt per line; Ctrl+D to exit");
	const input = createInterface({
		input: process.stdin,
		crlfDelay: Infinity
	});
	let closing = false;
	child.once("exit", (code) => {
		if (closing) return;
		input.close();
		error(`Agent connection ended unexpectedly${code === null ? "." : ` (code ${code}).`}`);
		process.exitCode = 1;
	});
	for await (const line of input) {
		if (!line.trim()) continue;
		try {
			const result = await sendLocalRequest(child, {
				type: "prompt",
				requestId: `req_${crypto.randomUUID()}`,
				message: line
			});
			if (result !== void 0 && result !== null) console.log(JSON.stringify(result, null, 2));
		} catch (err) {
			error(`Agent failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	closing = true;
	stopLocalProcess();
}
function formatDuration(ms) {
	if (ms === void 0) return "";
	if (ms < 1e3) return `${ms}ms`;
	if (ms < 6e4) return `${(ms / 1e3).toFixed(2)}s`;
	return `${Math.floor(ms / 6e4)}m${(ms % 6e4 / 1e3).toFixed(1)}s`;
}
/** Render a single event for `flue logs --format pretty`. */
function logsRenderPretty(event) {
	const { type } = event;
	if (type === "run_start") {
		console.error(`${dim("run:start")} ${event.runId}  workflow=${event.workflowName}`);
		return;
	}
	if (type === "run_end") {
		const duration = formatDuration(event.durationMs);
		if (event.isError) {
			const err = event.error;
			console.error(`${dim("run:end")}   ${event.runId}  ERROR  ${err?.message ?? ""}  (${duration})`);
		} else console.error(`${dim("run:end")}   ${event.runId}  ok  (${duration})`);
		return;
	}
	if (type === "operation_start") {
		console.error(`${dim("op:start")}  ${event.operationKind}`);
		return;
	}
	if (type === "operation") {
		const duration = formatDuration(event.durationMs);
		console.error(`${dim("op:done")}   ${event.operationKind}${duration ? `  (${duration})` : ""}`);
		return;
	}
	logEvent(event);
}
function createLogsClient(args) {
	return createFlueClient({
		baseUrl: args.server,
		headers: args.headers
	});
}
function getRunWorkflowName(run) {
	const record = run;
	return record.workflowName ?? record.owner?.workflowName ?? "unknown";
}
function logsEmitEvent(event, format) {
	if (format === "ndjson") {
		const offset = typeof event.eventIndex === "number" ? formatOffset(event.eventIndex) : void 0;
		const output = offset ? {
			...event,
			offset
		} : event;
		process.stdout.write(`${JSON.stringify(output)}\n`);
	} else logsRenderPretty(event);
}
async function logsCommand(args) {
	const client = createLogsClient(args);
	if (args.format === "pretty") console.error(brand([
		"flue logs",
		args.runId,
		args.follow === false ? "replay" : "stream"
	]));
	let shouldFollow;
	if (args.follow === false) shouldFollow = false;
	else {
		let run;
		try {
			run = await client.runs.get(args.runId);
		} catch (err) {
			error(`Failed to fetch run ${args.runId}: ${err instanceof Error ? err.message : String(err)}`);
			process.exit(1);
		}
		if (args.format === "pretty") {
			row("workflow", getRunWorkflowName(run));
			row("status", run.status);
			console.error("");
		}
		shouldFollow = args.follow ?? run.status === "active";
	}
	if (!shouldFollow) {
		let events;
		try {
			events = await client.runs.events(args.runId, {
				offset: args.since ?? "-1",
				backoffOptions: {
					initialDelay: 100,
					maxDelay: 6e4,
					multiplier: 1.3,
					maxRetries: 3
				}
			});
		} catch (err) {
			error(`Failed to read events for run ${args.runId}: ${err instanceof Error ? err.message : String(err)}`);
			process.exit(1);
		}
		let exitCode = 0;
		let emittedCount = 0;
		for (const event of events) {
			if (event.type === "run_end" && event.isError) exitCode = 2;
			if (args.types && !args.types.has(event.type)) continue;
			logsEmitEvent(event, args.format);
			emittedCount++;
			if (args.limit !== void 0 && emittedCount >= args.limit) break;
		}
		if (args.format === "pretty") flushBuffers();
		process.exitCode = exitCode;
		return;
	}
	const stream = client.runs.stream(args.runId, {
		offset: args.since ?? "-1",
		live: true
	});
	process.removeAllListeners("SIGINT");
	process.removeAllListeners("SIGTERM");
	let signalled = false;
	const onSignal = () => {
		signalled = true;
		stream.cancel();
	};
	process.on("SIGINT", onSignal);
	process.on("SIGTERM", onSignal);
	let emittedCount = 0;
	let exitCode = 0;
	try {
		for await (const event of stream) {
			if (event.type === "run_end" && event.isError) exitCode = 2;
			if (args.types && !args.types.has(event.type)) continue;
			logsEmitEvent(event, args.format);
			emittedCount++;
			if (event.type === "run_end") break;
			if (args.limit !== void 0 && emittedCount >= args.limit) break;
		}
	} catch (err) {
		if (!signalled) {
			error(`Stream interrupted: ${err instanceof Error ? err.message : String(err)}`);
			exitCode = 1;
		}
	} finally {
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
		if (args.format === "pretty") flushBuffers();
	}
	if (signalled) exitCode = 130;
	process.exitCode = exitCode;
}
function renderConfigTemplate(target) {
	return `import { defineConfig } from '@flue/cli/config';

export default defineConfig({
\ttarget: '${target}',\n});\n`;
}
function initCommand(args) {
	const targetDir = args.explicitRoot ?? process.cwd();
	if (!fs.existsSync(targetDir)) {
		error(`Target directory does not exist: ${targetDir}`);
		process.exit(1);
	}
	let existing;
	try {
		existing = resolveConfigPath({
			cwd: targetDir,
			configFile: void 0
		});
	} catch (err) {
		error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
	if (existing && !args.force) {
		error(`A Flue config already exists at ${path.relative(process.cwd(), existing) || existing}.\n  Re-run with --force to overwrite.`);
		process.exit(1);
	}
	const outPath = path.join(targetDir, "flue.config.ts");
	const content = renderConfigTemplate(args.target);
	try {
		fs.writeFileSync(outPath, content);
	} catch (err) {
		error(`Failed to write ${outPath}: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
	const relOut = path.relative(process.cwd(), outPath) || outPath;
	console.error(brand([
		"flue init",
		`target ${args.target}`,
		`wrote ${relOut}`
	]));
	if (existing && path.basename(existing) !== "flue.config.ts") note(`${path.relative(process.cwd(), existing) || existing} is still on disk. flue.config.ts now takes precedence; delete the old file if you no longer need it.`);
	console.error("");
	note("next: fetch https://flueframework.com/start.md to create a new agent");
}
const DEFAULT_REGISTRY_URL = "https://flueframework.com/cli/blueprints";
function registryUrlFor(slug) {
	return `${(process.env.FLUE_REGISTRY_URL ?? DEFAULT_REGISTRY_URL).replace(/\/+$/, "")}/${slug}.md`;
}
function resolveBlueprint(kind, name) {
	const blueprints = BLUEPRINTS.filter((blueprint) => blueprint.kind === kind);
	const bySlug = blueprints.find((blueprint) => blueprint.slug === name);
	if (bySlug) return bySlug;
	const byAlias = blueprints.find((blueprint) => blueprint.aliases.includes(name));
	if (byAlias) return byAlias;
	const lower = name.toLowerCase();
	return blueprints.find((blueprint) => blueprint.slug.toLowerCase() === lower || blueprint.aliases.some((alias) => alias.toLowerCase() === lower));
}
/**
* Render a 3-column table aligned by the longest entry. Simple and
* intentionally unfussy — blueprint listings are always small.
*/
function renderBlueprintTable(rows) {
	if (rows.length === 0) return "  (none)";
	const commandWidth = Math.max(...rows.map((row) => row.command.length));
	const kindWidth = Math.max(...rows.map((row) => row.kind.length));
	const gap = "     ";
	return rows.map((row) => `  ${row.command.padEnd(commandWidth)}${gap}${row.kind.padEnd(kindWidth)}${gap}${row.website}`).join("\n");
}
const blueprintResultByKind = {
	sandbox: "sandbox adapter",
	database: "database adapter",
	channel: "channel",
	tooling: "tooling integration"
};
function kindRootHint() {
	if (KIND_ROOTS.length === 0) return "";
	const lines = [];
	lines.push("");
	lines.push(`Don't see what you need?`);
	for (const root of KIND_ROOTS) {
		lines.push("");
		lines.push(`  flue add ${root.kind} <url>`);
		lines.push(`    Build a ${blueprintResultByKind[root.kind] ?? root.kind} from scratch. Pass a URL pointing at the`);
		lines.push(`    provider's docs (homepage, SDK reference, GitHub repo, anything useful) as`);
		lines.push(`    the agent's starting point. Pipe to your coding agent.`);
	}
	return lines.join("\n");
}
function availableBlueprintRows(kind) {
	return BLUEPRINTS.filter((blueprint) => !kind || blueprint.kind === kind).map((blueprint) => ({
		command: `flue add ${blueprint.kind} ${blueprint.slug}`,
		kind: blueprint.kind,
		website: blueprint.website
	}));
}
function printListing(stream) {
	stream.write("flue add <kind> <name|url>\n\n");
	stream.write("Available blueprints:\n");
	stream.write(renderBlueprintTable(availableBlueprintRows()));
	stream.write("\n");
	const hint = kindRootHint();
	if (hint) stream.write(`${hint}\n`);
}
function printUnknownBlueprint(kind, name, stream) {
	stream.write(`Blueprint "${name}" not found for kind "${kind}".\n\n`);
	stream.write(`Available ${kind} blueprints:\n`);
	stream.write(renderBlueprintTable(availableBlueprintRows(kind)));
	stream.write("\n\nTo build one from scratch with your coding agent:\n");
	stream.write(`  flue add ${kind} <url>\n`);
}
async function fetchBlueprintMarkdown(slug) {
	const url = registryUrlFor(slug);
	let res;
	try {
		res = await fetch(url);
	} catch (err) {
		error(`Failed to reach the blueprint registry at ${url}.\n  ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
	if (res.status === 404) return { notFound: true };
	if (!res.ok) {
		error(`Blueprint registry returned HTTP ${res.status} for ${url}.`);
		process.exit(1);
	}
	return { body: await res.text() };
}
/**
* Locate the documentation markdown tree.
*
* For users of the published package this is always `<package root>/docs`,
* placed there by `scripts/prepare-publish.mjs` at release time. Both `bin/`
* (dev via tsx) and `dist/` (built) sit directly under the package root, so
* the relative hop is identical in both contexts.
*
* The `apps/docs` candidate exists only for development inside the Flue
* monorepo itself and can never resolve in a user's `node_modules`. It is
* checked first because in a repo checkout the docs site content is the
* source of truth, and a stale `<package root>/docs` snapshot left behind by
* a local release (gitignored, only refreshed at the next release) must not
* shadow it.
*/
function resolveDocsRoot() {
	const here = path.dirname(fileURLToPath(import.meta.url));
	return [path.join(here, "../../../apps/docs/src/content/docs"), path.join(here, "../docs")].find((candidate) => fs.existsSync(candidate));
}
function parseDocsFrontmatter(source) {
	if (!source.startsWith("---\n")) return {
		data: {},
		body: source
	};
	const end = source.indexOf("\n---\n", 4);
	if (end === -1) return {
		data: {},
		body: source
	};
	const data = {};
	for (const line of source.slice(4, end).split("\n")) {
		const match = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
		const key = match?.[1];
		let value = match?.[2]?.trim();
		if (!key || value === void 0) continue;
		if (value.startsWith("\"") && value.endsWith("\"") || value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
		data[key] = value;
	}
	return {
		data,
		body: source.slice(end + 5)
	};
}
function loadDocsPages(root) {
	const pages = [];
	for (const entry of fs.readdirSync(root, {
		recursive: true,
		withFileTypes: true
	})) {
		if (!entry.isFile() || !/\.(md|mdx)$/.test(entry.name)) continue;
		const filePath = path.join(entry.parentPath, entry.name);
		const relative = path.relative(root, filePath).split(path.sep).join("/");
		const { data, body } = parseDocsFrontmatter(fs.readFileSync(filePath, "utf8"));
		const pagePath = relative.replace(/\.(md|mdx)$/, "").replace(/\/index$/, "");
		pages.push({
			path: pagePath,
			title: data.title ?? relative,
			description: data.description ?? "",
			body
		});
	}
	return pages.sort((a, b) => a.path.localeCompare(b.path));
}
/**
* Reduces markdown/MDX source to plain text for search indexing. This is
* intentionally a lightweight approximation: minor artifacts are acceptable
* since the output is only used for search matching and excerpts.
*/
function docsMarkdownToPlainText(source) {
	return source.replace(/^(?:import|export)\s.*$/gm, "").replace(/^```.*$/gm, "").replace(/`([^`]*)`/g, "$1").replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<\/?[A-Za-z][^>]*>/g, " ").replace(/^#{1,6}\s+/gm, "").replace(/^>\s?/gm, "").replace(/^\s*[-*+]\s+/gm, "").replace(/^\s*\d+\.\s+/gm, "").replace(/^\s*---+\s*$/gm, "").replace(/\*{1,3}([^*]+)\*{1,3}/g, "$1").replace(/(^|\s)_{1,3}([^_]+)_{1,3}(?=[\s.,;:!?)]|$)/g, "$1$2").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
}
function extractDocsHeadings(source) {
	return [...source.matchAll(/^#{2,4}\s+(.+)$/gm)].map((match) => docsMarkdownToPlainText(match[1] ?? "")).join(" ");
}
const DOCS_EXCERPT_RADIUS = 120;
function buildDocsExcerpt(content, terms) {
	const lowered = content.toLowerCase();
	let position = -1;
	for (const term of terms) {
		const index = lowered.indexOf(term.toLowerCase());
		if (index !== -1 && (position === -1 || index < position)) position = index;
	}
	if (position === -1) position = 0;
	const start = Math.max(0, position - DOCS_EXCERPT_RADIUS);
	const end = Math.min(content.length, position + DOCS_EXCERPT_RADIUS);
	const prefix = start > 0 ? "…" : "";
	const suffix = end < content.length ? "…" : "";
	return `${prefix}${content.slice(start, end).trim()}${suffix}`;
}
/** Accepts `guide/sandboxes`, `/docs/guide/sandboxes/`, full website URLs, and `.md`/`.mdx` paths. */
function normalizeDocsPath(input) {
	let value = input.trim();
	if (/^https?:\/\//.test(value)) try {
		value = new URL(value).pathname;
	} catch {}
	return value.replace(/^\.?\/+/, "").replace(/^docs\//, "").replace(/\/+$/, "").replace(/\.(md|mdx)$/, "").replace(/\/index$/, "");
}
function docsCommand(args) {
	const root = resolveDocsRoot();
	if (!root) {
		error("Could not locate the bundled documentation. Your @flue/cli installation may be incomplete — try reinstalling it.");
		process.exit(1);
	}
	const pages = loadDocsPages(root);
	if (args.action === "list") {
		process.stderr.write(`Flue documentation

  flue docs read <path>      Print a documentation page as markdown
  flue docs search <query>   Search the documentation (JSON results)

Pages (${pages.length}):\n\n`);
		const width = Math.max(...pages.map((page) => page.path.length));
		for (const page of pages) process.stdout.write(`${page.path.padEnd(width)}  ${page.title}\n`);
		return;
	}
	if (args.action === "read") {
		const target = normalizeDocsPath(args.value);
		const page = pages.find((candidate) => candidate.path === target);
		if (!page) {
			error(`Unknown docs page: ${args.value}\nRun \`flue docs\` to list available pages, or \`flue docs search <query>\` to find one.`);
			process.exit(1);
		}
		let output = `# ${page.title}\n`;
		if (page.description) output += `\n> ${page.description}\n`;
		output += `\n${page.body.trim()}\n`;
		process.stdout.write(output);
		return;
	}
	const index = new MiniSearch({
		idField: "path",
		fields: [
			"title",
			"headings",
			"description",
			"content"
		],
		storeFields: [
			"title",
			"description",
			"content"
		],
		searchOptions: {
			boost: {
				title: 4,
				headings: 3,
				description: 2
			},
			prefix: true,
			fuzzy: .2
		}
	});
	index.addAll(pages.map((page) => ({
		path: page.path,
		title: page.title,
		description: page.description,
		headings: extractDocsHeadings(page.body),
		content: docsMarkdownToPlainText(page.body)
	})));
	const results = index.search(args.value).slice(0, 8).map((result) => ({
		path: result.id,
		title: result.title,
		description: result.description || void 0,
		excerpt: buildDocsExcerpt(result.content ?? "", result.terms),
		score: Math.round(result.score * 100) / 100
	}));
	process.stdout.write(`${JSON.stringify({
		query: args.value,
		results
	}, null, 2)}\n`);
	process.stderr.write("\nRead a page with: flue docs read <path>\n");
}
function printHumanInstructions(args) {
	const cmd = `flue ${args.command} ${args.kind} ${shellQuote(args.target)}`;
	const stream = process.stderr;
	stream.write(`${cmd}\n\n`);
	stream.write("To apply this blueprint, pipe it to your coding agent:\n\n");
	stream.write(`  ${cmd} --print | claude\n`);
	stream.write(`  ${cmd} --print | codex\n`);
	stream.write(`  ${cmd} --print | cursor-agent\n`);
	stream.write(`  ${cmd} --print | opencode\n`);
	stream.write(`  ${cmd} --print | pi\n\n`);
	stream.write("Or paste this prompt into any agent:\n\n");
	stream.write(`  Run "${cmd} --print" and follow the instructions.\n`);
}
/**
* Shared tail of blueprint commands: fetch blueprint Markdown for `slug`, then write
* it to stdout in agent mode or print human instructions. `substituteUrl`
* replaces `{{URL}}` placeholders in kind-root blueprints.
*/
async function emitBlueprintMarkdown(args, opts) {
	const result = await fetchBlueprintMarkdown(opts.slug);
	if ("notFound" in result) {
		error(`The blueprint registry did not have Markdown for ${opts.notFoundLabel}. Your installed CLI may be out of sync with the registry — try updating @flue/cli.`);
		process.exit(1);
	}
	const body = opts.substituteUrl === void 0 ? result.body : result.body.replaceAll("{{URL}}", opts.substituteUrl);
	if (args.print || (await determineAgent().catch(() => ({ isAgent: false }))).isAgent === true) {
		process.stdout.write(body);
		if (!body.endsWith("\n")) process.stdout.write("\n");
		return;
	}
	printHumanInstructions(args);
}
async function blueprintCommand(args) {
	if (args.command === "add" && !args.kind && !args.target) {
		printListing(process.stderr);
		return;
	}
	const root = KIND_ROOTS.find((entry) => entry.kind === args.kind);
	if (!root) {
		error(`Unknown blueprint kind "${args.kind}". Known kinds: ${KIND_ROOTS.map((entry) => entry.kind).join(", ") || "(none)"}`);
		process.exit(1);
	}
	let url;
	try {
		url = new URL(args.target);
	} catch {}
	if (url) {
		await emitBlueprintMarkdown(args, {
			slug: root.kind,
			notFoundLabel: `kind "${args.kind}"`,
			substituteUrl: args.target
		});
		return;
	}
	const known = resolveBlueprint(args.kind, args.target);
	if (!known) {
		printUnknownBlueprint(args.kind, args.target, process.stderr);
		process.exit(1);
	}
	await emitBlueprintMarkdown(args, {
		slug: known.slug,
		notFoundLabel: `"${known.slug}"`
	});
}
const args = parseArgs$1(process.argv.slice(2));
if (args.command !== "dev" && args.command !== "logs") {
	process.on("SIGINT", () => {
		stopLocalProcess();
		process.exit(130);
	});
	process.on("SIGTERM", () => {
		stopLocalProcess();
		process.exit(143);
	});
}
async function main() {
	if (args.command === "build") await buildCommand(args);
	else if (args.command === "dev") if (process.env[INTERNAL_DEV_SESSION] === "1") {
		delete process.env[INTERNAL_DEV_SESSION];
		await devCommand(args);
	} else superviseDevCommand(args);
	else if (args.command === "add" || args.command === "update") await blueprintCommand(args);
	else if (args.command === "docs") docsCommand(args);
	else if (args.command === "init") initCommand(args);
	else if (args.command === "logs") await logsCommand(args);
	else if (args.command === "connect") await connectCommand(args);
	else await run(args);
}
main().catch((err) => {
	error(err instanceof Error ? err.message : String(err));
	stopLocalProcess();
	process.exit(1);
});
//#endregion
export {};
