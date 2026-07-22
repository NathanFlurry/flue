import { n as ToolDefinition, r as ToolParameters } from "./tool-types-6GUMYEa-.mjs";

//#region src/tool.d.ts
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
declare function defineTool<TParams extends ToolParameters>(tool: ToolDefinition<TParams>): ToolDefinition;
//#endregion
export { defineTool as t };