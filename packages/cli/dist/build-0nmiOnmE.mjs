import { builtinModules, createRequire } from "node:module";
import * as fs from "node:fs";
import * as path$1 from "node:path";
import { fileURLToPath } from "node:url";
import { packageUpSync } from "package-up";
import pc from "picocolors";
import { randomUUID } from "node:crypto";
import { buildPackagedSkill, parseSkillMarkdown } from "@flue/runtime/internal";
import { normalizePath, transformWithOxc } from "vite";
//#region src/lib/cloudflare-wrangler-merge.ts
/**
* Merge Flue's Cloudflare additions into the user's wrangler config.
*
* Philosophy: the user's wrangler config is the source of truth. Flue contributes
* the pieces it owns (the Worker entrypoint and its generated Durable Object
* bindings) and leaves everything else untouched. The merged result is written
* as the official Vite plugin's input configuration so its output Worker sees
* both.
*
* We delegate configuration parsing and validation to Wrangler, while retaining
* environment blocks in the generated input configuration for the Vite plugin.
* Flue owns Durable Object binding de-duplication and Flue-specific validation
* (compat date floor, required compat flags), but migration history remains
* entirely user-authored.
*/
/** Minimum compatibility_date Flue supports. */
const MIN_COMPATIBILITY_DATE = "2026-04-01";
/** compatibility_flag Flue requires for pi-ai's process.env-based API key lookup. */
const REQUIRED_COMPAT_FLAG = "nodejs_compat";
async function readUserWranglerConfig(root) {
	const candidates = [
		"wrangler.jsonc",
		"wrangler.json",
		"wrangler.toml"
	];
	let foundPath = null;
	for (const name of candidates) {
		const candidate = path$1.join(root, name);
		if (fs.existsSync(candidate)) {
			foundPath = candidate;
			break;
		}
	}
	if (!foundPath) return {
		config: {},
		effectiveConfig: {},
		path: null
	};
	let wrangler;
	try {
		wrangler = await import(createRequire(import.meta.resolve("@cloudflare/vite-plugin")).resolve("wrangler"));
	} catch (err) {
		throw new Error(`[flue] Reading the Cloudflare wrangler config requires the Wrangler version provided by "@cloudflare/vite-plugin".\nUnderlying error: ${err instanceof Error ? err.message : String(err)}`);
	}
	let raw;
	let effective;
	try {
		raw = wrangler.experimental_readRawConfig({ config: foundPath }).rawConfig;
		effective = wrangler.unstable_readConfig({ config: foundPath }, { hideWarnings: true });
	} catch (err) {
		throw new Error(`[flue] Failed to read ${foundPath}: ${err instanceof Error ? err.message : String(err)}`);
	}
	return {
		config: raw,
		effectiveConfig: effective,
		path: foundPath
	};
}
/**
* Validate that the user's wrangler config meets Flue's minimum runtime
* requirements. Throws a clear error describing the fix if it doesn't.
*
* We're intentionally strict here rather than silently massaging bad configs —
* the failure modes when these are wrong (missing nodejs_compat, old
* compat_date) produce confusing runtime errors, and surfacing the problem at
* build time is much friendlier.
*
* Together with `mergeFlueAdditions`, this enforces two invariants on every
* Flue worker:
*   1. `nodejs_compat` is in `compatibility_flags` (added if missing).
*   2. `compatibility_date >= MIN_COMPATIBILITY_DATE` (defaulted if missing).
*
* Those invariants are what let `dev.ts` hardcode `nodejsCompatMode: 'v2'`
* without re-deriving it from the config on every reload.
*/
function validateUserWranglerConfig(read) {
	validateCompatibilitySettings(read.effectiveConfig, null);
	if (typeof read.config.env === "object" && read.config.env !== null) for (const [envName, value] of Object.entries(read.config.env)) {
		if (typeof value !== "object" || value === null) continue;
		validateCompatibilitySettings(value, envName);
	}
}
function validateCompatibilitySettings(config, envName) {
	const keyPrefix = envName === null ? "" : `env.${envName}.`;
	if (Array.isArray(config.compatibility_flags)) {
		if (!config.compatibility_flags.includes(REQUIRED_COMPAT_FLAG)) throw new Error(`[flue] Your wrangler config's "${keyPrefix}compatibility_flags" is missing "${REQUIRED_COMPAT_FLAG}". Flue relies on it at runtime (e.g. for API key resolution via process.env). Add "${REQUIRED_COMPAT_FLAG}" to the list.`);
	}
	if (typeof config.compatibility_date === "string") {
		const userDate = config.compatibility_date;
		if (!/^\d{4}-\d{2}-\d{2}$/.test(userDate)) throw new Error(`[flue] Your wrangler config's "${keyPrefix}compatibility_date" ("${userDate}") is not in YYYY-MM-DD format.`);
		if (userDate < MIN_COMPATIBILITY_DATE) throw new Error(`[flue] Your wrangler config's "${keyPrefix}compatibility_date" is "${userDate}". Flue requires at least "${MIN_COMPATIBILITY_DATE}" for SQLite-backed Durable Object support, nodejs_compat v2, and AsyncLocalStorage. Bump the date (set it to today unless you have a specific reason).`);
	}
}
/**
* Produce the merged wrangler config: start from the user's, layer Flue's
* contributions on top. Pure function — caller handles reading and writing.
*/
function mergeFlueAdditions(userConfig, additions) {
	const merged = { ...userConfig };
	merged.main = additions.main;
	if (typeof merged.name !== "string" || merged.name.length === 0) merged.name = additions.defaultName;
	if (typeof merged.compatibility_date !== "string") merged.compatibility_date = MIN_COMPATIBILITY_DATE;
	const existingFlags = Array.isArray(merged.compatibility_flags) ? merged.compatibility_flags.filter((f) => typeof f === "string") : [];
	if (!existingFlags.includes(REQUIRED_COMPAT_FLAG)) existingFlags.push(REQUIRED_COMPAT_FLAG);
	merged.compatibility_flags = existingFlags;
	const mergeDurableObjectBindings = (config) => {
		const existingDo = typeof config.durable_objects === "object" && config.durable_objects !== null ? config.durable_objects : {};
		const existingBindings = Array.isArray(existingDo.bindings) ? existingDo.bindings : [];
		const existingBindingNames = new Set(existingBindings.filter((b) => typeof b === "object" && b !== null).map((b) => b.name).filter((n) => typeof n === "string"));
		for (const binding of additions.doBindings) {
			if (!existingBindingNames.has(binding.name)) continue;
			const existing = existingBindings.find((b) => {
				if (typeof b !== "object" || b === null) return false;
				return b.name === binding.name;
			});
			if (existing?.class_name !== binding.class_name || existing.script_name !== void 0 || existing.environment !== void 0) throw new Error(`[flue] wrangler.jsonc durable object binding "${binding.name}" is reserved by Flue. Expected a local class_name "${binding.class_name}" binding without script_name or environment.`);
		}
		const flueBindingsToAdd = additions.doBindings.filter((b) => !existingBindingNames.has(b.name));
		config.durable_objects = {
			...existingDo,
			bindings: [...existingBindings, ...flueBindingsToAdd]
		};
	};
	mergeDurableObjectBindings(merged);
	if (typeof merged.env === "object" && merged.env !== null) {
		const environments = { ...merged.env };
		for (const [name, value] of Object.entries(environments)) {
			if (typeof value !== "object" || value === null) continue;
			const environment = { ...value };
			environment.main = additions.main;
			if (Array.isArray(environment.compatibility_flags)) {
				const envFlags = environment.compatibility_flags.filter((f) => typeof f === "string");
				if (!envFlags.includes(REQUIRED_COMPAT_FLAG)) envFlags.push(REQUIRED_COMPAT_FLAG);
				environment.compatibility_flags = envFlags;
			}
			mergeDurableObjectBindings(environment);
			environments[name] = environment;
		}
		merged.env = environments;
	}
	return merged;
}
//#endregion
//#region src/lib/generated-entry-normalization.ts
/** Variable name for a generated-entry agent module import. */
function agentVarName(name, index) {
	return builtModuleVarName("handler", "agent", name, index);
}
/** Variable name for a generated-entry workflow module import. */
function workflowVarName(name, index) {
	return builtModuleVarName("workflow", "workflow", name, index);
}
/** Variable name for a generated-entry channel module import. */
function channelVarName(name, index) {
	return builtModuleVarName("channel", "channel", name, index);
}
function builtModuleVarName(prefix, fallback, name, index) {
	return `${prefix}_${name.replace(/[^a-zA-Z0-9]/g, "_").replace(/^_+|_+$/g, "") || fallback}_${index}`;
}
function generateBuiltModuleNormalizationSource() {
	return `
function normalizeBuiltModules(agentModules, workflowModules, channelModules = {}) {
  const agents = [];
  const workflows = [];
  const channelHandlers = {};
  for (const [name, mod] of Object.entries(agentModules)) {
    if (!mod.default || mod.default.__flueAgentDefinition !== true || typeof mod.default.initialize !== 'function') throw new Error('[flue] Agent "' + name + '" must default-export defineAgent(...).');
    if (mod.route !== undefined && typeof mod.route !== 'function') throw new Error('[flue] Agent "' + name + '" route export must be a callable Hono middleware value.');
    if (mod.attachments !== undefined && typeof mod.attachments !== 'function') throw new Error('[flue] Agent "' + name + '" attachments export must be a callable Hono middleware value.');
    if (mod.description !== undefined && (typeof mod.description !== 'string' || mod.description.trim().length === 0)) throw new Error('[flue] Agent "' + name + '" description export must be a non-empty string.');
    const previous = agents.find((agent) => agent.definition === mod.default);
    if (previous) throw new Error('[flue] Agents "' + previous.name + '" and "' + name + '" default-export the same agent definition value. Use distinct defineAgent(...) values for dispatchable agent modules.');
    const agent = { name, definition: mod.default };
    if (mod.description !== undefined) agent.description = mod.description;
    if (typeof mod.route === 'function') agent.route = mod.route;
    if (typeof mod.attachments === 'function') agent.attachments = mod.attachments;
    agents.push(agent);
  }

  for (const [name, mod] of Object.entries(workflowModules)) {
    assertWorkflowDefinition(mod.default, name);
    if (mod.route !== undefined && typeof mod.route !== 'function') throw new Error('[flue] Workflow "' + name + '" route export must be a callable Hono middleware value.');
    if (mod.runs !== undefined && typeof mod.runs !== 'function') throw new Error('[flue] Workflow "' + name + '" runs export must be a callable Hono middleware value.');
    const previous = workflows.find((workflow) => workflow.definition === mod.default);
    if (previous) throw new Error('[flue] Workflows "' + previous.name + '" and "' + name + '" default-export the same workflow definition value. Use distinct defineWorkflow(...) values for workflow modules.');
    const workflow = { name, definition: mod.default };
    if (typeof mod.route === 'function') workflow.route = mod.route;
    if (typeof mod.runs === 'function') workflow.runs = mod.runs;
    workflows.push(workflow);
  }

  for (const [name, mod] of Object.entries(channelModules)) {
    const channel = mod.channel;
    if (!channel || typeof channel !== 'object' || Array.isArray(channel)) throw new Error('[flue] Channel "' + name + '" must export a created channel as the named "channel" binding.');
    if (!Array.isArray(channel.routes) || channel.routes.length === 0) throw new Error('[flue] Channel "' + name + '" must declare at least one route.');
    const routes = {};
    for (const route of channel.routes) {
      if (!route || typeof route !== 'object' || Array.isArray(route)) throw new Error('[flue] Channel "' + name + '" contains an invalid route declaration.');
      if (typeof route.method !== 'string' || !/^[A-Z]+$/.test(route.method)) throw new Error('[flue] Channel "' + name + '" route method must contain only uppercase ASCII letters.');
      if (typeof route.path !== 'string' || route.path.length < 2 || !route.path.startsWith('/') || route.path.startsWith('//') || route.path.includes('?') || route.path.includes('#')) throw new Error('[flue] Channel "' + name + '" route path must be a non-empty absolute suffix without a query or fragment.');
      const segments = route.path.split('/');
      if (segments.some((segment) => segment === '.' || segment === '..')) throw new Error('[flue] Channel "' + name + '" route path must remain beneath its channel namespace.');
      if (typeof route.handler !== 'function') throw new Error('[flue] Channel "' + name + '" route handler must be callable.');
      const key = route.method + ' ' + route.path;
      if (routes[key] !== undefined) throw new Error('[flue] Channel "' + name + '" declares duplicate route "' + key + '".');
      routes[key] = route.handler;
    }
    channelHandlers[name] = routes;
  }

  return { agents, workflows, channelHandlers };
}

`;
}
//#endregion
//#region src/lib/terminal.ts
const timeFormat = new Intl.DateTimeFormat([], {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hour12: false
});
function devLog(message) {
	console.error(`${pc.dim(timeFormat.format(/* @__PURE__ */ new Date()))} ${message}`);
}
function devServerBanner(version, readyMs, localUrl, agents, workflows, channels) {
	console.error("");
	console.error(`  ${pc.bold(pc.blue(`flue v${version}`))} ${pc.dim(`ready in`)} ${pc.bold(`${readyMs} ms`)}`);
	console.error(`  ${pc.blue(`└─ ${localUrl}`)}`);
	console.error("");
	if (agents.length > 0) console.error(`  ${pc.bold("Agents:".padEnd(13))}${summarizeNames(agents)}`);
	if (workflows.length > 0) console.error(`  ${pc.bold("Workflows:".padEnd(13))}${summarizeNames(workflows)}`);
	if (channels.length > 0) console.error(`  ${pc.bold("Channels:".padEnd(13))}${summarizeNames(channels)}`);
	console.error("");
}
function summarizeNames(names) {
	const visible = names.slice(0, 2).join(", ");
	const remaining = names.length - 2;
	if (remaining <= 0) return visible;
	return `${visible}, ${pc.dim(`+${remaining} ${remaining === 1 ? "other" : "others"}`)}`;
}
function brand(lines) {
	const mark = [
		pc.blue(" ▗ "),
		pc.blue(" ▚ "),
		pc.blue(" ▘ ")
	];
	return lines.map((line, index) => `${mark[index]} ${line}`).join("\n");
}
function brandRows(title, rows) {
	const visible = rows.filter((row) => row[1] !== void 0 && row[1] !== "");
	const mark = [
		pc.blue(" ▗ "),
		pc.blue(" ▚ "),
		pc.blue(" ▘ ")
	];
	console.error(`${mark[0]} ${pc.bold(title)}`);
	visible.forEach(([label, value], index) => {
		const prefix = mark[index + 1] ?? "   ";
		console.error(`${prefix} ${pc.dim(label.padEnd(10))}${value}`);
	});
}
function row(label, value) {
	if (!value) return;
	console.error(`    ${pc.dim(label.padEnd(10))}${value}`);
}
function section(title, values) {
	if (values.length === 0) return;
	console.error("");
	console.error(`    ${pc.bold(title)}`);
	for (const value of values) console.error(`      ${value}`);
}
function note(message) {
	console.error(`    ${pc.dim(message)}`);
}
function error(message) {
	console.error(`${pc.bold("Error")}: ${message}`);
}
function success(message) {
	console.error(`${pc.blue("done")} ${message}`);
}
//#endregion
//#region src/lib/build-plugin-cloudflare.ts
/** Cloudflare build plugin. Produces a Worker + DO entry point for workflow runs and agent interactions. */
var CloudflarePlugin = class {
	name = "cloudflare";
	bundle = "vite-cloudflare";
	entryFilename = "_entry.ts";
	async generateEntryPoint(ctx) {
		const { agents, appEntry, channels, cloudflareEntry, workflows } = ctx;
		const temporaryLocalExposure = JSON.stringify(ctx.temporaryLocalExposure);
		validateCloudflareAgentNames(ctx);
		validateCloudflareExportNames(ctx);
		if (ctx.dbEntry) throw new Error("[flue] Custom persistence (db.ts) is not supported on the Cloudflare target. Cloudflare agents use Durable Object SQLite automatically. Remove the db.ts file or move it outside the source root.");
		const agentImports = agents.map((a, index) => {
			return `import * as ${agentVarName(a.name, index)} from ${JSON.stringify(a.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const agentModuleEntries = agents.map((a, index) => `  ${JSON.stringify(a.name)}: ${agentVarName(a.name, index)},`).join("\n");
		const workflowImports = workflows.map((workflow, index) => {
			return `import * as ${workflowVarName(workflow.name, index)} from ${JSON.stringify(workflow.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const workflowModuleEntries = workflows.map((workflow, index) => `  ${JSON.stringify(workflow.name)}: ${workflowVarName(workflow.name, index)},`).join("\n");
		const channelImports = channels.map((channel, index) => {
			return `import * as ${channelVarName(channel.name, index)} from ${JSON.stringify(channel.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const channelModuleEntries = channels.map((channel, index) => `  ${JSON.stringify(channel.name)}: ${channelVarName(channel.name, index)},`).join("\n");
		const agentClasses = agents.map((agent, index) => `const agentExtension${index} = resolveCloudflareExtension(agentModules[${JSON.stringify(agent.name)}], ${JSON.stringify(agent.name)}, 'Agent');
const ${agentClassName(agent.name)} = class ${agentClassName(agent.name)} extends agentExtension${index}.base(Agent) {
  constructor(ctx, env) {
    const prepared = cloudflareAgents.prepare({ storage: ctx.storage, className: ${JSON.stringify(agentClassName(agent.name))}, agentName: ${JSON.stringify(agent.name)} });
    super(ctx, env);
    cloudflareAgents.attach(this, prepared);
  }

  onStart(props) {
    return cloudflareAgents.onStart(this, () => typeof super.onStart === 'function' ? super.onStart(props) : undefined);
  }

  __flueWakeAgentSubmissions() {
    return cloudflareAgents.wakeSubmissions(this);
  }

  onRequest(request) {
    return cloudflareAgents.onRequest(this, request);
  }

  onFiberRecovered(ctx) {
    return cloudflareAgents.onFiberRecovered(this, ctx, () => typeof super.onFiberRecovered === 'function' ? super.onFiberRecovered(ctx) : undefined);
  }
};
const Wrapped${agentClassName(agent.name)} = agentExtension${index}.wrap(${agentClassName(agent.name)});
export { Wrapped${agentClassName(agent.name)} as ${agentClassName(agent.name)} };`).join("\n\n");
		const workflowClasses = workflows.map((workflow, index) => `const workflowExtension${index} = resolveCloudflareExtension(workflowModules[${JSON.stringify(workflow.name)}], ${JSON.stringify(workflow.name)}, 'Workflow');
const ${workflowClassName(workflow.name)} = class ${workflowClassName(workflow.name)} extends workflowExtension${index}.base(Agent) {
  async onRequest(request) {
    return dispatchWorkflow(request, this, ${JSON.stringify(workflow.name)});
  }

  async onFiberRecovered(ctx) {
    if (ctx.name?.startsWith('flue:workflow:')) {
      return handleFlueWorkflowFiberRecovered(ctx, this, ${JSON.stringify(workflow.name)});
    }
    if (typeof super.onFiberRecovered === 'function') {
      return super.onFiberRecovered(ctx);
    }
  }
};
const Wrapped${workflowClassName(workflow.name)} = workflowExtension${index}.wrap(${workflowClassName(workflow.name)});
export { Wrapped${workflowClassName(workflow.name)} as ${workflowClassName(workflow.name)} };`).join("\n\n");
		const agentIdentityEntries = agents.map((agent) => `  ${JSON.stringify(agent.name)}: { bindingName: ${JSON.stringify(agentBindingName(agent.name))}, className: ${JSON.stringify(agentClassName(agent.name))} },`).join("\n");
		const workflowIdentityEntries = workflows.map((workflow) => `  ${JSON.stringify(workflow.name)}: { bindingName: ${JSON.stringify(workflowBindingName(workflow.name))}, className: ${JSON.stringify(workflowClassName(workflow.name))} },`).join("\n");
		const userAppImport = appEntry ? `import userApp from ${JSON.stringify(appEntry.replace(/\\/g, "/"))};` : "";
		const userCloudflareImport = cloudflareEntry ? `import * as userCloudflareModule from ${JSON.stringify(cloudflareEntry.replace(/\\/g, "/"))};` : "";
		const userCloudflareReExport = cloudflareEntry ? `export * from ${JSON.stringify(cloudflareEntry.replace(/\\/g, "/"))};` : "";
		const userCloudflareValue = cloudflareEntry ? "userCloudflareModule" : "{}";
		const reservedCloudflareExportNames = [
			...agents.map((agent) => agentClassName(agent.name)),
			...workflows.map((workflow) => workflowClassName(workflow.name)),
			"FlueRegistry"
		];
		return `
// Auto-generated by flue (target: cloudflare)
import { env } from 'cloudflare:workers';
import { Agent, getAgentByName } from 'agents';
import {
  Bash,
  InMemoryFs,
  admitDetachedWorkflow,
  assertWorkflowDefinition,
  createFlueContext,
  createSqlRunStore,
  CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH,
  createCloudflareAgentRuntime,
  createSqlConversationStores,
  SqliteEventStreamStore,
  bashFactoryToSessionEnv,
  resolveModel,
  handleWorkflowRequest,
  handleRunRouteRequest,
  handleStreamRead,
  handleStreamHead,
  failRecoveredRun,
  generateWorkflowRunId,
  configureFlueRuntime,
  createDefaultFlueApp,
  hasRegisteredProvider,
  installDevLifecycleLogger,
} from '@flue/runtime/internal';
import {
  runWithCloudflareContext,
  getCloudflareAIBindingApiProvider,
  FlueRegistry,
  createCloudflareRunIndex,
  createCloudflareRunStore,
  resolveCloudflareExtension,
} from '@flue/runtime/cloudflare/internal';
import { registerApiProvider, registerProvider } from '@flue/runtime';

${agentImports}
${workflowImports}
${channelImports}
${userAppImport}
${userCloudflareImport}
${userCloudflareReExport}

// ─── Internal provider registrations ────────────────────────────────────────
// User \`app.ts\` imports are hoisted above this body, so a user-supplied
// \`registerProvider('cloudflare', ...)\` runs first; the guard below
// preserves it. The runtime routes registrations without an explicit
// \`gateway\` through Cloudflare's default AI Gateway.

registerApiProvider(getCloudflareAIBindingApiProvider());

if (!hasRegisteredProvider('cloudflare')) {
  registerProvider('cloudflare', {
    api: 'cloudflare-ai-binding',
    binding: env.AI,
  });
}

// ─── Config ─────────────────────────────────────────────────────────────────

${generateBuiltModuleNormalizationSource()}
const agentModules = {
${agentModuleEntries}
};
const workflowModules = {
${workflowModuleEntries}
};
const channelModules = {
${channelModuleEntries}
};
const { agents, workflows, channelHandlers } = normalizeBuiltModules(agentModules, workflowModules, channelModules);
const agentIdentities = {
${agentIdentityEntries}
};
const workflowIdentities = {
${workflowIdentityEntries}
};

const userCloudflare = ${userCloudflareValue};
const reservedCloudflareExportNames = new Set(${JSON.stringify(reservedCloudflareExportNames)});
for (const name of Object.keys(userCloudflare)) {
  if (name === 'default') continue;
  if (reservedCloudflareExportNames.has(name)) {
    throw new Error('[flue] cloudflare.ts export "' + name + '" conflicts with a Flue-generated Worker export. Rename the authored export.');
  }
}
const cloudflareHandlers = 'default' in userCloudflare ? userCloudflare.default : {};
if (typeof cloudflareHandlers !== 'object' || cloudflareHandlers === null || Array.isArray(cloudflareHandlers)) {
  throw new Error('[flue] cloudflare.ts default export must be an object containing non-HTTP Worker handlers.');
}
if ('fetch' in cloudflareHandlers) {
  throw new Error('[flue] cloudflare.ts default export must not define fetch. Use app.ts for custom HTTP handling.');
}

// ─── Sandbox Environments ───────────────────────────────────────────────────

/**
 * Create an empty in-memory sandbox (default).
 */
async function createDefaultEnv() {
  const fs = new InMemoryFs();
  return bashFactoryToSessionEnv(() => new Bash({
    fs,
    network: { dangerouslyAllowFullInternetAccess: true },
  }));
}

const INTERNAL_DISPATCH_PATH = CLOUDFLARE_AGENT_INTERNAL_DISPATCH_PATH;
const INTERNAL_WORKFLOW_INVOKE_PATH = '/_flue/internal/workflow-invoke';
const dispatchQueue = {
  async enqueue(input) {
    const identity = agentIdentities[input.agent];
    const binding = env?.[identity?.bindingName];
    if (!binding) throw new Error('[flue] dispatch() target agent "' + input.agent + '" Durable Object binding is unavailable.');
    const response = await fetchAgent(binding, input.id, new Request('https://flue.invalid' + INTERNAL_DISPATCH_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }));
    if (!response.ok) throw new Error('[flue] dispatch() target agent "' + input.agent + '" rejected durable admission with status ' + response.status + '.');
    return response.json();
  },
};

function createAgentContextForRequest({ executionStore, instance, agentName, request, initialEventIndex, dispatchId }) {
  return createFlueContext({
    id: instance.name,
    agentName,
    env: instance?.env ?? {},
    req: request,
    initialEventIndex,
    dispatchId,
    agentConfig: { resolveModel },
    createDefaultEnv,
    submissionStore: executionStore.submissions,
  });
}

function createWorkflowContextForRequest({ runId, request, initialEventIndex }, doInstance) {
  return createFlueContext({
    id: runId,
    runId,
    env: doInstance?.env ?? {},
    req: request,
    initialEventIndex,
    agentConfig: { resolveModel },
    createDefaultEnv,
  });
}

function createRunStoreForRequest(doInstance) {
  // Composite run store: per-workflow-DO records plus the FlueRegistry
  // index DO for cross-deployment lookup/listing.
  const sql = doInstance?.ctx?.storage?.sql;
  if (!sql) {
    throw new Error('[flue] Durable Object SQLite storage is unavailable — cannot create the run store. Flue Durable Object classes require SQLite-backed storage.');
  }
  return createCloudflareRunStore(createSqlRunStore(sql), doInstance?.env?.FLUE_REGISTRY);
}

// Falls back to the worker-level env so ambient callers (the listRuns()/
// getRun() primitives, which have no request scope) reach the index too.
function createRunIndexForRequest(reqEnv) {
  return createCloudflareRunIndex((reqEnv ?? env)?.FLUE_REGISTRY);
}

async function fetchAgent(binding, instanceId, request) {
  return (await getAgentByName(binding, instanceId)).fetch(request);
}

function runWithInstanceContext(doInstance, identity, fn) {
  return runWithCloudflareContext(
    {
      env: doInstance.env,
      storage: doInstance.ctx.storage,
      durableObjectIdentity: createDurableObjectIdentity(doInstance, identity),
    },
    fn,
  );
}

function createDurableObjectIdentity(doInstance, identity) {
  return {
    bindingName: identity.bindingName,
    className: identity.className,
    name: doInstance.name,
    id: doInstance.ctx.id.toString(),
  };
}

const eventStreamStores = new WeakMap();
const conversationStores = new WeakMap();

function createConversationStoresForInstance(doInstance) {
  const existing = conversationStores.get(doInstance);
  if (existing) return existing;
  const stores = createSqlConversationStores(doInstance?.ctx?.storage);
  conversationStores.set(doInstance, stores);
  return stores;
}

function createEventStreamStoreForInstance(doInstance) {
  const existing = eventStreamStores.get(doInstance);
  if (existing) return existing;
  const sql = doInstance?.ctx?.storage?.sql;
  if (!sql) {
    throw new Error('[flue] Durable Object SQLite storage is unavailable — cannot create the event stream store. Flue Durable Object classes require SQLite-backed storage.');
  }
  const store = new SqliteEventStreamStore(sql);
  eventStreamStores.set(doInstance, store);
  return store;
}

const devLifecycle = import.meta.env.DEV ? installDevLifecycleLogger() : undefined;
const cloudflareAgents = createCloudflareAgentRuntime({
  agents,
  createContext: createAgentContextForRequest,
  runWithInstanceContext: (instance, agentName, fn) => runWithInstanceContext(instance, agentRuntimeIdentity(agentName), fn),
  onInteractionStart: devLifecycle?.onAgentInteractionStart,
});

function assertAgentsDurabilityApi(doInstance, method) {
  if (typeof doInstance[method] !== 'function') {
		throw new Error(
			'[flue] The installed "agents" package does not provide the required Cloudflare Agents SDK method "' +
				method +
				'". Install or upgrade the "agents" package in your project.',
		);
	}
}

async function handleFlueWorkflowFiberRecovered(ctx, doInstance, workflowName) {
  if (!ctx.name || ctx.name !== 'flue:workflow:' + doInstance.name) return;
  const interruptedRunId = doInstance.name;
  const runStore = createRunStoreForRequest(doInstance);
  await failRecoveredRun({
    workflowName,
    runId: interruptedRunId,
    request: new Request('https://flue.invalid/workflows/' + encodeURIComponent(workflowName), { method: 'POST' }),
    error: new Error('Flue workflow execution was interrupted. Start a new workflow run explicitly if retry is appropriate.'),
    runStore,
    eventStreamStore: createEventStreamStoreForInstance(doInstance),
    createContext: (options) => createWorkflowContextForRequest(options, doInstance),
  });
}

async function dispatchWorkflow(request, doInstance, workflowName) {
  // The DO room name is the workflow instance id. For workflows that
  // equals the run id (one run per instance), so callers reach this DO
  // either by starting a new run (POST /workflows/:name → routed by the
  // outer worker) or by hitting a /runs/:runId subroute on an existing
  // instance.
  const instanceId = doInstance.name;
  const runRoute = parseRunRoute(request);
  if (runRoute) {
    // DS stream read (GET/HEAD on /runs/:runId) — use EventStreamStore.
    if (runRoute.action === 'ds-stream') {
      const store = createEventStreamStoreForInstance(doInstance);
      const streamPath = 'runs/' + runRoute.runId;
      if (request.method === 'HEAD') return await handleStreamHead(store, streamPath);
      return handleStreamRead({ store, path: streamPath, request });
    }
    return handleRunRouteRequest({
      workflowName,
      runId: instanceId,
      runStore: createRunStoreForRequest(doInstance),
    });
  }

  const workflow = workflows.find((record) => record.name === workflowName)?.definition;
  if (!workflow) return null;
  const identity = workflowRuntimeIdentity(workflowName);
  if (request.method === 'POST' && new URL(request.url).pathname === INTERNAL_WORKFLOW_INVOKE_PATH) {
    const { input } = await request.json();
    return runWithInstanceContext(doInstance, identity, async () => {
      const receipt = await admitDetachedWorkflow({
        workflowName,
        runId: instanceId,
        workflow,
        input,
        request,
        runStore: createRunStoreForRequest(doInstance),
        eventStreamStore: createEventStreamStoreForInstance(doInstance),
        createContext: (options) => createWorkflowContextForRequest(options, doInstance),
        startWorkflowAdmission: (runId, run) => {
          assertAgentsDurabilityApi(doInstance, 'runFiber');
          const admission = Promise.withResolvers();
          const completion = doInstance.runFiber('flue:workflow:' + runId, () => {
            admission.resolve();
            return runWithInstanceContext(doInstance, identity, run);
          });
          completion.catch(admission.reject);
          return { admitted: admission.promise, completion };
        },
      });
      return new Response(JSON.stringify(receipt), { status: 202, headers: { 'content-type': 'application/json' } });
    });
  }
  if (!parseWorkflowStart(request, workflowName)) return null;
  return runWithInstanceContext(doInstance, identity, () => handleWorkflowRequest({
      request,
      workflowName,
      runId: instanceId,
      workflow,
      runStore: createRunStoreForRequest(doInstance),
      eventStreamStore: createEventStreamStoreForInstance(doInstance),
      createContext: (options) => createWorkflowContextForRequest(options, doInstance),
      startWorkflowAdmission: (runId, run) => {
        assertAgentsDurabilityApi(doInstance, 'runFiber');
        const admission = Promise.withResolvers();
        const completion = doInstance.runFiber('flue:workflow:' + runId, () => {
          admission.resolve();
          return runWithInstanceContext(doInstance, identity, run);
        });
        completion.catch(admission.reject);
        return { admitted: admission.promise, completion };
      },
    }));
}



function workflowRuntimeIdentity(workflowName) {
  return workflowIdentities[workflowName];
}

function agentRuntimeIdentity(agentName) {
  return agentIdentities[agentName];
}

function parseWorkflowStart(request, workflowName) {
  if (request.method !== 'POST') return false;
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2 || segments[segments.length - 2] !== 'workflows') return false;
  return decodeURIComponent(segments[segments.length - 1] || '') === workflowName;
}

function parseRunRoute(request) {
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2 || segments[segments.length - 2] !== 'runs') return null;
  let runId;
  try {
    runId = decodeURIComponent(segments[segments.length - 1] || '');
  } catch {
    return null;
  }
  if (!runId) return null;
  // GET /runs/:runId?meta → run-record view; GET/HEAD otherwise → DS
  // stream read. The outer worker rejects other methods before
  // forwarding, so nothing else routes here.
  if (request.method === 'GET' && url.searchParams.has('meta')) return { action: 'get', runId };
  if (request.method === 'GET' || request.method === 'HEAD') return { action: 'ds-stream', runId };
  return null;
}

// ─── Per-Agent / Per-Workflow Durable Object Classes ──────────────────────

${agentClasses}
${workflowClasses}

export { FlueRegistry };

// ─── Runtime seed ───────────────────────────────────────────────────────────

configureFlueRuntime({
  target: 'cloudflare',
  devMode: import.meta.env.DEV,
  temporaryLocalExposure: ${temporaryLocalExposure},
  agents,
  workflows,
  dispatchQueue,
  admitWorkflow: async ({ workflowName, input }) => {
    const identity = workflowIdentities[workflowName];
    const binding = env?.[identity?.bindingName];
    if (!binding) throw new Error('[flue] invoke() target workflow Durable Object binding is unavailable.');
    const runId = generateWorkflowRunId();
    const response = await fetchAgent(binding, runId, new Request('https://flue.invalid' + INTERNAL_WORKFLOW_INVOKE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input }),
    }));
    if (!response.ok) throw new Error('[flue] invoke() target workflow rejected durable admission with status ' + response.status + '.');
    return response.json();
  },
  channelHandlers,
  routeAgentRequest: async (request, reqEnv, target) => {
    const binding = reqEnv?.[agentIdentities[target.agentName]?.bindingName];
    if (!binding) return null;
    return fetchAgent(binding, target.instanceId, request);
  },
  routeWorkflowRequest: async (request, reqEnv, target) => {
    const binding = reqEnv?.[workflowIdentities[target.workflowName]?.bindingName];
    if (!binding) return null;
    return fetchAgent(binding, target.instanceId, request);
  },
  createRunIndexForRequest,
  routeRunRequest: async (request, reqEnv, target) => {
    // reqEnv is undefined for ambient callers (the getRun() primitive);
    // fall back to the worker-level env.
    const binding = (reqEnv ?? env)?.[workflowIdentities[target.workflowName]?.bindingName];
    if (!binding) return null;
    return fetchAgent(binding, target.runId, request);
  },
});

// ─── App composition ────────────────────────────────────────────────────────

${appEntry ? `// User-supplied app.ts. Their default export owns the entire request
// pipeline — the worker just verifies a fetch method exists and pipes
// through. The default flue() handler is available for them to mount
// however they want; this file does not impose a composition.
const flueApp = userApp;
if (!flueApp || typeof flueApp.fetch !== 'function') {
  throw new Error(
    '[flue] app.ts default export must be a Hono app or an object with a fetch(request, env, ctx) method.'
  );
}` : `// No app.ts: build the default app via @flue/runtime so the generated entry
// stays \`hono\`-free (users only need hono in their node_modules when
// they author their own app.ts). The default mounts \`flue()\` at root
// and renders canonical Flue envelopes for unmatched paths.
const flueApp = createDefaultFlueApp();`}

export default {
  ...cloudflareHandlers,
  fetch(request, env, ctx) {
    return flueApp.fetch(request, env, ctx);
  },
};
`;
	}
	async viteInputs(ctx) {
		const flueBindings = ctx.agents.map((agent) => ({
			name: agentBindingName(agent.name),
			class_name: agentClassName(agent.name)
		}));
		for (const workflow of ctx.workflows) flueBindings.push({
			name: workflowBindingName(workflow.name),
			class_name: workflowClassName(workflow.name)
		});
		flueBindings.push({
			name: "FLUE_REGISTRY",
			class_name: "FlueRegistry"
		});
		const { config: userConfig, effectiveConfig, path: userConfigPath } = await readUserWranglerConfig(ctx.root);
		if (userConfigPath && ctx.log !== "silent") note(`wrangler ${userConfigPath}`);
		validateUserWranglerConfig({
			config: userConfig,
			effectiveConfig
		});
		const merged = mergeFlueAdditions(userConfig, {
			defaultName: path$1.basename(ctx.root) || "flue-agents",
			main: ".flue-vite/_entry.ts",
			doBindings: flueBindings
		});
		if (typeof merged.$schema !== "string") merged.$schema = "./node_modules/wrangler/config-schema.json";
		return { wranglerConfig: JSON.stringify(merged, null, 2) };
	}
};
const CLOUDFLARE_AGENT_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
function validateCloudflareExportNames(ctx) {
	const entries = [
		...ctx.agents.map((agent) => ({
			name: agentClassName(agent.name),
			source: `agent "${agent.name}"`
		})),
		...ctx.workflows.map((workflow) => ({
			name: workflowClassName(workflow.name),
			source: `workflow "${workflow.name}"`
		})),
		{
			name: "FlueRegistry",
			source: "Flue registry"
		}
	];
	const sourcesByName = /* @__PURE__ */ new Map();
	for (const entry of entries) {
		const sources = sourcesByName.get(entry.name) ?? [];
		sources.push(entry.source);
		sourcesByName.set(entry.name, sources);
	}
	const conflicts = [...sourcesByName].filter(([, sources]) => sources.length > 1).map(([name, sources]) => `"${name}" (${sources.join(", ")})`).join(", ");
	if (!conflicts) return;
	throw new Error(`[flue] Cloudflare target generated conflicting Worker export name(s): ${conflicts}. Rename the conflicting agent or workflow file.`);
}
function validateCloudflareAgentNames(ctx) {
	const invalidAgents = ctx.agents.filter((agent) => !CLOUDFLARE_AGENT_NAME_PATTERN.test(agent.name));
	const invalidWorkflows = ctx.workflows.filter((workflow) => !CLOUDFLARE_AGENT_NAME_PATTERN.test(workflow.name));
	if (invalidAgents.length === 0 && invalidWorkflows.length === 0) return;
	const invalidList = [...invalidAgents.map((agent) => `${path$1.relative(ctx.root, agent.filePath)} (agent: ${agent.name})`), ...invalidWorkflows.map((workflow) => `${path$1.relative(ctx.root, workflow.filePath)} (workflow: ${workflow.name})`)].join(", ");
	throw new Error(`[flue] Cloudflare target requires agent and workflow filenames to use lower-kebab-case so generated Durable Object identifiers remain predictable. Invalid file(s): ${invalidList}. Rename them to match ${CLOUDFLARE_AGENT_NAME_PATTERN}.`);
}
function agentClassName(name) {
	return `Flue${pascalCaseName(name)}Agent`;
}
function workflowClassName(name) {
	return `Flue${pascalCaseName(name)}Workflow`;
}
function agentBindingName(name) {
	return `FLUE_${name.replace(/-/g, "_").toUpperCase()}_AGENT`;
}
function workflowBindingName(name) {
	return `FLUE_${name.replace(/-/g, "_").toUpperCase()}_WORKFLOW`;
}
function pascalCaseName(name) {
	return name.split(/[-_]/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
}
//#endregion
//#region src/lib/build-plugin-node.ts
/** Node.js build plugin. Produces a server for workflow runs and agent interactions. */
var NodePlugin = class {
	name = "node";
	bundle = "vite";
	generateEntryPoint(ctx) {
		return `${this.generateRuntimeEntryPoint(ctx, { deployment: true })}
const lifecycle = await startFlueNodeServer({
  port: parseInt(process.env.PORT || '3000', 10),
});
async function stop(exitCode) {
  setTimeout(() => {
    console.error('[flue] Shutdown timed out, exiting.');
    process.exit(exitCode);
  }, 60_000).unref();
  await lifecycle.stop();
  process.exit(exitCode);
}
process.on('SIGINT', () => { void stop(130); });
process.on('SIGTERM', () => { void stop(143); });
process.on('disconnect', () => { void stop(0); });
`;
	}
	generateRuntimeEntryPoint(ctx, options = {}) {
		const { agents, appEntry, channels, dbEntry, workflows } = ctx;
		const temporaryLocalExposure = JSON.stringify(ctx.temporaryLocalExposure);
		const agentImports = agents.map((a, index) => {
			return `import * as ${agentVarName(a.name, index)} from ${JSON.stringify(a.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const workflowImports = workflows.map((workflow, index) => {
			return `import * as ${workflowVarName(workflow.name, index)} from ${JSON.stringify(workflow.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const channelImports = channels.map((channel, index) => {
			return `import * as ${channelVarName(channel.name, index)} from ${JSON.stringify(channel.filePath.replace(/\\/g, "/"))};`;
		}).join("\n");
		const agentModuleEntries = agents.map((a, index) => `  ${JSON.stringify(a.name)}: ${agentVarName(a.name, index)},`).join("\n");
		const workflowModuleEntries = workflows.map((workflow, index) => `  ${JSON.stringify(workflow.name)}: ${workflowVarName(workflow.name, index)},`).join("\n");
		const channelModuleEntries = channels.map((channel, index) => `  ${JSON.stringify(channel.name)}: ${channelVarName(channel.name, index)},`).join("\n");
		const userAppImport = "";
		const userAppLoad = appEntry ? `const { default: userApp } = await import(${JSON.stringify(appEntry.replace(/\\/g, "/"))});` : "";
		const userDbImport = dbEntry ? `import userPersistenceAdapter from ${JSON.stringify(dbEntry.replace(/\\/g, "/"))};` : "";
		const builtModuleNormalizationSource = generateBuiltModuleNormalizationSource();
		return `
// Auto-generated by flue (target: node)
import { AsyncLocalStorage } from 'node:async_hooks';
import { format } from 'node:util';
${options.deployment ? "import { serve } from '@hono/node-server';" : ""}
import { sqlite } from '@flue/runtime/node';
import {
  Bash,
  InMemoryFs,
  admitDetachedWorkflow,
  assertWorkflowDefinition,
  createFlueContext,
  createNodeAgentCoordinator,
  createNodeDispatchQueue,
  createRuntimeActivityGate,
  createInstrumentationOwner,
  runWithInstrumentationOwner,
  bashFactoryToSessionEnv,
  resolveModel,
  configureFlueRuntime,
  createDefaultFlueApp,
  installDevLifecycleLogger,
} from '@flue/runtime/internal';
${agentImports}
${workflowImports}
${channelImports}
${userAppImport}
${userDbImport}

// ─── Config ─────────────────────────────────────────────────────────────────

${builtModuleNormalizationSource}
const agentModules = {
${agentModuleEntries}
};
const workflowModules = {
${workflowModuleEntries}
};
const channelModules = {
${channelModuleEntries}
};
const normalized = normalizeBuiltModules(agentModules, workflowModules, channelModules);
const { agents, workflows, channelHandlers } = normalized;

// ─── Sandbox Environments ───────────────────────────────────────────────────

/**
 * Create an empty in-memory sandbox (default).
 * Uses InMemoryFs (no real filesystem access) with sensible defaults:
 * cwd = /home/user, /tmp exists, /bin and /usr/bin exist.
 */
async function createDefaultEnv() {
  const fs = new InMemoryFs();
  return bashFactoryToSessionEnv(() => new Bash({
    fs,
    network: { dangerouslyAllowFullInternetAccess: true },
  }));
}

export async function loadFlueNodeApplication(options = {}) {
  const runtimeEnv = options.env ?? process.env;
  const isLocalMode = options.local === true;
  const outputContext = new AsyncLocalStorage();
  const originalConsole = new Map();
  let outputRestored = false;
  const restoreOutput = () => {
    if (outputRestored) return;
    outputRestored = true;
    for (const [method, original] of originalConsole) console[method] = original;
  };
  if (options.onOutput) {
    for (const method of ['log', 'info', 'debug', 'warn', 'error']) {
      const original = console[method];
      originalConsole.set(method, original);
      console[method] = (...args) => {
        if (!outputContext.getStore()) return original.apply(console, args);
        outputContext.exit(() => options.onOutput({
          stream: method === 'warn' || method === 'error' ? 'stderr' : 'stdout',
          line: format(...args),
        }));
      };
    }
  }
  const runInRuntime = (fn) => outputContext.run(true, fn);
  const instrumentationOwner = createInstrumentationOwner();
  let devLifecycle;
  let persistenceAdapter;
  let agentCoordinator;
  try {
  return await runInRuntime(() => runWithInstrumentationOwner(instrumentationOwner, async () => {
  devLifecycle = isLocalMode && options.internalDevLogs === true ? installDevLifecycleLogger() : undefined;
  ${userAppLoad}
${dbEntry ? `// Custom persistence from db.ts. connect() is awaited once at startup so
// an unreachable or misconfigured database fails at boot, not inside the
// first request.
if (!userPersistenceAdapter || typeof userPersistenceAdapter.connect !== 'function') {
  throw new Error('[flue] db.ts must default-export a PersistenceAdapter with a connect() method.');
}
let executionStore;
let runStore;
let eventStreamStore;
let conversationStreamStore;
let attachmentStore;
try {
  if (userPersistenceAdapter.migrate) await userPersistenceAdapter.migrate();
  const stores = await userPersistenceAdapter.connect();
  if (!stores || typeof stores !== 'object') {
    throw new Error('connect() must return { executionStore, runStore, eventStreamStore }.');
  }
  ({ executionStore, runStore, eventStreamStore, conversationStreamStore, attachmentStore } = stores);
  if (!executionStore || typeof executionStore.submissions?.getSubmission !== 'function') {
    throw new Error('connect() must return an executionStore with submissions.');
  }
  if (!runStore || typeof runStore.createRun !== 'function' || typeof runStore.listRuns !== 'function') {
    throw new Error('connect() must return a runStore.');
  }
  if (!eventStreamStore || typeof eventStreamStore.appendEvent !== 'function' || typeof eventStreamStore.readEvents !== 'function') {
    throw new Error('connect() must return an eventStreamStore.');
  }
  if (!conversationStreamStore || typeof conversationStreamStore.append !== 'function' || typeof conversationStreamStore.acquireProducer !== 'function') {
    throw new Error('connect() must return a conversationStreamStore.');
  }
  if (!attachmentStore || typeof attachmentStore.put !== 'function' || typeof attachmentStore.get !== 'function') {
    throw new Error('connect() must return an attachmentStore.');
  }
} catch (error) {
  throw new Error('[flue] Failed to initialize persistence from db.ts: ' + (error instanceof Error ? error.message : error), { cause: error });
}` : `// Default persistence for Node — in-memory SQLite, process lifetime.
// Under local \`flue dev\`, FLUE_DEV_SQLITE_PATH points this at a disk file so
// conversation history survives HMR reloads (the CLI resets that file on each
// cold dev start). Ignored outside local mode, so deployed Node stays in-memory.
const defaultAdapter = sqlite(isLocalMode && runtimeEnv.FLUE_DEV_SQLITE_PATH ? runtimeEnv.FLUE_DEV_SQLITE_PATH : undefined);
if (defaultAdapter.migrate) await defaultAdapter.migrate();
const { executionStore, runStore, eventStreamStore, conversationStreamStore, attachmentStore } = await defaultAdapter.connect();`}
persistenceAdapter = ${dbEntry ? `userPersistenceAdapter` : `defaultAdapter`};
const activityGate = createRuntimeActivityGate();
agentCoordinator = createNodeAgentCoordinator({
  submissions: executionStore.submissions,
  agents,
  createContext: createAgentContextForRequest,
  conversationStreamStore,
  attachmentStore,
  onInteractionStart: devLifecycle?.onAgentInteractionStart,
  activityGate,
});
const dispatchQueue = createNodeDispatchQueue(agentCoordinator);

function createAgentContextForRequest({ id, agentName, request, initialEventIndex, dispatchId }) {
  return createFlueContext({
    id,
    agentName,
    dispatchId,
    initialEventIndex,
    env: runtimeEnv,
    req: request,
    agentConfig: { resolveModel },
    createDefaultEnv,
    submissionStore: executionStore.submissions,
  });
}

function createWorkflowContextForRequest({ runId, request, initialEventIndex }) {
  return createFlueContext({
    id: runId,
    runId,
    initialEventIndex,
    env: runtimeEnv,
    req: request,
    agentConfig: { resolveModel },
    createDefaultEnv,
    submissionStore: executionStore.submissions,
  });
}

// ─── Runtime seed ───────────────────────────────────────────────────────────

// Seed the public flue() sub-app before this loaded application is installed
// into its listener. User app.ts files that call flue() at module evaluation
// remain safe because Hono routes read this configuration when requests arrive.
configureFlueRuntime({
  target: 'node',
  devMode: isLocalMode,
  temporaryLocalExposure: ${temporaryLocalExposure},
  agents,
  workflows,
  createAgentAdmission: (agentName, instanceId) =>
    agentCoordinator.createAdmission(agentName, instanceId),
  abortAgentInstance: (agentName, instanceId) =>
    agentCoordinator.abortInstance(agentName, instanceId),
  dispatchQueue,
  activityGate,
  admitWorkflow: ({ workflowName, input }) => {
    const workflow = workflows.find((record) => record.name === workflowName)?.definition;
    if (!workflow) throw new Error('[flue] Internal workflow admission target is not registered.');
    return admitDetachedWorkflow({
      workflowName,
      workflow,
      input,
      request: new Request('https://flue.invalid/_internal/workflows/' + encodeURIComponent(workflowName), { method: 'POST' }),
      createContext: createWorkflowContextForRequest,
      runStore,
      eventStreamStore,
      activityGate,
    });
  },
  channelHandlers,
  createWorkflowContext: createWorkflowContextForRequest,
  runStore,
  eventStreamStore,
  conversationStreamStore,
  attachmentStore,
});

try {
  await runInRuntime(() => agentCoordinator.reconcileSubmissions());
} catch (error) {
  runInRuntime(() => console.error('[flue] Startup submission reconciliation failed:', error));
}

// ─── App composition ────────────────────────────────────────────────────────

${appEntry ? `// User-supplied app.ts: their default export owns the entire request
// pipeline. We just verify it exposes a fetch method and pass the
// listener through. flue() is available for them to mount, but the
// composition is theirs to author.
const flueApp = userApp;
if (!flueApp || typeof flueApp.fetch !== 'function') {
  throw new Error(
    '[flue] app.ts default export must be a Hono app or an object with a fetch(request) method.'
  );
}` : `// No app.ts: build the default app via @flue/runtime so the generated entry
// stays \`hono\`-free (users only need hono in their node_modules when
// they author their own app.ts). The default mounts \`flue()\` at root
// and renders canonical Flue envelopes for unmatched paths.
const flueApp = createDefaultFlueApp();`}

  let disposing;
  return {
    fetch: (request, env) => runInRuntime(() => flueApp.fetch(request, env)),
    enterActivity() {
      return activityGate.enter();
    },
    pauseAdmissions() {
      activityGate.pause();
    },
    waitForIdle() {
      return activityGate.waitForIdle();
    },
    async stop(timeoutMs = 30_000) {
      if (disposing) return disposing;
      disposing = runInRuntime(async () => {
        const errors = [];
        try {
          await agentCoordinator.shutdown(timeoutMs);
        } catch (error) {
          errors.push(error);
        }
        try {
          await instrumentationOwner.dispose();
        } catch (error) {
          errors.push(error);
        }
        try {
          if (persistenceAdapter.close) await persistenceAdapter.close();
        } catch (error) {
          errors.push(error);
        }
        devLifecycle?.dispose();
        restoreOutput();
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, '[flue] Node application shutdown failed.');
      });
      return disposing;
    },
    closeSync() {
      devLifecycle?.dispose();
      restoreOutput();
    },
  };
  }));
  } catch (error) {
    const cleanupErrors = [];
    try {
      if (agentCoordinator) await agentCoordinator.shutdown(30_000);
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    try {
      if (persistenceAdapter?.close) await persistenceAdapter.close();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    try {
      await instrumentationOwner.dispose();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    devLifecycle?.dispose();
    restoreOutput();
    if (cleanupErrors.length) throw new AggregateError([error, ...cleanupErrors], '[flue] Node application startup failed.');
    throw error;
  }
}

export async function startFlueNodeServer(options = {}) {
  const application = await loadFlueNodeApplication(options);
  const port = options.port ?? 3000;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const server = serve({
    fetch: application.fetch,
    port,
    ...(options.hostname ? { hostname: options.hostname } : {}),
    serverOptions: { requestTimeout: 0 },
  }, () => {
    if (!options.quiet) console.log('[flue] Server listening on http://localhost:' + port);
    options.onReady?.();
    resolveReady();
  });
  const onServerError = (error) => rejectReady(error);
  const onAbort = () => {
    server.closeAllConnections();
    server.close();
    rejectReady(options.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
  };
  server.once('error', onServerError);
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  try {
    await ready;
  } catch (error) {
    server.closeAllConnections();
    server.close();
    await application.stop();
    throw error;
  } finally {
    server.off('error', onServerError);
    options.signal?.removeEventListener('abort', onAbort);
  }
  let stopping;
  return {
    async stop() {
      if (stopping) return stopping;
      stopping = (async () => {
        const errors = [];
        const httpClosed = new Promise((resolve) => server.close((error) => {
          if (error) errors.push(error);
          resolve();
        }));
        try {
          await application.stop();
        } catch (error) {
          errors.push(error);
        }
        server.closeAllConnections();
        await httpClosed;
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, '[flue] Node server shutdown failed.');
      })();
      return stopping;
    },
    closeSync() {
      server.closeAllConnections();
      server.close();
      application.closeSync();
    },
  };
}
`;
	}
	external = ["node-liblzma", "@mongodb-js/zstd"];
};
//#endregion
//#region src/lib/vite-import-attribute-plugin.ts
const MARKDOWN_MODULE_PREFIX = "\0flue-markdown:";
const SKILL_MODULE_PREFIX = "\0flue-skill:";
const ENCODED_SKILL_MODULE_PREFIX = "__x00__flue-skill:";
const PACKAGED_FILE_WARNING_BYTES = 1024 * 1024;
const EXCLUDED_DIRECTORIES = new Set([
	".git",
	".cache",
	".turbo",
	".wrangler",
	"dist",
	"node_modules"
]);
const SENSITIVE_DIRECTORIES = new Set([
	".aws",
	".gnupg",
	".ssh"
]);
const EXCLUDED_FILES = new Set([
	".netrc",
	".npmrc",
	".pypirc",
	"_netrc",
	"credentials.json"
]);
const SENSITIVE_FILE_PATTERNS = [
	/\.key$/i,
	/\.pem$/i,
	/\.p12$/i,
	/\.pfx$/i,
	/^secrets?(?:\.|$)/i
];
/**
* Handles Flue's attributed imports — `with { type: 'markdown' }` and
* `with { type: 'skill' }` — in one plugin so each module in the graph is
* type-stripped and parsed once per (re)build, and so the two attribute
* types cannot drift apart.
*/
function importAttributePlugin() {
	let viteRoot = "";
	const internalModuleToken = randomUUID();
	const internalSkillModulePrefix = `${SKILL_MODULE_PREFIX}${internalModuleToken}:`;
	const encodedInternalSkillModulePrefix = `__x00__flue-skill:${internalModuleToken}:`;
	const trackedSkillDirectories = /* @__PURE__ */ new Set();
	return {
		name: "flue-import-attributes",
		enforce: "pre",
		configResolved(config) {
			viteRoot = config.root;
		},
		async transform(code, id) {
			if (!/\.[cm]?[jt]sx?(?:\?|$)/i.test(id)) return null;
			const importerPath = id.split("?")[0] ?? id;
			const parseableCode = /\.[cm]?tsx?(?:\?|$)/i.test(id) ? (await transformWithOxc(code, importerPath, {})).code : code;
			const ast = this.parse(parseableCode);
			assertNoDynamicSkillImports(ast);
			const markdownImports = collectAttributedImports(ast, "markdown");
			const skillImports = collectAttributedImports(ast, "skill");
			if (markdownImports.length === 0 && skillImports.length === 0) return null;
			const replacements = [];
			for (const declaration of markdownImports) {
				if (isSkillMarkdownPath(declaration.specifier)) throw new Error(`[flue] SKILL.md imports must use an import attribute: with { type: 'skill' }.`);
				if (!/\.md$/i.test(declaration.specifier)) throw new Error(`[flue] Markdown imports must target a .md file: ${declaration.specifier}`);
				const rootRelativePath = declaration.specifier.startsWith("/") ? path$1.resolve(viteRoot, declaration.specifier.slice(1)) : void 0;
				const resolved = rootRelativePath ? {
					id: rootRelativePath,
					external: false
				} : await this.resolve(declaration.specifier, importerPath, { skipSelf: true });
				if (!resolved || resolved.external) throw new Error(`[flue] Unable to resolve markdown import: ${declaration.specifier}`);
				if (isSkillMarkdownPath(resolved.id)) throw new Error(`[flue] SKILL.md imports must use an import attribute: with { type: 'skill' }.`);
				replacements.push({
					...declaration,
					moduleId: `${MARKDOWN_MODULE_PREFIX}${resolved.id}`
				});
			}
			for (const declaration of skillImports) {
				if (!isSkillMarkdownPath(declaration.specifier)) throw new Error(`[flue] Skill imports must target a SKILL.md file: ${declaration.specifier}`);
				const resolved = await this.resolve(declaration.specifier, importerPath, { skipSelf: true });
				if (!resolved || resolved.external) throw new Error(`[flue] Unable to resolve skill import: ${declaration.specifier}`);
				const filesystemPath = stripQueryAndHash(resolved.id);
				if (!path$1.isAbsolute(filesystemPath)) throw new Error(`[flue] Skill imports must resolve to a filesystem path: ${declaration.specifier}`);
				const resolvedPath = canonicalPath(filesystemPath);
				if (!isSkillMarkdownPath(resolvedPath)) throw new Error(`[flue] Skill imports must resolve to a SKILL.md file: ${declaration.specifier}`);
				replacements.push({
					...declaration,
					moduleId: `${internalSkillModulePrefix}${resolvedPath}`
				});
			}
			let transformed = parseableCode;
			for (const replacement of replacements.sort((a, b) => b.start - a.start)) transformed = `${transformed.slice(0, replacement.start)}${JSON.stringify(replacement.moduleId)}${transformed.slice(replacement.end)}`;
			return {
				code: transformed,
				map: null
			};
		},
		resolveId(source, importer) {
			if (source.startsWith(MARKDOWN_MODULE_PREFIX)) return source;
			const internalModuleId = decodeSkillModuleId(source, internalSkillModulePrefix, encodedInternalSkillModulePrefix);
			if (internalModuleId) return internalModuleId;
			if (source.startsWith(SKILL_MODULE_PREFIX) || source.includes(ENCODED_SKILL_MODULE_PREFIX)) throw new Error("[flue] Internal packaged-skill module IDs cannot be imported directly. Use a static SKILL.md import with { type: 'skill' }.");
			if (!importer) return null;
			if (isSkillMarkdownPath(source)) throw new Error(`[flue] Markdown import "${source}" must use an import attribute: with { type: 'skill' }.`);
			return null;
		},
		hotUpdate(options) {
			const changedPath = canonicalPath(options.file);
			const directory = [...trackedSkillDirectories].find((trackedDirectory) => isWithinDirectory(changedPath, trackedDirectory));
			if (directory) {
				const skillPath = `${directory}/SKILL.md`;
				const modules = [this.environment.moduleGraph.getModuleById(`${internalSkillModulePrefix}${skillPath}`)].filter((module) => module !== void 0);
				for (const module of modules) this.environment.moduleGraph.invalidateModule(module);
				return modules;
			}
		},
		async load(id) {
			if (id.startsWith(MARKDOWN_MODULE_PREFIX)) {
				const markdownPath = id.slice(15);
				this.addWatchFile(markdownPath);
				return `export default ${JSON.stringify(await fs.promises.readFile(markdownPath, "utf8"))};`;
			}
			if (!id.startsWith(internalSkillModulePrefix)) return null;
			const skillPath = id.slice(internalSkillModulePrefix.length);
			const directory = path$1.dirname(skillPath);
			trackedSkillDirectories.add(canonicalPath(directory));
			const packagedSkill = await packageSkill(skillPath);
			return [
				`import { createSkillReference } from '@flue/runtime/internal';`,
				`const directory = ${JSON.stringify(packagedSkill)};`,
				"export default createSkillReference(directory);"
			].join("\n");
		}
	};
}
async function packageSkill(skillPath) {
	const directory = path$1.dirname(skillPath);
	const parsed = parseSkillMarkdown(await fs.promises.readFile(skillPath, "utf8"), {
		directoryName: path$1.basename(directory),
		path: skillPath
	});
	const files = [];
	for (const filePath of await collectFiles(directory)) {
		const content = await fs.promises.readFile(filePath);
		if (content.byteLength > PACKAGED_FILE_WARNING_BYTES) console.warn(`[flue] Skill file "${filePath}" exceeds 1MB and will be packaged into the deployed application for lazy access.`);
		files.push({
			path: normalizePath(path$1.relative(directory, filePath)),
			content: new Uint8Array(content)
		});
	}
	return buildPackagedSkill({
		name: parsed.name,
		description: parsed.description,
		files
	});
}
function canonicalPath(filePath) {
	let unresolvedPath = filePath;
	const suffixes = [];
	while (!fs.existsSync(unresolvedPath)) {
		const parentPath = path$1.dirname(unresolvedPath);
		if (parentPath === unresolvedPath) return normalizePath(filePath);
		suffixes.unshift(path$1.basename(unresolvedPath));
		unresolvedPath = parentPath;
	}
	return normalizePath(path$1.join(fs.realpathSync.native(unresolvedPath), ...suffixes));
}
function isWithinDirectory(filePath, directory) {
	return filePath === directory || filePath.startsWith(`${directory}/`);
}
async function collectFiles(directory, skillRoot = directory) {
	const files = [];
	for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
		const absolutePath = path$1.join(directory, entry.name);
		const relativePath = normalizePath(path$1.relative(skillRoot, absolutePath));
		if (entry.isSymbolicLink()) throw new Error(`[flue] Skill directory "${skillRoot}" contains symbolic link "${relativePath}", which cannot be packaged. Replace it with a regular file or directory.`);
		if (entry.isDirectory()) {
			if (EXCLUDED_DIRECTORIES.has(entry.name)) {
				console.warn(`[flue] Excluding skill directory "${relativePath}" from the deployed application package because it is generated or repository metadata.`);
				continue;
			}
			if (SENSITIVE_DIRECTORIES.has(entry.name.toLowerCase())) throw new Error(`[flue] Imported skill directory "${skillRoot}" contains sensitive directory "${relativePath}", which cannot be packaged. Remove credentials and private keys from the skill directory.`);
			files.push(...await collectFiles(absolutePath, skillRoot));
		} else if (entry.isFile()) {
			if (isSensitiveFile(entry.name)) throw new Error(`[flue] Imported skill directory "${skillRoot}" contains sensitive file "${relativePath}", which cannot be packaged. Remove credentials and private keys from the skill directory.`);
			if (isExcludedFile(entry.name)) {
				console.warn(`[flue] Excluding skill file "${relativePath}" from the deployed application package because it is generated content.`);
				continue;
			}
			files.push(absolutePath);
		}
	}
	return files.sort();
}
function isSensitiveFile(filename) {
	const lowerFilename = filename.toLowerCase();
	return EXCLUDED_FILES.has(lowerFilename) || lowerFilename === ".dev.vars" || lowerFilename.startsWith(".dev.vars.") || lowerFilename === ".env" || lowerFilename.startsWith(".env.") || SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(filename));
}
function isExcludedFile(filename) {
	const lowerFilename = filename.toLowerCase();
	return lowerFilename === ".ds_store" || lowerFilename.endsWith(".swp") || lowerFilename.endsWith(".swo") || lowerFilename.endsWith("~");
}
function decodeSkillModuleId(source, internalPrefix, encodedInternalPrefix) {
	if (source.startsWith(internalPrefix)) return source;
	const encodedIndex = source.indexOf(encodedInternalPrefix);
	if (encodedIndex !== -1) return `${internalPrefix}${source.slice(encodedIndex + encodedInternalPrefix.length)}`;
}
function stripQueryAndHash(specifier) {
	return specifier.split(/[?#]/, 1)[0] ?? specifier;
}
function isSkillMarkdownPath(specifier) {
	return path$1.basename(stripQueryAndHash(specifier)) === "SKILL.md";
}
function collectAttributedImports(ast, attributeValue) {
	const imports = [];
	for (const entry of ast.body) {
		const declaration = entry;
		if (declaration.type !== "ImportDeclaration" && declaration.type !== "ExportNamedDeclaration" && declaration.type !== "ExportAllDeclaration") continue;
		const specifier = declaration.source?.value;
		if (typeof specifier !== "string") continue;
		if (!declaration.attributes?.some((attribute) => {
			return (attribute.key?.name ?? attribute.key?.value) === "type" && attribute.value?.value === attributeValue;
		})) continue;
		const start = declaration.source?.start;
		const end = declaration.source?.end;
		if (typeof start !== "number" || typeof end !== "number") throw new Error(`[flue] Unable to transform ${attributeValue} import: ${specifier}`);
		imports.push({
			specifier,
			start,
			end
		});
	}
	return imports;
}
function assertNoDynamicSkillImports(ast) {
	visitAst(ast, (node) => {
		if (node.type !== "ImportExpression") return;
		const specifier = node.source?.value;
		if (typeof specifier === "string" && isSkillMarkdownPath(specifier)) throw new Error(`[flue] Dynamic SKILL.md import "${specifier}" is unsupported. Use a static import with { type: 'skill' }.`);
	});
}
function visitAst(value, visit) {
	if (!value || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (const item of value) visitAst(item, visit);
		return;
	}
	const node = value;
	if (typeof node.type === "string") visit(node);
	for (const [key, child] of Object.entries(node)) if (key !== "start" && key !== "end" && key !== "loc") visitAst(child, visit);
}
//#endregion
//#region src/lib/build.ts
/**
* Build a project into a deployable artifact.
*
* `options.root` is the project root — typically the user's cwd.
*
* Build output lands in `options.output` (defaults to `<root>/dist`).
*
* AGENTS.md and workspace .agents/skills/ are discovered at runtime from session cwd.
* Statically imported SKILL.md directories are packaged through the shared Vite graph.
*/
async function build(options) {
	if (options.target !== "cloudflare") return buildApplication(options);
	const root = path$1.resolve(options.root);
	const { loadEnv } = await import("vite");
	return withTemporaryProcessEnv(loadEnv(options.mode === "development" ? "development" : "production", root, ["CLOUDFLARE_", "WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_"]), () => buildApplication(options));
}
async function buildApplication(options) {
	const root = path$1.resolve(options.root);
	const output = path$1.resolve(options.output ?? path$1.join(root, "dist"));
	const plugin = resolvePlugin(options);
	const verbose = options.log !== "silent";
	const rel = (filePath) => {
		const relative = path$1.relative(root, filePath);
		return relative && !relative.startsWith("..") && !path$1.isAbsolute(relative) ? relative : filePath;
	};
	const sourceRoot = path$1.resolve(options.sourceRoot);
	const ctx = createBuildContext({
		...options,
		root,
		output,
		sourceRoot
	});
	const { agents, workflows, channels, appEntry, cloudflareEntry, dbEntry } = ctx;
	if (verbose) {
		brandRows("flue build", [
			["target", plugin.name],
			["output", rel(output)],
			["config", options.configFile ? rel(options.configFile) : void 0],
			["env", options.envFile ? rel(options.envFile) : void 0],
			["source", rel(sourceRoot)],
			["app", appEntry ? rel(appEntry) : void 0],
			["database", dbEntry ? rel(dbEntry) : void 0],
			["cloudflare", cloudflareEntry && plugin.name === "cloudflare" ? rel(cloudflareEntry) : void 0]
		]);
		section("agents", agents.map((agent) => agent.name));
		section("workflows", workflows.map((workflow) => workflow.name));
		section("channels", channels.map((channel) => channel.name));
		console.error("");
	}
	if (agents.length === 0 && workflows.length === 0) throw new Error(`[flue] No agent or workflow files found.\n\nExpected at: ${path$1.join(sourceRoot, "agents")}/ or ${path$1.join(sourceRoot, "workflows")}/\nAdd at least one agent or workflow file.`);
	fs.mkdirSync(output, { recursive: true });
	let anyChanged = false;
	const serverCode = await plugin.generateEntryPoint(ctx);
	const bundleStrategy = plugin.bundle;
	if (bundleStrategy === "vite") {
		const inputDir = viteInputDir(root);
		const entryPath = path$1.join(inputDir, "_entry_server.ts");
		const outPath = path$1.join(output, "server.mjs");
		fs.mkdirSync(inputDir, { recursive: true });
		fs.writeFileSync(entryPath, serverCode, "utf-8");
		try {
			const pluginExternal = plugin.external ?? [];
			const userExternals = getUserExternals(root);
			const { build: viteBuild } = await import("vite");
			const sharedViteConfig = createSharedViteConfig(root);
			await viteBuild({
				...sharedViteConfig,
				logLevel: "warn",
				plugins: [...sharedViteConfig.plugins, viteGeneratedEntryDependencyResolver(root)],
				build: {
					ssr: entryPath,
					outDir: output,
					emptyOutDir: true,
					sourcemap: true,
					target: "node22",
					rolldownOptions: {
						external: [
							...pluginExternal,
							...userExternals,
							...builtinModules,
							...builtinModules.map((name) => `node:${name}`)
						],
						output: {
							entryFileNames: "server.mjs",
							format: "es"
						}
					}
				}
			});
			if (verbose) success(`built ${rel(outPath)}`);
			anyChanged = true;
		} finally {
			try {
				fs.unlinkSync(entryPath);
			} catch {}
		}
	} else if (bundleStrategy === "vite-cloudflare") {
		if (!plugin.entryFilename || !plugin.viteInputs) throw new Error(`[flue] Plugin "${plugin.name}" set bundle: 'vite-cloudflare' but did not provide its generated entry and Vite inputs.`);
		const inputDir = viteInputDir(root);
		const entryPath = path$1.join(inputDir, plugin.entryFilename);
		const inputs = await plugin.viteInputs(ctx);
		let generatedChanged = !fs.existsSync(entryPath) || fs.readFileSync(entryPath, "utf-8") !== serverCode;
		fs.mkdirSync(inputDir, { recursive: true });
		if (generatedChanged) fs.writeFileSync(entryPath, serverCode, "utf-8");
		const inputFiles = [[cloudflareViteConfigPath(root), inputs.wranglerConfig], ...Object.entries(inputs.entryDirFiles ?? {}).map(([filename, content]) => [path$1.join(inputDir, filename), content])];
		for (const [filePath, content] of inputFiles) {
			const changed = !fs.existsSync(filePath) || fs.readFileSync(filePath, "utf-8") !== content;
			fs.mkdirSync(path$1.dirname(filePath), { recursive: true });
			if (changed) fs.writeFileSync(filePath, content, "utf-8");
			generatedChanged ||= changed;
		}
		if (options.mode === "development") {
			if (verbose) success(`prepared ${rel(entryPath)}`);
			return { changed: generatedChanged };
		}
		const generatedConfigPath = cloudflareViteConfigPath(root);
		const [{ cloudflare }, { createBuilder }] = await Promise.all([import("@cloudflare/vite-plugin"), import("vite")]);
		const viteConfig = createCloudflareViteConfig(cloudflare, root, generatedConfigPath);
		await withTemporaryProcessEnv({ NODE_ENV: "production" }, async () => {
			await (await createBuilder({
				...viteConfig,
				mode: "production",
				logLevel: "warn",
				build: {
					outDir: output,
					emptyOutDir: true
				}
			})).buildApp();
		});
		if (verbose) success(`built ${rel(output)}`);
		anyChanged = true;
	}
	if (plugin.additionalOutputs) {
		const outputs = await plugin.additionalOutputs(ctx);
		for (const [filename, content] of Object.entries(outputs)) {
			const filePath = path$1.join(output, filename);
			fs.mkdirSync(path$1.dirname(filePath), { recursive: true });
			if (!fs.existsSync(filePath) || fs.readFileSync(filePath, "utf-8") !== content) {
				fs.writeFileSync(filePath, content, "utf-8");
				if (verbose) success(`generated ${rel(filePath)}`);
				anyChanged = true;
			}
		}
	}
	if (verbose) success(`ready ${rel(output)}`);
	return { changed: anyChanged };
}
async function withTemporaryProcessEnv(env, fn) {
	const previous = /* @__PURE__ */ new Map();
	for (const [key, value] of Object.entries(env)) {
		previous.set(key, process.env[key]);
		process.env[key] = value;
	}
	try {
		return await fn();
	} finally {
		for (const [key, value] of previous) if (value === void 0) delete process.env[key];
		else process.env[key] = value;
	}
}
function resolvePlugin(options) {
	if (!options.target) throw new Error("[flue] No build target specified. Use --target to choose a target:\n  flue build --target node\n  flue build --target cloudflare");
	if (isFlueTarget(options.target)) return options.target.build;
	switch (options.target) {
		case "node": return new NodePlugin();
		case "cloudflare": return new CloudflarePlugin();
		default: throw new Error(`[flue] Unknown target: "${options.target}". Supported targets: node, cloudflare`);
	}
}
function isFlueTarget(value) {
	return typeof value === "object" && value !== null;
}
function createBuildContext(options) {
	const root = path$1.resolve(options.root);
	const sourceRoot = path$1.resolve(options.sourceRoot);
	return {
		agents: discoverAgents(sourceRoot),
		workflows: discoverWorkflows(sourceRoot),
		channels: discoverChannels(sourceRoot),
		root,
		output: path$1.resolve(options.output),
		appEntry: discoverOptionalEntry(sourceRoot, "app"),
		cloudflareEntry: discoverOptionalEntry(sourceRoot, "cloudflare"),
		dbEntry: discoverOptionalEntry(sourceRoot, "db"),
		temporaryLocalExposure: options.temporaryLocalExposure === true
	};
}
function discoverAgents(sourceRoot) {
	return discoverModules(sourceRoot, "agent");
}
function discoverWorkflows(sourceRoot) {
	return discoverModules(sourceRoot, "workflow");
}
function discoverChannels(sourceRoot) {
	return discoverModules(sourceRoot, "channel");
}
function discoverModules(sourceRoot, kind) {
	const modulesDir = path$1.join(sourceRoot, `${kind}s`);
	if (!fs.existsSync(modulesDir)) return [];
	const files = fs.readdirSync(modulesDir).filter((file) => !/\.d\.(ts|mts)$/.test(file) && /\.(ts|js|mts|mjs)$/.test(file));
	const seen = /* @__PURE__ */ new Map();
	const modules = [];
	for (const file of files) {
		const name = file.replace(/\.(ts|js|mts|mjs)$/, "");
		if (!name || (kind === "agent" || kind === "channel") && name.includes(":")) throw new Error(kind === "workflow" ? `[flue] Workflow basename "${name}" is invalid. Workflow names must be non-empty.` : `[flue] ${kind === "agent" ? "Agent" : "Channel"} basename "${name}" is invalid. ${kind === "agent" ? "Agent" : "Channel"} names must be non-empty and must not contain ":".`);
		const previous = seen.get(name);
		if (previous) throw new Error(`[flue] Duplicate ${kind} basename "${name}" found: ${previous}, ${file}. Keep only one ${kind} source file per basename.`);
		seen.set(name, file);
		modules.push({
			name,
			filePath: path$1.join(modulesDir, file)
		});
	}
	return modules;
}
function discoverOptionalEntry(sourceRoot, basename) {
	for (const ext of [
		"ts",
		"mts",
		"js",
		"mjs"
	]) {
		const candidate = path$1.join(sourceRoot, `${basename}.${ext}`);
		if (fs.existsSync(candidate)) return candidate;
	}
}
/** Externalize user's direct deps (bare name + subpath wildcard). */
function getUserExternals(root) {
	const pkgPath = packageUpSync({ cwd: root });
	if (!pkgPath) return [];
	try {
		const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
		const bundledGeneratedEntryDependencies = new Set(["@flue/runtime", "debug"]);
		return Object.keys({
			...pkg.dependencies,
			...pkg.devDependencies,
			...pkg.peerDependencies
		}).filter((name) => !bundledGeneratedEntryDependencies.has(name)).flatMap((name) => [name, `${name}/*`]);
	} catch {
		return [];
	}
}
function viteInputDir(root) {
	return path$1.join(root, ".flue-vite");
}
function cloudflareViteConfigPath(root) {
	return path$1.join(root, ".flue-vite.wrangler.jsonc");
}
function createSharedViteConfig(root) {
	return {
		configFile: false,
		root,
		plugins: [importAttributePlugin()]
	};
}
function createCloudflareViteConfig(cloudflare, root, configPath, options = {}) {
	const sharedConfig = createSharedViteConfig(root);
	return {
		...sharedConfig,
		plugins: [...sharedConfig.plugins, ...cloudflare({
			configPath,
			persistState: options.persistState ?? true,
			inspectorPort: false
		})]
	};
}
function viteGeneratedEntryDependencyResolver(root, options = {}) {
	const resolvers = [...collectNodePaths(root)].map((nodePath) => createRequire(path$1.join(nodePath, "__flue_vite_resolve__.mjs")));
	return {
		name: "flue-generated-entry-dependency-resolver",
		enforce: "pre",
		async resolveId(source, importer) {
			if (options.importers && (!importer || !options.importers.includes(importer)) && source !== "@flue/runtime" && !source.startsWith("@flue/runtime/") && source !== "@hono/node-server" && source !== "debug") return null;
			if (source.startsWith(".") || source.startsWith("/") || source.startsWith("\0") || source.startsWith("virtual:") || source.startsWith("node:")) return null;
			if (source === "@hono/node-server" && options.external) for (const nodePath of collectNodePaths(root)) {
				const packageDir = path$1.join(nodePath, "@hono", "node-server");
				if (fs.existsSync(packageDir)) return {
					id: path$1.join(packageDir, "dist", "index.mjs"),
					external: true
				};
			}
			for (const resolve of resolvers) try {
				const id = resolve.resolve(source);
				return options.external ? {
					id,
					external: true
				} : id;
			} catch {}
			return null;
		}
	};
}
function collectNodePaths(root) {
	const nodePathsSet = /* @__PURE__ */ new Set();
	const seeds = [root, getCLIDir()];
	const runtimeDir = resolveRuntimeDir(root);
	if (runtimeDir) seeds.push(runtimeDir);
	for (const startDir of seeds) {
		let dir = startDir;
		while (dir !== path$1.dirname(dir)) {
			const nm = path$1.join(dir, "node_modules");
			if (fs.existsSync(nm)) nodePathsSet.add(nm);
			dir = path$1.dirname(dir);
		}
	}
	return nodePathsSet;
}
function getCLIDir() {
	return path$1.dirname(fileURLToPath(import.meta.url));
}
/**
* Resolve the install directory of `@flue/runtime` as seen from the project
* `root`. We walk up from `root` looking for `node_modules/@flue/runtime` —
* `require.resolve` would be cleaner, but `@flue/runtime`'s `package.json`
* isn't part of the package's `exports` map and its subpaths are
* ESM-only, both of which trip up `createRequire`. Walking the
* `node_modules` chain is what npm/pnpm/yarn all do internally for
* resolution anyway. Returns the package directory, or `undefined` if
* the project doesn't have `@flue/runtime` installed yet.
*/
function resolveRuntimeDir(root) {
	let dir = root;
	while (dir !== path$1.dirname(dir)) {
		const candidate = path$1.join(dir, "node_modules", "@flue", "runtime");
		if (fs.existsSync(candidate)) return candidate;
		dir = path$1.dirname(dir);
	}
}
//#endregion
export { row as _, createSharedViteConfig as a, discoverWorkflows as c, brand as d, brandRows as f, note as g, error as h, createCloudflareViteConfig as i, viteGeneratedEntryDependencyResolver as l, devServerBanner as m, cloudflareViteConfigPath as n, discoverAgents as o, devLog as p, createBuildContext as r, discoverChannels as s, build as t, NodePlugin as u, success as v };
