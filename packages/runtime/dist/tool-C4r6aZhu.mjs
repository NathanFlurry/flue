import { C as ToolInputValidationError } from "./errors-BgJQChy2.mjs";
import * as v from "valibot";
import { toJsonSchema } from "@valibot/to-json-schema";
//#region src/tool-schema.ts
/**
* Whether a valibot schema produces a top-level JSON Schema `object`, judged
* by valibot's runtime `type` discriminator. Every LLM provider requires tool
* arguments to be a top-level object.
*/
function isTopLevelObjectSchema(schema) {
	const type = schema.type;
	return [
		"object",
		"strict_object",
		"loose_object",
		"object_with_rest"
	].includes(type ?? "");
}
/** Drop `$schema` (valibot emits draft-07) because providers do not expect it. */
function stripJsonSchemaMeta(jsonSchema) {
	const { $schema: _schema, ...rest } = jsonSchema;
	return rest;
}
//#endregion
//#region src/tool.ts
/**
* Validates a custom model-callable tool and returns a shallow-frozen,
* normalized copy.
*
* Valibot `parameters` are converted to plain JSON Schema here, once at
* definition time, and `execute` is wrapped so model-supplied arguments are
* `v.safeParse`d against the original schema before the user callback runs
* (see {@link normalizeToolDefinition}). Raw JSON Schema objects pass through
* unchanged. Tool names are checked for collisions with other active tools
* when a session assembles its tool list.
*/
function defineTool(tool) {
	if (!tool || typeof tool !== "object") throw new Error("[flue] defineTool() requires a tool definition object.");
	if (typeof tool.name !== "string" || tool.name.trim().length === 0) throw new Error("[flue] defineTool({ name }) must be a non-empty string.");
	if (typeof tool.description !== "string" || tool.description.trim().length === 0) throw new Error("[flue] defineTool({ description }) must be a non-empty string.");
	if (!tool.parameters || typeof tool.parameters !== "object") throw new Error("[flue] defineTool({ parameters }) is required.");
	if (typeof tool.execute !== "function") throw new Error("[flue] defineTool({ execute }) must be a function.");
	const normalized = normalizeToolDefinition(tool);
	return Object.freeze(normalized === tool ? { ...normalized } : normalized);
}
/**
* Converted definitions per source definition, so repeated session tool
* assemblies reuse one stable JSON Schema object. The agent loop caches
* compiled argument validators by schema object identity, so handing it a
* fresh conversion per turn would defeat that cache.
*/
const normalizedTools = /* @__PURE__ */ new WeakMap();
/**
* Normalize a tool definition whose `parameters` is a valibot schema into the
* plain-JSON-Schema form the agent loop consumes:
*
* - `parameters` becomes `toJsonSchema(schema)` (minus `$schema`), converted
*   once and kept object-stable per definition.
* - `execute` is wrapped to `v.safeParse` the model-supplied arguments first.
*   `errorMode: 'ignore'` drops valibot refinements/transforms from the JSON
*   Schema, so this parse is what enforces them — and it yields the typed,
*   transformed output for the user callback. Failures throw
*   {@link ToolInputValidationError}, which the agent loop surfaces to the
*   model as an error tool-result so it can self-correct.
*
* Definitions with raw JSON Schema `parameters` (including everything already
* normalized here) are returned unchanged. Idempotent; `defineTool()` calls
* this at definition time, and session tool assembly calls it again to catch
* inline tool literals that never went through `defineTool()`.
*/
function normalizeToolDefinition(tool) {
	if (!isStandardSchema(tool.parameters)) return tool;
	const cached = normalizedTools.get(tool);
	if (cached) return cached;
	const schema = tool.parameters;
	if (!isTopLevelObjectSchema(schema)) throw new Error(`[flue] Tool "${tool.name}" parameters must be a top-level object schema (v.object({ ... })): every LLM provider requires tool arguments to be a JSON object.`);
	const parameters = stripJsonSchemaMeta(toJsonSchema(schema, { errorMode: "ignore" }));
	const execute = tool.execute;
	const normalized = {
		...tool,
		parameters,
		async execute(args, signal) {
			const parsed = v.safeParse(schema, args);
			if (!parsed.success) throw new ToolInputValidationError({
				tool: tool.name,
				issues: parsed.issues.map(toStandardIssue)
			});
			return execute(parsed.output, signal);
		}
	};
	normalizedTools.set(tool, normalized);
	return normalized;
}
/** Standard Schema marker check (valibot implements `~standard`). */
function isStandardSchema(parameters) {
	const marker = parameters["~standard"];
	return typeof marker === "object" && marker !== null;
}
function toStandardIssue(issue) {
	const path = issue.path?.map((segment) => segment.key).filter((key) => key !== void 0 && key !== null);
	return path && path.length > 0 ? {
		message: issue.message,
		path
	} : { message: issue.message };
}
//#endregion
export { stripJsonSchemaMeta as i, normalizeToolDefinition as n, isTopLevelObjectSchema as r, defineTool as t };
