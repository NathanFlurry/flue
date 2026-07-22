import { a as defineAgentProfile, i as createAgent, n as observe } from "./events-D94wk5Oa.mjs";
import { C as ToolInputValidationError, S as TaskDepthExceededError, a as OperationFailedError, b as SubmissionRetryExhaustedError, d as SandboxOperationUnsupportedError, f as SessionAlreadyExistsError, g as SkillNotRegisteredError, h as SessionNotFoundError, i as ModelNotConfiguredError, m as SessionDeletedError, p as SessionBusyError, s as ProviderRegistrationError, t as FlueError, u as RunStoreUnavailableError, v as SubagentNotDeclaredError, w as ToolNameConflictError, x as SubmissionTimeoutError, y as SubmissionInterruptedError } from "./errors-BgJQChy2.mjs";
import { g as IMAGE_DATA_OMITTED, r as ResultUnavailableError } from "./result-BBoC0jFG.mjs";
import { a as createSandboxSessionEnv, t as bash } from "./sandbox-Dd6pN0Qw.mjs";
import { t as defineTool } from "./tool-C4r6aZhu.mjs";
import { a as getFlueRuntime, r as dispatch } from "./flue-app-8BIpvYBJ.mjs";
import { o as registerApiProvider, s as registerProvider } from "./providers-nBcQSC6V.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
//#region package.json
var version = "1.0.0-beta.1";
//#endregion
//#region src/mcp.ts
/**
* Connects to a remote MCP server and adapts its listed tools into ordinary
* Flue tool definitions.
*
* Adapted tool names use `mcp__<server>__<tool>`. Unsupported characters are
* replaced with underscores, and duplicate adapted names are rejected. Close
* the returned connection when its tools are no longer needed.
*/
async function connectMcpServer(name, options) {
	const url = options.url instanceof URL ? options.url : new URL(options.url);
	const requestInit = mergeRequestInit(options.requestInit, options.headers);
	const transport = await createTransport(url, options.transport ?? "streamable-http", requestInit, options.fetch);
	return connectMcpServerWithClient(name, new Client({
		name: "flue",
		version
	}), transport, {
		timeout: options.timeoutMs,
		resetTimeoutOnProgress: options.resetTimeoutOnProgress
	});
}
async function connectMcpServerWithClient(name, client, transport, requestOptions = {}) {
	try {
		await client.connect(transport);
		let page = await client.listTools(void 0, requestOptions);
		const tools = [...page.tools];
		const seenCursors = /* @__PURE__ */ new Set();
		while (page.nextCursor !== void 0) {
			if (seenCursors.has(page.nextCursor)) throw new Error(`[flue] MCP server "${name}" repeated tools/list cursor ${JSON.stringify(page.nextCursor)} during tool discovery.`);
			seenCursors.add(page.nextCursor);
			page = await client.listTools({ cursor: page.nextCursor }, requestOptions);
			tools.push(...page.tools);
		}
		return {
			name,
			tools: createMcpTools(name, client, tools, requestOptions),
			close: () => client.close()
		};
	} catch (error) {
		await client.close().catch(() => void 0);
		throw error;
	}
}
async function createTransport(url, transport, requestInit, fetchImpl) {
	if (transport === "sse") {
		const { SSEClientTransport } = await import("@modelcontextprotocol/sdk/client/sse.js");
		return new SSEClientTransport(url, {
			requestInit,
			fetch: fetchImpl
		});
	}
	return new StreamableHTTPClientTransport(url, {
		requestInit,
		fetch: fetchImpl
	});
}
function createMcpTools(serverName, client, tools, requestOptions) {
	const names = /* @__PURE__ */ new Set();
	const validator = new AjvJsonSchemaValidator();
	return tools.filter((tool) => {
		if (tool.execution?.taskSupport !== "required") return true;
		console.warn(`[flue] Skipping MCP tool "${tool.name}" from server "${serverName}": it requires task-based execution, which is not supported.`);
		return false;
	}).map((tool) => {
		const toolName = createToolName(serverName, tool.name);
		const outputValidator = tool.outputSchema ? validator.getValidator(tool.outputSchema) : void 0;
		if (names.has(toolName)) throw new Error(`[flue] MCP tools from server "${serverName}" produced duplicate tool name "${toolName}".`);
		names.add(toolName);
		return {
			name: toolName,
			description: createToolDescription(serverName, tool),
			parameters: normalizeInputSchema(tool.inputSchema),
			async execute(args, signal) {
				if (signal?.aborted) throw new Error("Operation aborted");
				const result = await client.callTool({
					name: tool.name,
					arguments: args
				}, void 0, {
					...requestOptions,
					signal
				});
				validateMcpResult(tool.name, result, outputValidator);
				const text = formatMcpResult(result);
				if (result.isError) throw new Error(text);
				return text;
			}
		};
	});
}
function validateMcpResult(toolName, result, validator) {
	if (!validator) return;
	if (result.structuredContent === void 0 && !result.isError) throw new McpError(ErrorCode.InvalidRequest, `Tool ${toolName} has an output schema but did not return structured content`);
	if (result.structuredContent === void 0) return;
	const validation = validator(result.structuredContent);
	if (!validation.valid) throw new McpError(ErrorCode.InvalidParams, `Structured content does not match the tool's output schema: ${validation.errorMessage}`);
}
function mergeRequestInit(requestInit, headers) {
	if (!headers) return requestInit ?? {};
	const mergedHeaders = new Headers(requestInit?.headers);
	for (const [key, value] of new Headers(headers)) mergedHeaders.set(key, value);
	return {
		...requestInit,
		headers: mergedHeaders
	};
}
function createToolName(serverName, toolName) {
	return `mcp__${sanitizeToolNamePart(serverName)}__${sanitizeToolNamePart(toolName)}`;
}
function sanitizeToolNamePart(value) {
	return value.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "unnamed";
}
function createToolDescription(serverName, tool) {
	const originalName = tool.name;
	const title = tool.title ?? tool.annotations?.title;
	const parts = [`MCP tool "${originalName}" from server "${serverName}".`];
	if (title && title !== originalName) parts.push(`Title: ${title}.`);
	if (tool.description) parts.push(tool.description);
	return parts.join(" ");
}
function normalizeInputSchema(schema) {
	return {
		...schema,
		type: schema.type ?? "object",
		properties: schema.properties ?? {},
		required: schema.required
	};
}
function formatMcpResult(result) {
	const parts = [];
	if (result.structuredContent !== void 0) parts.push(`Structured content:\n${JSON.stringify(result.structuredContent, null, 2)}`);
	for (const item of result.content ?? []) {
		if (item.type === "text") {
			parts.push(item.text);
			continue;
		}
		if (item.type === "image") {
			parts.push(`[Image: ${item.mimeType}, ${item.data.length} base64 chars]`);
			continue;
		}
		if (item.type === "audio") {
			parts.push(`[Audio: ${item.mimeType}, ${item.data.length} base64 chars]`);
			continue;
		}
		if (item.type === "resource") {
			const resource = item.resource;
			if ("text" in resource) parts.push(`[Resource: ${resource.uri}]\n${resource.text}`);
			else parts.push(`[Resource: ${resource.uri}, ${resource.blob.length} base64 chars]`);
			continue;
		}
		if (item.type === "resource_link") {
			const description = item.description ? ` - ${item.description}` : "";
			parts.push(`[Resource link: ${item.name} (${item.uri})${description}]`);
			continue;
		}
		parts.push(JSON.stringify(item));
	}
	return parts.filter(Boolean).join("\n\n") || "(MCP tool returned no content)";
}
//#endregion
//#region src/runtime/inspect.ts
/**
* Server-side deployment-inspection primitives.
*
* These free functions read the ambient generated runtime (the same pattern
* as `dispatch()`) and are the building blocks for application-owned
* inspection endpoints: mount your own route, apply your own authorization,
* and serve whatever shape your operators need. Flue does not ship an
* inspection HTTP surface of its own.
*/
/**
* Lists workflow-run summaries (`RunPointer`s) newest-first, filtered by
* `status`/`workflowName` and paginated via the opaque `cursor` returned in
* {@link ListRunsResponse.nextCursor}.
*/
async function listRuns(options) {
	return requireRunListing(requireInspectRuntime("listRuns")).listRuns(options);
}
/**
* Retrieves one workflow-run record, or `null` when no run with this id is
* recorded.
*/
async function getRun(runId) {
	const rt = requireInspectRuntime("getRun");
	if (rt.target === "node") {
		if (!rt.runStore) throw new RunStoreUnavailableError();
		return rt.runStore.getRun(runId);
	}
	if (rt.target !== "cloudflare") return requireForwardRunIndex(rt).getRun(runId);
	const pointer = await requireRunListing(rt).lookupRun(runId);
	if (!pointer) return null;
	if (!rt.routeRunRequest) throw new RunStoreUnavailableError();
	const response = await rt.routeRunRequest(new Request(`https://flue.invalid/runs/${encodeURIComponent(runId)}?meta`), void 0, {
		workflowName: pointer.workflowName,
		runId
	});
	if (!response || response.status === 404) return null;
	if (!response.ok) throw new Error(`[flue] getRun("${runId}") failed with status ${response.status}.`);
	return await response.json();
}
/** Lists the agents built into this deployment. */
async function listAgents() {
	return (requireInspectRuntime("listAgents").manifest?.agents ?? []).map((agent) => ({
		...agent,
		transports: { ...agent.transports }
	}));
}
function requireInspectRuntime(label) {
	const rt = getFlueRuntime();
	if (!rt) throw new Error(`[flue] ${label}() called before runtime was configured. This usually means it was used outside a Flue-built server entry.`);
	return rt;
}
function requireRunListing(rt) {
	if (rt.target === "cloudflare") {
		const index = rt.createRunIndexForRequest?.(void 0);
		if (!index) throw new RunStoreUnavailableError();
		return index;
	}
	if (rt.target !== "node") return requireForwardRunIndex(rt);
	if (!rt.runStore) throw new RunStoreUnavailableError();
	return rt.runStore;
}
function requireForwardRunIndex(rt) {
	if (rt.target === "node" || rt.target === "cloudflare") throw new RunStoreUnavailableError();
	const index = rt.target.routing.runIndex;
	if (!index) throw new RunStoreUnavailableError();
	return index;
}
//#endregion
export { FlueError, IMAGE_DATA_OMITTED, ModelNotConfiguredError, OperationFailedError, ProviderRegistrationError, ResultUnavailableError, SandboxOperationUnsupportedError, SessionAlreadyExistsError, SessionBusyError, SessionDeletedError, SessionNotFoundError, SkillNotRegisteredError, SubagentNotDeclaredError, SubmissionInterruptedError, SubmissionRetryExhaustedError, SubmissionTimeoutError, TaskDepthExceededError, ToolInputValidationError, ToolNameConflictError, bash, connectMcpServer, createAgent, createSandboxSessionEnv, defineAgentProfile, defineTool, dispatch, getRun, listAgents, listRuns, observe, registerApiProvider, registerProvider };
