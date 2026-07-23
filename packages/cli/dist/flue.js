#!/usr/bin/env node
import { _ as row, a as createSharedViteConfig, c as discoverWorkflows, d as brand, f as brandRows, g as note, h as error, i as createCloudflareViteConfig, l as viteGeneratedEntryDependencyResolver, m as devServerBanner, n as cloudflareViteConfigPath, o as discoverAgents, p as devLog, r as createBuildContext, s as discoverChannels, t as build, u as NodePlugin, v as success } from "./build-0nmiOnmE.mjs";
import { i as resolveConfigCandidates, n as resolveConfig, r as resolveConfigPath } from "./config-oafKL9bo.mjs";
import * as fs from "node:fs";
import * as path$1 from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import { RuntimeUnavailableError, resetProviderRuntime, toHttpResponse } from "@flue/runtime/internal";
import { spawn } from "node:child_process";
import { format, parseArgs, parseEnv } from "node:util";
import { determineAgent } from "@vercel/detect-agent";
import MiniSearch from "minisearch";
import { createServer } from "node:net";
import createDebug from "debug";
import { AsyncLocalStorage } from "node:async_hooks";
import { createAdaptorServer } from "@hono/node-server";
import { createFlueClient } from "@flue/sdk";
import { ulid } from "ulidx";
//#region src/lib/console-shutdown.ts
const EXECUTION_SHUTDOWN_TIMEOUT_MS = 5e3;
async function boundedShutdown(options) {
	process.exitCode = options.exitCode;
	let timer;
	let timedOut = false;
	try {
		const closing = Promise.resolve().then(() => options.close());
		closing.catch(() => {});
		await Promise.race([closing, new Promise((resolve) => {
			timer = setTimeout(() => {
				timedOut = true;
				resolve();
			}, options.timeoutMs ?? EXECUTION_SHUTDOWN_TIMEOUT_MS);
		})]);
	} finally {
		if (timer) clearTimeout(timer);
		if (timedOut) {
			options.forceCloseSync();
			(options.terminate ?? process.exit)(options.exitCode);
		}
	}
}
function closeExecutionForSignal(signal, lifecycle, terminate) {
	const exitCode = signal === "SIGINT" ? 130 : 143;
	lifecycle.cancel();
	return boundedShutdown({
		close: () => lifecycle.close(),
		forceCloseSync: () => lifecycle.forceCloseSync(),
		exitCode,
		terminate
	});
}
//#endregion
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
//#region src/lib/scoped-console-capture.ts
const capturedMethods = [
	"log",
	"info",
	"debug",
	"warn",
	"error"
];
async function withScopedConsoleCapture(onOutput, fn) {
	if (!onOutput) return fn();
	const context = new AsyncLocalStorage();
	const originals = /* @__PURE__ */ new Map();
	const wrappers = /* @__PURE__ */ new Map();
	let restored = false;
	const restore = () => {
		if (restored) return;
		restored = true;
		for (const method of capturedMethods) {
			const original = originals.get(method);
			const wrapper = wrappers.get(method);
			if (original && wrapper && console[method] === wrapper) console[method] = original;
		}
	};
	for (const method of capturedMethods) {
		const original = console[method];
		const wrapper = (...args) => {
			if (!context.getStore()) return original.apply(console, args);
			context.exit(() => onOutput({
				stream: method === "warn" || method === "error" ? "stderr" : "stdout",
				line: format(...args)
			}));
		};
		originals.set(method, original);
		wrappers.set(method, wrapper);
		console[method] = wrapper;
	}
	try {
		return await context.run(true, fn);
	} finally {
		restore();
	}
}
//#endregion
//#region src/lib/node-application-loader.ts
const virtualEntry = "virtual:flue/node-local-bootstrap";
const resolvedEntry = "\0virtual:flue/node-local-bootstrap";
async function createNodeApplicationLoader(options) {
	let server;
	async function close() {
		const current = server;
		server = void 0;
		await current?.close();
	}
	return {
		async load() {
			const previousServer = server;
			const ctx = createBuildContext({
				root: options.root,
				sourceRoot: options.sourceRoot,
				output: options.root,
				target: "node",
				temporaryLocalExposure: options.temporaryLocalExposure
			});
			if (ctx.agents.length === 0 && ctx.workflows.length === 0) throw new Error(`[flue] No agent or workflow files found.\n\nExpected at: ${path$1.join(options.sourceRoot, "agents")}/ or ${path$1.join(options.sourceRoot, "workflows")}/\nAdd at least one agent or workflow file.`);
			const code = new NodePlugin().generateRuntimeEntryPoint(ctx);
			const shared = createSharedViteConfig(options.root);
			const { createServer, mergeConfig } = await import("vite");
			const merged = mergeConfig(shared, options.viteConfig ?? {});
			const viteServer = await createServer({
				...merged,
				configFile: false,
				root: options.root,
				appType: "custom",
				logLevel: "silent",
				resolve: {
					...merged.resolve,
					preserveSymlinks: true
				},
				optimizeDeps: {
					...merged.optimizeDeps,
					noDiscovery: true,
					include: []
				},
				server: {
					...merged.server,
					middlewareMode: true,
					hmr: false
				},
				plugins: [
					...merged.plugins ?? [],
					{
						name: "flue-node-local-bootstrap",
						resolveId(id) {
							if (id === virtualEntry) return resolvedEntry;
						},
						load(id) {
							if (id === resolvedEntry) return code;
						}
					},
					viteGeneratedEntryDependencyResolver(options.root, {
						external: true,
						importers: [resolvedEntry]
					})
				]
			});
			try {
				const application = await (await withScopedConsoleCapture(options.onOutput, () => viteServer.ssrLoadModule(virtualEntry))).loadFlueNodeApplication({
					local: true,
					env: {
						...process.env,
						...options.env
					},
					onOutput: options.onOutput,
					internalDevLogs: options.internalDevLogs
				});
				if (options.onWatchChange) {
					const onChange = options.onWatchChange;
					viteServer.watcher.on("all", (_event, filePath) => onChange(filePath));
				}
				server = viteServer;
				try {
					await previousServer?.close();
				} catch {}
				return application;
			} catch (error) {
				await viteServer.close();
				throw error;
			}
		},
		close
	};
}
//#endregion
//#region src/lib/node-http-listener.ts
/**
* Permissive, credential-safe CORS for the local dev server only. Reflects the
* request `Origin` (never `*`-with-credentials) so a separate-origin SPA — the
* common dev setup — can call `flue dev` without extra configuration. Production
* deployments are unaffected; CORS there is the application's responsibility.
*/
function corsPreflightResponse(request, origin) {
	return new Response(null, {
		status: 204,
		headers: {
			"access-control-allow-origin": origin,
			"access-control-allow-credentials": "true",
			"access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
			"access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "*",
			"access-control-max-age": "86400",
			vary: "Origin"
		}
	});
}
function withCorsHeaders(response, origin) {
	response.headers.set("access-control-allow-origin", origin);
	response.headers.set("access-control-allow-credentials", "true");
	response.headers.set("access-control-expose-headers", "Stream-Next-Offset, Stream-Up-To-Date, Location");
	response.headers.append("vary", "Origin");
	return response;
}
function isObservationRequest(request) {
	if (request.method !== "GET" && request.method !== "HEAD") return false;
	const pathname = new URL(request.url).pathname;
	return /\/(?:healthz?|readyz?|livez?)$/.test(pathname) || /\/(?:agents\/[^/]+\/[^/]+|runs\/[^/]+)$/.test(pathname);
}
function retainLeaseForResponse(response, lease) {
	if (!response.body) {
		lease.release();
		return response;
	}
	const reader = response.body.getReader();
	return new Response(new ReadableStream({
		async pull(controller) {
			try {
				const result = await reader.read();
				if (result.done) {
					lease.release();
					controller.close();
					return;
				}
				controller.enqueue(result.value);
			} catch (error) {
				lease.release();
				controller.error(error);
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason);
			} finally {
				lease.release();
			}
		}
	}), {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers
	});
}
function createStableNodeListener(options) {
	let status = "loading";
	let application;
	let server;
	let listening;
	let stopping;
	async function handle(request, env) {
		if (status !== "ready" || !application) {
			const state = status === "closed" ? "failed" : status;
			return toHttpResponse(new RuntimeUnavailableError({ state: state === "ready" ? "failed" : state }));
		}
		if (isObservationRequest(request)) return application.fetch(request, env);
		const lease = application.enterActivity();
		try {
			return retainLeaseForResponse(await application.fetch(request, env), lease);
		} catch (error) {
			lease.release();
			throw error;
		}
	}
	return {
		get port() {
			const address = server?.address();
			return address && typeof address === "object" ? address.port : options.port;
		},
		get url() {
			const address = server?.address();
			const port = address && typeof address === "object" ? address.port : options.port;
			return `http://${options.hostname ?? "localhost"}:${port}`;
		},
		listen() {
			if (listening) return listening;
			listening = new Promise((resolve, reject) => {
				let settled = false;
				const onError = (error) => {
					if (settled) return;
					settled = true;
					reject(error);
				};
				server = createAdaptorServer({
					async fetch(request, env) {
						const corsOrigin = options.cors ? request.headers.get("origin") : null;
						if (corsOrigin && request.method === "OPTIONS") return corsPreflightResponse(request, corsOrigin);
						const response = await handle(request, env);
						return corsOrigin ? withCorsHeaders(response, corsOrigin) : response;
					},
					serverOptions: { requestTimeout: 0 }
				});
				server.once("error", onError);
				const onListening = () => {
					if (settled) return;
					settled = true;
					server?.off("error", onError);
					resolve();
				};
				if (options.hostname) server.listen(options.port, options.hostname, onListening);
				else server.listen(options.port, onListening);
			});
			return listening;
		},
		install(next) {
			application = next;
			status = "ready";
		},
		setUnavailable(nextStatus) {
			status = nextStatus;
			application = void 0;
		},
		stop() {
			if (stopping) return stopping;
			status = "closed";
			stopping = new Promise((resolve, reject) => {
				if (!server) {
					resolve();
					return;
				}
				server.close((error) => {
					if (error) reject(error);
					else resolve();
				});
				if ("closeAllConnections" in server) server.closeAllConnections();
			});
			return stopping;
		},
		closeSync() {
			status = "closed";
			if (server && "closeAllConnections" in server) server.closeAllConnections();
			server?.close();
		}
	};
}
//#endregion
//#region src/lib/node-local-runtime.ts
async function createNodeLocalRuntime(options) {
	const listener = createStableNodeListener({
		port: options.port,
		hostname: options.hostname,
		cors: options.cors
	});
	let loader;
	let application;
	let lifecycle = Promise.resolve();
	let startPromise;
	let stopPromise;
	let stopped = false;
	async function loadApplication() {
		resetProviderRuntime();
		loader ??= options.createLoader ? await options.createLoader() : await createNodeApplicationLoader(options);
		return loader.load();
	}
	function enqueue(operation) {
		const next = lifecycle.then(operation, operation);
		lifecycle = next.catch(() => void 0);
		return next;
	}
	function start() {
		if (startPromise) return startPromise;
		startPromise = enqueue(async () => {
			if (stopped) throw new Error("Node local runtime is closed.");
			await listener.listen();
			try {
				const loaded = await loadApplication();
				if (stopped) {
					await loaded.stop();
					return;
				}
				application = loaded;
				listener.install(loaded);
			} catch (error) {
				await listener.stop();
				throw error;
			}
		});
		return startPromise;
	}
	async function reloadApplication() {
		if (stopped) return;
		const current = application;
		current?.pauseAdmissions();
		listener.setUnavailable("draining");
		if (current) {
			try {
				await withTimeout(current.waitForIdle(), options.reloadTimeoutMs ?? 3e4);
			} catch (error) {
				listener.setUnavailable("failed");
				throw error;
			}
			await current.stop();
			if (application === current) application = void 0;
		}
		listener.setUnavailable("loading");
		try {
			const loaded = await loadApplication();
			if (stopped) {
				await loaded.stop();
				return;
			}
			application = loaded;
			listener.install(loaded);
		} catch (error) {
			listener.setUnavailable("failed");
			throw error;
		}
	}
	return {
		get port() {
			return listener.port;
		},
		get url() {
			return listener.url;
		},
		start,
		reload() {
			return enqueue(reloadApplication);
		},
		stop() {
			if (stopPromise) return stopPromise;
			stopped = true;
			stopPromise = enqueue(async () => {
				const errors = [];
				application?.pauseAdmissions();
				listener.setUnavailable("draining");
				try {
					await application?.stop(3e4);
				} catch (error) {
					errors.push(error);
				}
				application = void 0;
				try {
					await loader?.close();
				} catch (error) {
					errors.push(error);
				}
				try {
					await listener.stop();
				} catch (error) {
					errors.push(error);
				}
				if (errors.length === 1) throw errors[0];
				if (errors.length > 1) throw new AggregateError(errors, "Node local runtime shutdown failed.");
			});
			return stopPromise;
		},
		closeSync() {
			stopped = true;
			application?.closeSync();
			listener.closeSync();
		}
	};
}
async function withTimeout(promise, timeoutMs) {
	let timer;
	try {
		return await Promise.race([promise, new Promise((_, reject) => {
			timer = setTimeout(() => reject(/* @__PURE__ */ new Error(`Runtime drain timed out after ${timeoutMs}ms.`)), timeoutMs);
		})]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
//#endregion
//#region src/lib/local-http-runtime.ts
async function startLocalHttpRuntime(options) {
	const root = path$1.resolve(options.root);
	const sourceRoot = path$1.resolve(options.sourceRoot);
	throwIfAborted$1(options.signal);
	const port = options.port ?? await selectAvailablePort();
	throwIfAborted$1(options.signal);
	if (options.target === "node") {
		const runtime = await startInMemoryNodeRuntime({
			...options,
			root,
			sourceRoot,
			port
		});
		options.onBuildComplete?.();
		return {
			target: "node",
			...runtime
		};
	}
	if (options.target !== "cloudflare") {
		const output = path$1.resolve(options.output ?? path$1.join(root, "dist"));
		await build({
			root,
			sourceRoot,
			output,
			target: options.target,
			mode: "build",
			log: "silent",
			configFile: options.configFile,
			envFile: options.envFile,
			temporaryLocalExposure: true
		});
		options.onBuildComplete?.();
		throwIfAborted$1(options.signal);
		const runtime = await startBuiltArtifactRuntime({
			...options,
			root,
			output,
			port
		});
		return {
			target: options.target.name,
			...runtime
		};
	}
	await build({
		root,
		sourceRoot,
		output: path$1.resolve(options.output ?? path$1.join(root, "dist")),
		target: options.target,
		mode: "development",
		log: "silent",
		configFile: options.configFile,
		envFile: options.envFile,
		temporaryLocalExposure: true
	});
	options.onBuildComplete?.();
	throwIfAborted$1(options.signal);
	return {
		target: "cloudflare",
		...await startCloudflareLocalRuntime({
			root,
			port,
			watch: false
		})
	};
}
async function startBuiltArtifactRuntime(options) {
	let child = spawn(process.execPath, [path$1.join(options.output, "server.mjs")], {
		cwd: options.root,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		],
		env: {
			...options.env,
			PORT: String(options.port),
			FLUE_MODE: "local"
		}
	});
	const pipe = (stream) => (data) => {
		for (const line of data.toString().trimEnd().split("\n")) if (line.trim()) options.onOutput?.({
			stream,
			line
		});
	};
	child.stdout?.on("data", pipe("stdout"));
	child.stderr?.on("data", pipe("stderr"));
	const exited = new Promise((_, reject) => {
		child?.once("exit", (code, signal) => {
			reject(/* @__PURE__ */ new Error(`[flue] External target server exited before it was ready (code=${code ?? "null"}, signal=${signal ?? "none"}).`));
		});
	});
	await Promise.race([waitForListeningPort(options.port, options.signal), exited]);
	const stop = async () => {
		const running = child;
		child = null;
		if (!running || running.exitCode !== null || running.signalCode !== null) return;
		await new Promise((resolve) => {
			let timer;
			const done = () => {
				if (timer) clearTimeout(timer);
				resolve();
			};
			running.once("exit", done);
			running.kill("SIGTERM");
			timer = setTimeout(() => running.kill("SIGKILL"), 1e3);
		});
	};
	return {
		port: options.port,
		url: `http://127.0.0.1:${options.port}`,
		reload: async () => {},
		stop,
		killSync() {
			const running = child;
			child = null;
			if (running && running.exitCode === null && running.signalCode === null) running.kill("SIGKILL");
		}
	};
}
async function waitForListeningPort(port, signal) {
	for (;;) {
		throwIfAborted$1(signal);
		if (await canListenToPort(port)) return;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}
function canListenToPort(port) {
	return new Promise((resolve) => {
		const socket = createServer();
		socket.once("error", () => resolve(true));
		socket.listen(port, "127.0.0.1", () => socket.close(() => resolve(false)));
	});
}
async function startInMemoryNodeRuntime(options) {
	const runtime = await createNodeLocalRuntime({
		root: options.root,
		sourceRoot: options.sourceRoot,
		port: options.port,
		temporaryLocalExposure: true,
		cors: true,
		hostname: "127.0.0.1",
		env: options.env,
		onOutput: options.onOutput
	});
	try {
		throwIfAborted$1(options.signal);
		await runtime.start();
		throwIfAborted$1(options.signal);
	} catch (error) {
		await runtime.stop().catch(() => runtime.closeSync());
		throw error;
	}
	return {
		port: runtime.port,
		url: runtime.url,
		reload: () => runtime.reload(),
		stop: () => runtime.stop(),
		killSync: () => runtime.closeSync()
	};
}
async function startCloudflareLocalRuntime(options) {
	const restoreWarnings = suppressPunycodeDeprecation();
	const originalNoDeprecation = process.noDeprecation;
	process.noDeprecation = true;
	const originalNodeOptions = process.env.NODE_OPTIONS;
	process.env.NODE_OPTIONS = [originalNodeOptions, "--disable-warning=DEP0040"].filter(Boolean).join(" ");
	try {
		const [{ cloudflare }, { createServer, mergeConfig }] = await Promise.all([import("@cloudflare/vite-plugin"), import("vite")]);
		const merged = mergeConfig(createCloudflareViteConfig(cloudflare, options.root, cloudflareViteConfigPath(options.root)), options.viteConfig ?? {});
		const watchPlugin = options.onWatchChange ? {
			name: "flue-dev-watch",
			configureServer(server) {
				server.watcher.on("all", (_event, filePath) => options.onWatchChange?.(filePath));
			}
		} : void 0;
		const server = await createServer({
			...merged,
			configFile: false,
			root: options.root,
			plugins: [...merged.plugins ?? [], ...watchPlugin ? [watchPlugin] : []],
			logLevel: options.cloudflareLogLevel ?? "silent",
			server: {
				...merged.server,
				host: "127.0.0.1",
				port: options.port,
				strictPort: true,
				...options.watch ? {} : {
					hmr: false,
					watch: { ignored: ["**/*"] }
				}
			}
		});
		try {
			await server.listen();
		} catch (error) {
			await closeViteServer(server, options.stopTimeoutMs ?? 5e3).catch(() => {});
			throw error;
		}
		const url = server.resolvedUrls?.local[0]?.replace(/\/$/, "") ?? `http://127.0.0.1:${options.port}`;
		let restored = false;
		const restore = () => {
			if (restored) return;
			restored = true;
			process.noDeprecation = originalNoDeprecation;
			if (originalNodeOptions === void 0) delete process.env.NODE_OPTIONS;
			else process.env.NODE_OPTIONS = originalNodeOptions;
			restoreWarnings();
		};
		return {
			port: options.port,
			url,
			reload: () => server.restart(),
			stop: async () => {
				try {
					await closeViteServer(server, options.stopTimeoutMs ?? 5e3);
				} finally {
					restore();
				}
			},
			killSync: restore
		};
	} catch (error) {
		process.noDeprecation = originalNoDeprecation;
		if (originalNodeOptions === void 0) delete process.env.NODE_OPTIONS;
		else process.env.NODE_OPTIONS = originalNodeOptions;
		restoreWarnings();
		throw error;
	}
}
async function closeViteServer(server, timeoutMs) {
	const close = server.close();
	let timer;
	try {
		await Promise.race([close, new Promise((_, reject) => {
			timer = setTimeout(() => {
				const httpServer = server.httpServer;
				if (httpServer && "closeAllConnections" in httpServer) httpServer.closeAllConnections();
				reject(/* @__PURE__ */ new Error(`Timed out closing Cloudflare Vite server after ${timeoutMs}ms.`));
			}, timeoutMs);
			timer.unref();
		})]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
function suppressPunycodeDeprecation() {
	const original = process.emitWarning;
	process.emitWarning = ((warning, ...args) => {
		const message = warning instanceof Error ? warning.message : String(warning);
		if ((warning instanceof Error ? warning.code : typeof args[1] === "string" ? args[1] : void 0) === "DEP0040" || message.includes("`punycode` module is deprecated")) return;
		return Reflect.apply(original, process, [warning, ...args]);
	});
	return () => {
		if (process.emitWarning !== original) process.emitWarning = original;
	};
}
function throwIfAborted$1(signal) {
	if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}
async function selectAvailablePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (!address || typeof address === "string") {
				server.close();
				reject(/* @__PURE__ */ new Error("Unable to select an available local HTTP port."));
				return;
			}
			server.close((error) => error ? reject(error) : resolve(address.port));
		});
	});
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
* Watching uses each target's Vite server. Changes are debounced by 150ms.
* The Node path treats every non-ignored change as a rebuild trigger; the
* Cloudflare path filters to structural changes only.
*/
const debugDev = createDebug("flue:dev");
const debugWatch = createDebug("flue:dev:watch");
const debugServer = createDebug("flue:dev:server");
/** Default port for `flue dev`. F=3, L=5, U=8, E=3 on a phone keypad. */
const DEFAULT_DEV_PORT = 3583;
/**
* Start a Flue dev server. Resolves only when the server is shut down (e.g.
* via SIGINT). Errors during the initial build/start are thrown synchronously;
* errors during subsequent rebuilds are logged but do NOT exit the dev server
* — the user is editing code, after all, and we want to recover when they fix it.
*/
async function dev(options) {
	const startedAt = Date.now();
	const root = path$1.resolve(options.root);
	const sourceRoot = path$1.resolve(options.sourceRoot);
	const output = path$1.resolve(options.output ?? path$1.join(root, "dist"));
	const devMode = resolveDevMode(options.target);
	const requestedPort = options.port ?? 3583;
	const port = devMode !== "cloudflare-vite" && options.strictPort !== true ? await selectAvailableDevPort(requestedPort) : requestedPort;
	debugDev("starting target=%s root=%s source=%s output=%s port=%d", targetName$1(options.target), root, sourceRoot, output, port);
	const envFile = options.envLoader?.file ?? selectEnvFile(options.envFile, root);
	const envLoader = options.envLoader ?? createEnvLoader(envFile);
	if (!options.envLoader) envLoader.apply();
	const buildOptions = {
		root,
		sourceRoot,
		output,
		target: options.target,
		mode: devMode === "cloudflare-vite" ? "development" : "build",
		log: "silent",
		configFile: options.configFile,
		envFile: fs.existsSync(envFile) ? envFile : void 0
	};
	if (devMode !== "node-in-memory") {
		try {
			if (devMode === "cloudflare-vite") await envLoader.withApplied(() => build(buildOptions));
			else await build(buildOptions);
		} catch (err) {
			throw new Error(`Initial build failed: ${err instanceof Error ? err.message : String(err)}`);
		}
		if (devMode === "cloudflare-vite") envLoader.restore();
	}
	let reloader;
	let rebuilder;
	const configFiles = new Set((options.configFiles ?? []).map((file) => path$1.resolve(file)));
	const onProjectChange = (filePath) => {
		const absolutePath = path$1.resolve(filePath);
		if (absolutePath === envFile || configFiles.has(absolutePath)) return;
		const outputRelative = path$1.relative(output, absolutePath).replace(/\\/g, "/");
		if (!outputRelative.startsWith("../") && !path$1.isAbsolute(outputRelative)) return;
		const relPath = path$1.relative(root, absolutePath).replace(/\\/g, "/");
		if (!relPath || relPath.startsWith("../") || path$1.isAbsolute(relPath)) return;
		if (!reloader.shouldRebuildOn(relPath)) return;
		devLog(`${pc.dim("changed")} ${relPath}`);
		rebuilder.schedule();
	};
	reloader = devMode === "node-in-memory" ? new NodeReloader({
		root,
		sourceRoot,
		port,
		viteConfig: options.viteConfig,
		onProjectChange
	}) : devMode === "built-artifact" ? new BuiltArtifactReloader({
		root,
		output,
		port,
		onProjectChange
	}) : new CloudflareReloader({
		root,
		sourceRoot,
		port,
		viteConfig: options.viteConfig,
		onProjectChange
	});
	rebuilder = createRebuilder(reloader, devMode === "cloudflare-vite" ? () => envLoader.withApplied(() => build(buildOptions)) : devMode === "built-artifact" ? () => build(buildOptions) : async () => ({ changed: true }));
	await reloader.start();
	debugDev("ready target=%s url=%s duration=%dms", targetName$1(options.target), reloader.url, Date.now() - startedAt);
	if (reloader.url) devServerBanner(options.version, Date.now() - startedAt, reloader.url, discoverAgents(sourceRoot).map((agent) => agent.name), discoverWorkflows(sourceRoot).map((workflow) => workflow.name), discoverChannels(sourceRoot).map((channel) => channel.name));
	devLog(pc.dim("watching for file changes..."));
	options.onReady?.();
	let shuttingDown = false;
	const shutdown = async (_signal, exitCode) => {
		if (shuttingDown) return;
		shuttingDown = true;
		try {
			await reloader.stop();
		} catch (err) {
			error(`Shutdown failed: ${err instanceof Error ? err.message : String(err)}`);
		}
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
function createRebuilder(reloader, rebuild) {
	let running = false;
	let queued = false;
	let queuedForce = false;
	let pendingForce = false;
	let debounceTimer = null;
	const runOnce = async (force) => {
		running = true;
		const start = Date.now();
		debugWatch("rebuild started force=%s", force);
		try {
			const { changed } = await rebuild();
			debugWatch("build completed changed=%s force=%s", changed, force);
			await reloader.reload(changed || force);
			const duration = Date.now() - start;
			debugWatch("rebuild completed duration=%dms", duration);
			devLog(`${pc.dim("reloaded in")} ${duration}ms`);
		} catch (err) {
			error(`Rebuild failed: ${err instanceof Error ? err.message : String(err)}`);
			note("fix the error; dev is still watching");
			console.error("");
		} finally {
			running = false;
			if (queued) {
				const nextForce = queuedForce;
				debugWatch("running queued rebuild force=%s", nextForce);
				queued = false;
				queuedForce = false;
				runOnce(nextForce);
			}
		}
	};
	return { schedule(forceReload = false) {
		debugWatch("rebuild scheduled force=%s running=%s queued=%s", forceReload, running, queued);
		if (forceReload) pendingForce = true;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			const force = pendingForce;
			pendingForce = false;
			if (running) {
				debugWatch("rebuild queued force=%s", force);
				queued = true;
				if (force) queuedForce = true;
			} else runOnce(force);
		}, 150);
	} };
}
var NodeReloader = class {
	runtime = null;
	root;
	sourceRoot;
	port;
	viteConfig;
	onProjectChange;
	url;
	constructor(opts) {
		this.root = opts.root;
		this.sourceRoot = opts.sourceRoot;
		this.port = opts.port;
		this.viteConfig = opts.viteConfig;
		this.onProjectChange = opts.onProjectChange;
		this.url = `http://localhost:${this.port}`;
	}
	async start() {
		debugServer("starting node module runtime port=%d", this.port);
		const devDbPath = path$1.join(this.root, "node_modules", ".cache", "flue", "dev.db");
		for (const suffix of [
			"",
			"-wal",
			"-shm"
		]) fs.rmSync(devDbPath + suffix, { force: true });
		this.runtime = await createNodeLocalRuntime({
			root: this.root,
			sourceRoot: this.sourceRoot,
			port: this.port,
			temporaryLocalExposure: false,
			cors: true,
			env: {
				...process.env,
				FLUE_DEV_SQLITE_PATH: devDbPath
			},
			internalDevLogs: true,
			viteConfig: this.viteConfig,
			onWatchChange: this.onProjectChange,
			onOutput: ({ line }) => this.renderLine(line)
		});
		await this.runtime.start();
		debugServer("node server ready port=%d", this.port);
	}
	shouldRebuildOn(_relPath) {
		return true;
	}
	async reload(_buildChanged) {
		await this.runtime?.reload();
	}
	async stop() {
		await this.runtime?.stop();
		this.runtime = null;
	}
	killSync() {
		this.runtime?.closeSync();
	}
	renderLine(line) {
		if (!line.trim()) return;
		if (line.includes("[flue] Server listening") || line.includes("[flue] Agents:") || line.includes("[flue] Mode: local")) return;
		if (line.includes("ExperimentalWarning: SQLite is an experimental feature and might change at any time")) return;
		if (line.trim() === "(Use `node --trace-warnings ...` to show where the warning was created)") return;
		const lifecycle = line.match(/^(\[(?:agent|workflow)\]\s+)(\S+@\S+)(.*)$/);
		devLog(lifecycle ? `${lifecycle[1]}${pc.blue(lifecycle[2] ?? "")}${lifecycle[3]}` : line);
	}
};
var BuiltArtifactReloader = class {
	child = null;
	draining = null;
	watcher = null;
	root;
	output;
	port;
	serverPath;
	onProjectChange;
	url;
	constructor(opts) {
		this.root = opts.root;
		this.output = opts.output;
		this.port = opts.port;
		this.serverPath = path$1.join(opts.output, "server.mjs");
		this.onProjectChange = opts.onProjectChange;
		this.url = `http://localhost:${this.port}`;
	}
	async start() {
		this.startWatcher();
		this.spawn();
	}
	shouldRebuildOn(_relPath) {
		return true;
	}
	async reload(_buildChanged) {
		await this.killChild();
		this.spawn();
	}
	async stop() {
		this.watcher?.close();
		this.watcher = null;
		await this.killChild();
	}
	killSync() {
		this.watcher?.close();
		for (const child of [this.child, this.draining]) {
			if (!child || child.exitCode !== null || child.signalCode !== null) continue;
			try {
				child.kill("SIGKILL");
			} catch {}
		}
	}
	startWatcher() {
		this.watcher = fs.watch(this.root, { recursive: true }, (_event, filename) => {
			if (!filename) return;
			const rel = filename.toString().replace(/\\/g, "/");
			if (rel.split("/").some((part) => part === "node_modules" || part.startsWith(".") && part !== ".flue")) return;
			const absolute = path$1.resolve(this.root, rel);
			const outputRelative = path$1.relative(this.output, absolute);
			if (!outputRelative.startsWith("..") && !path$1.isAbsolute(outputRelative)) return;
			this.onProjectChange(absolute);
		});
	}
	spawn() {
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
			for (const line of data.toString().trimEnd().split("\n")) if (line.trim()) devLog(line);
		};
		child.stdout?.on("data", pipe);
		child.stderr?.on("data", pipe);
		child.on("exit", (code, signal) => {
			if (this.child !== child) return;
			this.child = null;
			if (code !== 0 && code !== null) error(`External target server exited (code=${code}, signal=${signal ?? "none"})`);
		});
	}
	async killChild() {
		const child = this.child;
		this.child = null;
		if (!child || child.exitCode !== null || child.signalCode !== null) return;
		this.draining = child;
		await new Promise((resolve) => {
			let timer;
			let settled = false;
			const done = () => {
				if (settled) return;
				settled = true;
				if (timer) clearTimeout(timer);
				if (this.draining === child) this.draining = null;
				resolve();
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
var CloudflareReloader = class {
	runtime = null;
	root;
	sourceRoot;
	port;
	viteConfig;
	onProjectChange;
	url;
	constructor(opts) {
		this.root = opts.root;
		this.sourceRoot = opts.sourceRoot;
		this.port = opts.port;
		this.viteConfig = opts.viteConfig;
		this.onProjectChange = opts.onProjectChange;
	}
	async start() {
		const started = await startCloudflareLocalRuntime({
			root: this.root,
			port: this.port,
			watch: true,
			viteConfig: this.viteConfig,
			onWatchChange: this.onProjectChange,
			cloudflareLogLevel: "info"
		});
		this.runtime = {
			target: "cloudflare",
			...started
		};
		this.url = started.url;
	}
	shouldRebuildOn(relPath) {
		const normalized = relPath.replace(/\\/g, "/");
		if (normalized === "wrangler.jsonc" || normalized === "wrangler.json" || normalized === "wrangler.toml") return true;
		return isSourceStructurePath(this.root, this.sourceRoot, normalized);
	}
	async reload(buildChanged) {
		if (buildChanged) await this.runtime?.reload();
	}
	async stop() {
		await this.runtime?.stop();
		this.runtime = null;
	}
	killSync() {
		this.runtime?.killSync();
	}
};
function resolveDevMode(target) {
	if (target === "node") return "node-in-memory";
	if (target === "cloudflare") return "cloudflare-vite";
	return target.build.bundle === "vite-cloudflare" ? "cloudflare-vite" : "built-artifact";
}
function targetName$1(target) {
	return typeof target === "string" ? target : target.name;
}
async function selectAvailableDevPort(start) {
	for (let port = start; port <= 65535; port += 1) if (await canListen(port)) return port;
	throw new Error(`No available port found at or above ${start}.`);
}
async function canListen(port) {
	return new Promise((resolve) => {
		const server = createServer();
		server.once("error", () => resolve(false));
		server.listen(port, () => server.close(() => resolve(true)));
	});
}
function isSourceStructurePath(root, sourceRoot, relPath) {
	const prefix = path$1.relative(root, sourceRoot).replace(/\\/g, "/");
	const sourceRelative = prefix ? relPath.startsWith(`${prefix}/`) ? relPath.slice(prefix.length + 1) : null : relPath;
	if (sourceRelative === null) return false;
	if (sourceRelative.startsWith("agents/") || sourceRelative.startsWith("workflows/") || sourceRelative.startsWith("channels/")) return true;
	return /^(?:app|cloudflare)\.(?:ts|mts|js|mjs)$/.test(sourceRelative);
}
//#endregion
//#region src/lib/run-controller.ts
async function runTarget(client, target, onEvent, signal) {
	if (target.kind === "agent") {
		const admission = await client.agents.send(target.name, target.instanceId, {
			message: {
				kind: "user",
				body: target.input.message,
				...target.input.images?.length ? { attachments: target.input.images } : {}
			},
			signal
		});
		await client.agents.wait(admission, {
			onEvent,
			signal
		});
		return { kind: "agent" };
	}
	const completed = await client.workflows.run(target.name, {
		input: target.input,
		onEvent,
		signal
	});
	return {
		kind: "workflow",
		runId: completed.runId,
		result: completed.result
	};
}
function parseAgentInput(value) {
	if (!isRecord(value) || typeof value.message !== "string") throw new TypeError("[flue] Agent input must be an object with a string \"message\" field.");
	if (Object.keys(value).some((key) => key !== "message" && key !== "images")) throw new TypeError("[flue] Agent input accepts only \"message\" and optional \"images\" fields.");
	if (value.images !== void 0 && !isAgentImages(value.images)) throw new TypeError("[flue] Agent input \"images\" must be an array of { type: \"image\", data: string, mimeType: string } objects.");
	return value.images === void 0 ? { message: value.message } : {
		message: value.message,
		images: value.images
	};
}
function assertRunIdAllowed(kind, id) {
	if (kind === "workflow" && id !== void 0) throw new Error("[flue] --id is not supported for workflows. Workflow run IDs are generated by the runtime.");
}
function isAgentImages(value) {
	return Array.isArray(value) && value.every((image) => isRecord(image) && Object.keys(image).length === 3 && image.type === "image" && typeof image.data === "string" && typeof image.mimeType === "string");
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
//#endregion
//#region src/lib/run-http.ts
const DEFAULT_LOCAL_SERVER_ORIGIN = "http://127.0.0.1:3583";
function isAbsoluteServer(value) {
	if (value === void 0) return false;
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}
function parseHeaders(values) {
	const headers = {};
	const authoredNames = /* @__PURE__ */ new Map();
	for (const value of values) {
		const separator = value.indexOf(":");
		if (separator <= 0) throw new TypeError(`[flue] Invalid header: ${JSON.stringify(value)}.`);
		const name = value.slice(0, separator).trim();
		const headerValue = value.slice(separator + 1).trim();
		if (!name || !isHeaderName(name)) throw new TypeError(`[flue] Invalid header name: ${JSON.stringify(name)}.`);
		if (/[^\t\x20-\x7e\x80-\xff]/.test(headerValue)) throw new TypeError(`[flue] Invalid value for header ${JSON.stringify(name)}.`);
		const normalizedName = name.toLowerCase();
		const previousName = authoredNames.get(normalizedName);
		if (previousName !== void 0) delete headers[previousName];
		authoredNames.set(normalizedName, name);
		headers[name] = headerValue;
	}
	return headers;
}
function resolveServerUrl(server, localOrigin = DEFAULT_LOCAL_SERVER_ORIGIN) {
	const origin = absoluteHttpUrl(localOrigin, "local origin");
	if (server === void 0) return origin.toString().replace(/\/$/, "");
	if (server.startsWith("/")) return joinMount(origin, server);
	return absoluteHttpUrl(server, "--server").toString().replace(/\/$/, "");
}
function joinMount(origin, mount) {
	if (!mount.startsWith("/")) throw new TypeError(`[flue] Authored mount path must start with "/": ${JSON.stringify(mount)}.`);
	const url = new URL(origin.origin);
	url.pathname = mount.replace(/\/+$/, "") || "/";
	return url.toString().replace(/\/$/, "");
}
function absoluteHttpUrl(value, label) {
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new TypeError(`[flue] ${label} must be an absolute URL: ${JSON.stringify(value)}.`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`[flue] ${label} must use http or https: ${JSON.stringify(value)}.`);
	return url;
}
function isHeaderName(value) {
	return /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(value);
}
//#endregion
//#region src/lib/run-resource.ts
function resolveRunResource(sourceRoot, selector) {
	const agents = discoverAgents(sourceRoot);
	const workflows = discoverWorkflows(sourceRoot);
	const available = [...agents.map((resource) => `agent:${resource.name}`), ...workflows.map((resource) => `workflow:${resource.name}`)].sort();
	const qualified = parseQualifier(selector);
	const matches = qualified ? qualified.kind === "agent" ? agents.filter((resource) => resource.name === qualified.name).map((resource) => ({
		kind: "agent",
		...resource
	})) : workflows.filter((resource) => resource.name === qualified.name).map((resource) => ({
		kind: "workflow",
		...resource
	})) : [...agents.filter((resource) => resource.name === selector).map((resource) => ({
		kind: "agent",
		...resource
	})), ...workflows.filter((resource) => resource.name === selector).map((resource) => ({
		kind: "workflow",
		...resource
	}))];
	if (matches.length === 1) return matches[0];
	if (matches.length > 1) throw new Error(`[flue] Resource "${selector}" is ambiguous. Qualify it as agent:${selector} or workflow:${selector}.\n\n${availableResources(available)}`);
	throw new Error(`[flue] Resource "${selector}" not found.\n\n${availableResources(available)}`);
}
function parseQualifier(selector) {
	if (selector.startsWith("agent:")) return {
		kind: "agent",
		name: selector.slice(6)
	};
	if (selector.startsWith("workflow:")) return {
		kind: "workflow",
		name: selector.slice(9)
	};
}
function availableResources(resources) {
	return resources.length === 0 ? "Available resources: (none)" : `Available resources:\n${resources.map((resource) => `  ${resource}`).join("\n")}`;
}
//#endregion
//#region src/lib/execution-lifecycle.ts
function createExecutionLifecycle(options) {
	const controller = new AbortController();
	let runtime;
	let application;
	let cloudflareScratch;
	let cloudflareInputDirExisted = true;
	let prepared;
	let started;
	let closePromise;
	let cleaned = false;
	const cleanupSync = () => {
		if (cleaned) return;
		cleaned = true;
		if (cloudflareScratch) restoreFiles(cloudflareScratch);
		if (!cloudflareInputDirExisted && application) {
			const inputDir = path.join(application.cfg.root, ".flue-vite");
			try {
				if (fs.readdirSync(inputDir).length === 0) fs.rmdirSync(inputDir);
			} catch {}
		}
		application?.envLoader.restore();
	};
	const forceCloseSync = () => {
		controller.abort(new DOMException("Aborted", "AbortError"));
		runtime?.killSync();
		cleanupSync();
	};
	const closeResources = async () => {
		let stopError;
		try {
			await runtime?.stop();
		} catch (error) {
			stopError = error;
		} finally {
			cleanupSync();
		}
		if (stopError) throw stopError;
	};
	const close = () => {
		if (closePromise) return closePromise;
		closePromise = (async () => {
			await started?.catch(() => void 0);
			await closeResources();
		})();
		return closePromise;
	};
	return {
		signal: controller.signal,
		start() {
			if (started) return started;
			started = start();
			return started;
		},
		cancel(reason = new DOMException("Aborted", "AbortError")) {
			controller.abort(reason);
		},
		close,
		forceCloseSync
	};
	async function prepare() {
		try {
			throwIfAborted(controller.signal);
			const remote = isAbsoluteServer(options.server);
			const resource = remote ? resolveRemoteResource(options.resource) : await resolveLocalResource(options.resource);
			options.onResourceResolved?.(resource);
			assertRunIdAllowed(resource.kind, options.instanceId);
			throwIfAborted(controller.signal);
			return {
				resource,
				instanceId: resource.kind === "agent" ? options.instanceId ?? ulid() : void 0,
				target: application ? targetName(application.cfg.target) : void 0,
				root: application?.cfg.root,
				configPath: application?.configPath,
				envFile: application?.envFile,
				remote
			};
		} catch (error) {
			await closeResources();
			throw error;
		}
	}
	async function start() {
		try {
			if (!prepared) prepared = prepare();
			const preparedExecution = await prepared;
			if (!preparedExecution.remote) await startLocalRuntime();
			const baseUrl = preparedExecution.remote ? resolveServerUrl(options.server) : resolveServerUrl(options.server, runtime?.url);
			return {
				...preparedExecution,
				client: createFlueClient({
					baseUrl,
					headers: parseHeaders(options.headers ?? [])
				}),
				baseUrl
			};
		} catch (error) {
			await closeResources();
			throw error;
		}
	}
	async function resolveLocalResource(resourceName) {
		application = await resolveLocalApplication(options);
		throwIfAborted(controller.signal);
		return resolveRunResource(application.cfg.sourceRoot, resourceName);
	}
	async function startLocalRuntime() {
		if (!application) throw new Error("[flue] Local application was not resolved.");
		if (application.cfg.target === "cloudflare") {
			cloudflareInputDirExisted = fs.existsSync(path.join(application.cfg.root, ".flue-vite"));
			cloudflareScratch = snapshotFiles([path.join(application.cfg.root, ".flue-vite", "_entry.ts"), path.join(application.cfg.root, ".flue-vite.wrangler.jsonc")]);
		}
		runtime = await startLocalHttpRuntime({
			root: application.cfg.root,
			sourceRoot: application.cfg.sourceRoot,
			output: application.cfg.target === "node" ? void 0 : application.cfg.output,
			target: application.cfg.target,
			configFile: application.configPath,
			envFile: application.envFile,
			env: process.env,
			signal: controller.signal,
			onOutput: ({ line, stream }) => options.onRuntimeOutput?.(line, stream)
		});
	}
}
function targetName(target) {
	return typeof target === "string" ? target : target.name;
}
async function resolveLocalApplication(options) {
	const cwd = process.cwd();
	const searchFrom = options.explicitRoot ?? cwd;
	const initialConfigPath = options.configFile !== void 0 ? resolveConfigPath({
		cwd,
		configFile: options.configFile
	}) : resolveConfigPath({
		cwd: searchFrom,
		configFile: void 0
	});
	const baseDir = initialConfigPath ? path.dirname(initialConfigPath) : searchFrom;
	const envLoader = createEnvLoader(selectEnvFile(options.envFile, baseDir));
	envLoader.apply();
	try {
		const inline = {};
		if (options.target) inline.target = options.target;
		if (options.explicitRoot) inline.root = options.explicitRoot;
		if (options.explicitOutput) inline.output = options.explicitOutput;
		const { flueConfig: cfg, configPath } = await resolveConfig({
			cwd,
			searchFrom,
			configFile: options.configFile,
			inline
		});
		return {
			cfg,
			configPath,
			envLoader,
			envFile: fs.existsSync(envLoader.file) ? envLoader.file : void 0
		};
	} catch (error) {
		envLoader.restore();
		throw error;
	}
}
function resolveRemoteResource(value) {
	const qualified = value.match(/^(agent|workflow):(.+)$/);
	if (!qualified) throw new Error(`[flue] Absolute --server requires a qualified resource: agent:${value} or workflow:${value}.`);
	return {
		kind: qualified[1],
		name: qualified[2],
		filePath: ""
	};
}
function snapshotFiles(paths) {
	return new Map(paths.map((file) => [file, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : void 0]));
}
function restoreFiles(snapshot) {
	for (const [file, content] of snapshot) if (content === void 0) fs.rmSync(file, { force: true });
	else {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, content);
	}
}
function throwIfAborted(signal) {
	if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}
//#endregion
//#region src/lib/line-event-presenter.ts
const CONVERSATION_CHUNK_TYPES = new Set([
	"conversation-reset",
	"message-appended",
	"message-started",
	"message-delta",
	"tool-input",
	"tool-output",
	"tool-output-error",
	"message-completed",
	"submission-settled"
]);
function isConversationChunk(event) {
	return CONVERSATION_CHUNK_TYPES.has(event.type);
}
function createLineEventPresenter(options) {
	const dim = options.dim ?? ((value) => value);
	const textIndent = options.textIndent ?? "  ";
	let textBuffer = "";
	let thinkingBuffer = "";
	let textStarted = false;
	const beginText = () => {
		if (textStarted) return;
		textStarted = true;
		if (options.textHeading) options.write(options.textHeading);
	};
	const flushText = () => {
		if (!textBuffer) return;
		beginText();
		writeLines(textBuffer, (line) => `${textIndent}${line}`, options.write);
		textBuffer = "";
	};
	const flushThinking = () => {
		if (!thinkingBuffer) return;
		writeLines(thinkingBuffer, (line) => dim(`  ${line}`), options.write);
		thinkingBuffer = "";
	};
	const flush = () => {
		flushText();
		flushThinking();
	};
	let streamingKind;
	const toolNames = /* @__PURE__ */ new Map();
	return {
		flush,
		present(event) {
			if (isConversationChunk(event)) switch (event.type) {
				case "message-delta":
					if (event.kind === "reasoning") {
						flushText();
						if (streamingKind !== "reasoning") options.write(dim("thinking"));
						streamingKind = "reasoning";
						thinkingBuffer = consumeCompleteLines(thinkingBuffer + event.delta, options.write, (line) => dim(`  ${line}`));
					} else {
						flushThinking();
						beginText();
						streamingKind = "text";
						textBuffer = consumeCompleteLines(textBuffer + event.delta, options.write, (line) => `${textIndent}${line}`);
					}
					return;
				case "tool-input":
					toolNames.set(event.toolCallId, event.toolName);
					flush();
					streamingKind = void 0;
					options.write(`${dim("tool")} ${event.toolName}`);
					return;
				case "tool-output":
					options.write(`${dim("tool done")} ${toolNames.get(event.toolCallId) ?? ""}`.trimEnd());
					return;
				case "tool-output-error":
					options.write(`${dim("tool error")} ${toolNames.get(event.toolCallId) ?? ""}`.trimEnd());
					return;
				case "message-completed":
				case "submission-settled":
					flush();
					streamingKind = void 0;
					return;
				default: return;
			}
			switch (event.type) {
				case "text_delta":
					flushThinking();
					beginText();
					textBuffer = consumeCompleteLines(textBuffer + event.text, options.write, (line) => `${textIndent}${line}`);
					break;
				case "thinking_start":
					flushText();
					options.write(dim("thinking"));
					break;
				case "thinking_delta":
					flushText();
					thinkingBuffer = consumeCompleteLines(thinkingBuffer + event.delta, options.write, (line) => dim(`  ${line}`));
					break;
				case "thinking_end":
					flushThinking();
					break;
				case "tool_start":
					flush();
					options.write(`${dim("tool")} ${event.toolName}`);
					break;
				case "tool":
					options.write(`${dim(`tool ${event.isError ? "error" : "done"}`)} ${event.toolName}`);
					break;
				case "log":
					flush();
					options.write(`${dim(event.level)} ${event.message}`);
					break;
				case "compaction_start":
					flush();
					options.write(dim(`compaction start reason=${event.reason} tokens=${event.estimatedTokens}`));
					break;
				case "compaction":
					options.write(dim(`compaction done messages ${event.messagesBefore} → ${event.messagesAfter}`));
					break;
				case "turn":
				case "idle":
				case "submission_settled":
				case "run_end":
					flush();
					break;
			}
		}
	};
}
function consumeCompleteLines(value, write, format) {
	const lines = value.split("\n");
	const remainder = lines.pop() ?? "";
	for (const line of lines) write(format(line));
	return remainder;
}
function writeLines(value, format, write) {
	for (const line of value.split("\n")) if (line) write(format(line));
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
		slug: "rivet",
		kind: "database",
		version: 1,
		website: "https://rivet.dev",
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
		slug: "agentos",
		kind: "sandbox",
		version: 1,
		website: "https://agentos-sdk.dev",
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
	},
	{
		slug: "vitest-evals",
		kind: "tooling",
		version: 1,
		website: "https://vitest-evals.sentry.dev",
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
		const { flueConfig, configPath, viteConfig } = await resolveConfig({
			cwd: process.cwd(),
			searchFrom: args.explicitRoot ?? process.cwd(),
			configFile: args.configFile,
			inline
		});
		return {
			cfg: flueConfig,
			configPath,
			viteConfig
		};
	} catch (err) {
		error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
async function resolveApplicationCommand(args) {
	const envLoader = loadCliEnvironment(args);
	const { cfg, configPath, viteConfig } = await resolveCliConfig(args);
	return {
		cfg,
		envLoader,
		configPath,
		viteConfig
	};
}
function printUsage(log = console.error) {
	log(`Usage:
  flue dev   [--target <node|cloudflare>] [--root <path>] [--output <path>] [--config <path>] [--port <number>] [--env <path>]
  flue run     <name> [--target <node|cloudflare>] [--id <id>] [--input <json>] [--server <path|url>] [--header 'Name: value'] [--root <path>] [--output <path>] [--config <path>] [--env <path>]
  flue build   [--target <node|cloudflare>] [--root <path>] [--output <path>] [--config <path>] [--env <path>]
  flue init  --target <node|cloudflare> [--root <path>] [--force]
  flue add   [<kind> <name|url>] [--print]
  flue update <kind> <name|url> [--print]
  flue docs  [read <path> | search <query>]

Commands:
  dev    Long-running watch-mode dev server. Rebuilds and reloads on file changes.
  run      Invoke one agent or workflow through its normal HTTP application, then exit.
  build    Build a deployable artifact to ./dist (production deploys).
  init   Scaffold a starter flue.config.ts in the target directory.
  add    Fetch a blueprint implementation guide for an AI coding agent to follow.
  update Fetch an updated blueprint implementation guide for an AI coding agent to follow.
  docs   Browse the Flue docs. No args lists pages; \`read\` prints a page as markdown; \`search\` prints JSON results.

Flags:
  --root <path>        Project root. Default: current working directory.
  --output <path>      Where the build artifacts are written. Default: <root>/dist.
  --config <path>      Path to a flue.config.{ts,mts,mjs,js,cjs,cts} file (relative to cwd).
                       Default: search the root dir (or cwd) for \`flue.config.*\`.
                       CLI flags always override values set in the config file.
  --port <number>      Port for the dev server. Default: ${DEFAULT_DEV_PORT}\n  --env <path>         Select one alternate .env-format file for build/dev/run before config loads.
                       Without --env, these commands load <project>/.env when present. Shell values win.
  --print              (flue add/update) Print the raw blueprint Markdown to stdout regardless of whether the caller is an agent.
  --force              (flue init) Overwrite an existing flue.config.* in the target directory.

Examples:
  flue dev --target node
  flue dev --target cloudflare --port 8787
  flue run hello --target node
  flue run hello --target node --input '{"name": "World"}' --env .env.staging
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

Note: set the model in \`defineAgent(() => ({ model: "provider-id/model-id" }))\` or per-call \`{ model: ... }\` on prompt/skill/task.`);
}
const SHARED_PARSE_OPTIONS = {
	input: { type: "string" },
	id: { type: "string" },
	server: { type: "string" },
	header: {
		type: "string",
		multiple: true
	},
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
function parseCommandOptions(command, args, options, allowed, known = allowed) {
	const parsed = parseArgs({
		args,
		options,
		allowPositionals: true,
		strict: false,
		tokens: true
	});
	for (const token of (parsed.tokens ?? []).filter((token) => token.kind === "option")) {
		const optionName = token.name;
		if (!known.has(token.rawName)) fail(`Unknown flag for \`flue ${command}\`: ${token.rawName}`, true);
		if (!allowed.has(token.rawName)) fail(`\`flue ${command}\` does not accept ${token.rawName}.`);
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
		input: stringFlag(values, "input", "Missing value for --input"),
		id: stringFlag(values, "id", "Missing value for --id"),
		server: stringFlag(values, "server", "Missing value for --server"),
		headers: stringListFlag(values, "header", "Missing value for --header"),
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
		console.log(readCliVersion());
		process.exit(0);
	}
	if (command === "add" || command === "update") return parseBlueprintCommandArgs(command, rest);
	if (command === "docs") return parseDocsArgs(rest);
	if (command === "init") return parseInitArgs(rest);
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
	if (command === "run") {
		const flags = parseFlags(command, rest, new Set([
			"--target",
			"--input",
			"--id",
			"--server",
			"--header",
			"--root",
			"--output",
			"--config",
			"--env"
		]));
		const [resource, ...extra] = flags.positionals;
		if (!resource) {
			console.error(`Missing agent or workflow name for ${command} command.`);
			printUsage();
			process.exit(1);
		}
		if (extra.length > 0) {
			console.error(`Unexpected extra arguments for \`flue ${command}\`: ${extra.join(" ")}`);
			printUsage();
			process.exit(1);
		}
		if (flags.input !== void 0) try {
			JSON.parse(flags.input);
		} catch {
			console.error(`Invalid JSON for --input: ${flags.input}`);
			process.exit(1);
		}
		try {
			parseHeaders(flags.headers);
			if (flags.server !== void 0) resolveServerUrl(flags.server);
		} catch (error) {
			fail(error instanceof Error ? error.message : String(error));
		}
		return {
			command,
			resource,
			target: flags.target,
			input: flags.input,
			id: flags.id,
			server: flags.server,
			headers: flags.headers,
			explicitRoot: flags.explicitRoot,
			explicitOutput: flags.explicitOutput,
			configFile: flags.configFile,
			envFile: flags.envFile
		};
	}
	printUsage();
	process.exit(1);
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
function readCliVersion() {
	return JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
}
function devConfigFiles(args) {
	const cwd = process.cwd();
	return resolveConfigCandidates({
		cwd,
		searchFrom: args.explicitRoot ?? cwd,
		configFile: args.configFile
	});
}
async function devCommand(args) {
	const { cfg, envLoader, configPath, viteConfig } = await resolveApplicationCommand(args);
	try {
		await dev({
			root: cfg.root,
			sourceRoot: cfg.sourceRoot,
			version: readCliVersion(),
			output: cfg.output,
			target: cfg.target,
			port: args.port || void 0,
			strictPort: args.port !== 0,
			envFile: envLoader.file,
			envLoader,
			configFiles: devConfigFiles(args),
			configFile: configPath,
			viteConfig,
			onReady: () => process.send?.(INTERNAL_DEV_READY)
		});
	} catch (err) {
		error(`Dev server failed: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
}
function superviseDevCommand(args) {
	const configFiles = devConfigFiles(args);
	const envLoader = loadCliEnvironment(args);
	const envFile = envLoader.file;
	envLoader.restore();
	const watchedFiles = new Set([...configFiles, envFile]);
	const configWatchInterval = 500;
	let child;
	let restartTimer;
	let restartRequested = false;
	let replacementSession = false;
	let sessionReady = false;
	let shuttingDown = false;
	const closeWatchers = () => {
		for (const file of watchedFiles) fs.unwatchFile(file);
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
		const kind = file === envFile ? "env" : "config";
		console.error(`${pc.dim(kind)} ${file} changed; restarting`);
		restartRequested = true;
		if (restartTimer) clearTimeout(restartTimer);
		restartTimer = setTimeout(() => {
			restartTimer = void 0;
			if (!child) startSession(true);
		}, 150);
		child?.kill("SIGTERM");
	};
	for (const file of watchedFiles) fs.watchFile(file, { interval: configWatchInterval }, (current, previous) => {
		if (current.mtimeMs === previous.mtimeMs && current.ctimeMs === previous.ctimeMs && current.size === previous.size && current.ino === previous.ino) return;
		restart(file);
	});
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
let activeExecution;
async function run(args) {
	let resourceKind;
	const lifecycle = createExecutionLifecycle({
		resource: args.resource,
		target: args.target,
		server: args.server,
		headers: args.headers,
		explicitRoot: args.explicitRoot,
		explicitOutput: args.explicitOutput,
		configFile: args.configFile,
		envFile: args.envFile,
		instanceId: args.id,
		onRuntimeOutput: (line) => {
			if (line.trim()) console.error(pc.dim(line));
		},
		onResourceResolved: (resource) => {
			resourceKind = resource.kind;
		}
	});
	activeExecution = lifecycle;
	const presenter = createLineEventPresenter({
		write: (line) => console.error(line),
		dim: pc.dim,
		textHeading: pc.bold("assistant"),
		textIndent: "  "
	});
	try {
		const execution = await lifecycle.start();
		const input = args.input === void 0 ? void 0 : JSON.parse(args.input);
		if (execution.resource.kind === "agent" && input === void 0) throw new Error("[flue] Agent `flue run` requires --input.");
		brandRows("flue run", [
			[execution.resource.kind, execution.resource.name],
			["id", execution.instanceId],
			["target", execution.target],
			["server", execution.baseUrl],
			["config", execution.configPath && execution.root ? displayPath(execution.root, execution.configPath) : void 0],
			["env", execution.envFile && execution.root ? displayPath(execution.root, execution.envFile) : void 0]
		]);
		const target = execution.resource.kind === "agent" ? {
			kind: "agent",
			name: execution.resource.name,
			instanceId: execution.instanceId,
			input: parseAgentInput(input)
		} : {
			kind: "workflow",
			name: execution.resource.name,
			input
		};
		if (target.kind === "agent") {
			console.error("");
			console.error(pc.bold("user"));
			for (const line of target.input.message.split("\n")) console.error(`  ${line}`);
			console.error("");
		}
		let runIdShown = false;
		const completed = await runTarget(execution.client, target, (event) => {
			if (!runIdShown && event.type === "run_start") {
				runIdShown = true;
				row("run", event.runId);
				console.error("");
			}
			presenter.present(event);
		}, lifecycle.signal);
		presenter.flush();
		if (completed.kind === "workflow" && !runIdShown) row("run", completed.runId);
		if (completed.kind === "workflow" && completed.result !== void 0 && completed.result !== null) {
			console.error("");
			console.log(JSON.stringify(completed.result));
		}
		success(`${execution.resource.kind} completed`);
	} catch (err) {
		presenter.flush();
		if (!lifecycle.signal.aborted) {
			error(`${resourceKind === "agent" ? "Agent" : resourceKind === "workflow" ? "Workflow" : "Run"} failed: ${err instanceof Error ? err.message : String(err)}`);
			process.exitCode = 1;
		}
	} finally {
		try {
			await lifecycle.close();
		} finally {
			if (activeExecution === lifecycle) activeExecution = void 0;
		}
	}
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
const DOCS_DESCRIPTION_MAX_LENGTH = 120;
function truncateDocsDescription(description) {
	const characters = [...description];
	if (characters.length <= DOCS_DESCRIPTION_MAX_LENGTH) return description;
	const truncated = characters.slice(0, DOCS_DESCRIPTION_MAX_LENGTH - 1).join("");
	const boundary = truncated.search(/\s+\S*$/u);
	return boundary > 0 ? `${truncated.slice(0, boundary)}…` : "…";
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
		for (const page of pages) {
			process.stdout.write(`${page.path} -- ${page.title}\n`);
			if (page.description && !page.path.startsWith("ecosystem/")) process.stdout.write(`  ${truncateDocsDescription(page.description)}\n`);
		}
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
if (args.command !== "dev") {
	const shutdown = (signal) => {
		if (activeExecution) closeExecutionForSignal(signal, activeExecution).catch((error$1) => {
			error(error$1 instanceof Error ? error$1.message : String(error$1));
		});
		else process.exitCode = signal === "SIGINT" ? 130 : 143;
	};
	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));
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
	else if (args.command === "run") await run(args);
}
main().then(() => {
	if (args.command === "run") process.exit(process.exitCode ?? 0);
}, (err) => {
	error(err instanceof Error ? err.message : String(err));
	if (process.exitCode === void 0) process.exitCode = 1;
	if (args.command === "run") process.exit(process.exitCode);
});
//#endregion
export {};
