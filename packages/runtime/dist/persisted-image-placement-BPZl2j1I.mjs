import { S as TaskDepthExceededError, a as OperationFailedError, b as SubmissionRetryExhaustedError, g as SkillNotRegisteredError, i as ModelNotConfiguredError, m as SessionDeletedError, p as SessionBusyError, v as SubagentNotDeclaredError, w as ToolNameConflictError, x as SubmissionTimeoutError, y as SubmissionInterruptedError } from "./errors-BgJQChy2.mjs";
import { _ as redactEventImages, a as buildPromptText, c as buildWorkspaceSkillPrompt, d as createActivateSkillTool, f as createPackagedSkillReadTool, g as IMAGE_DATA_OMITTED, h as formatBashResult, i as buildPackagedSkillPrompt, l as createResultTools, m as createTools, n as GIVE_UP_TOOL_NAME, o as buildResultFollowUpPrompt, p as createTaskTool, r as ResultUnavailableError, s as buildSkillByPathlessNamePrompt, t as FINISH_TOOL_NAME, u as parseSkillMarkdown } from "./result-BBoC0jFG.mjs";
import { i as createFlueFs, l as createCallHandle, s as abortErrorFor } from "./sandbox-Dd6pN0Qw.mjs";
import { n as normalizeToolDefinition } from "./tool-C4r6aZhu.mjs";
import { E as MAX_IMAGE_DATA_LENGTH, _ as childTaskSessionStorageKey, d as SUBMISSION_SESSION_NAME } from "./run-store-JMdzJZmu.mjs";
import { l as generateTurnId, s as generateOperationId, t as assertAgentDispatchAdmissionInput } from "./handle-agent-KLVhslaW.mjs";
import { i as getRegisteredStoreResponses, r as getRegisteredApiKey } from "./providers-nBcQSC6V.mjs";
import { completeSimple, isContextOverflow, streamSimple } from "@earendil-works/pi-ai";
import { Agent } from "@earendil-works/pi-agent-core";
//#region src/agent-execution-store.ts
/** Default maximum total attempts before terminalization. */
const DURABILITY_DEFAULT_MAX_ATTEMPTS = 10;
/** Default submission timeout in milliseconds (one hour). */
const DURABILITY_DEFAULT_TIMEOUT_MS = 36e5;
/** Default lease duration for submission ownership in milliseconds (30 seconds). */
const LEASE_DURATION_MS = 3e4;
//#endregion
//#region src/usage.ts
/** All-zero `PromptUsage`. Identity element for `addUsage`. */
function emptyUsage() {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			total: 0
		}
	};
}
/**
* Field-wise sum of two `PromptUsage` values, including the nested `cost`
* sub-object. Returns a fresh object; neither argument is mutated.
*/
function addUsage(a, b) {
	return {
		input: a.input + b.input,
		output: a.output + b.output,
		cacheRead: a.cacheRead + b.cacheRead,
		cacheWrite: a.cacheWrite + b.cacheWrite,
		totalTokens: a.totalTokens + b.totalTokens,
		cost: {
			input: a.cost.input + b.cost.input,
			output: a.cost.output + b.cost.output,
			cacheRead: a.cost.cacheRead + b.cost.cacheRead,
			cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
			total: a.cost.total + b.cost.total
		}
	};
}
/**
* Convert pi-ai's `Usage` into Flue's public `PromptUsage`. The shapes are
* structurally identical today, but going through this normalizer keeps
* Flue's public types decoupled from pi-ai's so future divergence in
* pi-ai (e.g. additional fields) doesn't leak into the runtime package's public
* surface. Returns `undefined` when the input is `undefined`.
*/
function fromProviderUsage(usage) {
	if (!usage) return void 0;
	return {
		input: usage.input,
		output: usage.output,
		cacheRead: usage.cacheRead,
		cacheWrite: usage.cacheWrite,
		totalTokens: usage.totalTokens,
		cost: {
			input: usage.cost.input,
			output: usage.cost.output,
			cacheRead: usage.cost.cacheRead,
			cacheWrite: usage.cost.cacheWrite,
			total: usage.cost.total
		}
	};
}
//#endregion
//#region src/compaction.ts
/**
* Defaults applied when no user config and no model metadata are available.
* Real sessions construct settings via {@link deriveCompactionDefaults} so
* headroom tracks the active model instead of a fixed Sonnet-sized window.
*/
const DEFAULT_COMPACTION_SETTINGS = {
	enabled: true,
	reserveTokens: 2e4,
	keepRecentTokens: 8e3
};
/**
* Compute model-aware defaults. Reserve is capped at the model's max output
* because reserving more than the model can emit in one turn wastes context;
* the preserved tail stays flat because recent-context fidelity depends on
* the active work, not on the model's total window size.
*
* Caller may override either field after calling this.
*/
function deriveCompactionDefaults(input) {
	const reserveCap = input.maxTokens > 0 ? input.maxTokens : DEFAULT_COMPACTION_SETTINGS.reserveTokens;
	let reserveTokens = Math.min(DEFAULT_COMPACTION_SETTINGS.reserveTokens, reserveCap);
	if (input.contextWindow > 0 && reserveTokens * 2 >= input.contextWindow) reserveTokens = Math.max(1024, Math.floor(input.contextWindow / 3));
	return {
		enabled: true,
		reserveTokens,
		keepRecentTokens: DEFAULT_COMPACTION_SETTINGS.keepRecentTokens
	};
}
function calculateContextTokens(usage) {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}
function getAssistantUsage(msg) {
	if (msg.role === "assistant" && "usage" in msg) {
		const assistantMsg = msg;
		if (assistantMsg.stopReason !== "aborted" && assistantMsg.stopReason !== "error" && assistantMsg.usage) return assistantMsg.usage;
	}
}
function getLastAssistantUsageInfo(messages) {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (!msg) continue;
		const usage = getAssistantUsage(msg);
		if (usage) return {
			usage,
			index: i
		};
	}
}
/** chars/4 heuristic. Conservative (overestimates). */
function estimateTokens(message) {
	let chars = 0;
	switch (message.role) {
		case "user": {
			const { content } = message;
			if (typeof content === "string") chars = content.length;
			else if (Array.isArray(content)) {
				for (const block of content) if (block.type === "text") chars += block.text.length;
			}
			return Math.ceil(chars / 4);
		}
		case "assistant": {
			const { content } = message;
			for (const block of content) if (block.type === "text") chars += block.text.length;
			else if (block.type === "thinking") chars += block.thinking.length;
			else if (block.type === "toolCall") chars += block.name.length + JSON.stringify(block.arguments).length;
			return Math.ceil(chars / 4);
		}
		case "toolResult": {
			const { content } = message;
			for (const block of content) if (block.type === "text") chars += block.text.length;
			else if (block.type === "image") chars += 4800;
			return Math.ceil(chars / 4);
		}
	}
	return 0;
}
function estimateContextTokens(messages) {
	const usageInfo = getLastAssistantUsageInfo(messages);
	if (!usageInfo) {
		let estimated = 0;
		for (const message of messages) estimated += estimateTokens(message);
		return estimated;
	}
	const usageTokens = calculateContextTokens(usageInfo.usage);
	let trailingTokens = 0;
	for (let i = usageInfo.index + 1; i < messages.length; i++) {
		const message = messages[i];
		if (message) trailingTokens += estimateTokens(message);
	}
	return usageTokens + trailingTokens;
}
function shouldCompact(contextTokens, contextWindow, settings) {
	if (!settings.enabled) return false;
	if (contextWindow <= 0) return false;
	return contextTokens > contextWindow - settings.reserveTokens;
}
function createFileOps() {
	return {
		read: /* @__PURE__ */ new Set(),
		written: /* @__PURE__ */ new Set(),
		edited: /* @__PURE__ */ new Set()
	};
}
function extractFileOpsFromMessage(message, fileOps) {
	if (message.role !== "assistant") return;
	const assistant = message;
	if (!Array.isArray(assistant.content)) return;
	for (const block of assistant.content) {
		if (block.type !== "toolCall") continue;
		const args = block.arguments;
		if (!args) continue;
		const path = typeof args.path === "string" ? args.path : void 0;
		if (!path) continue;
		switch (block.name) {
			case "read":
				fileOps.read.add(path);
				break;
			case "write":
				fileOps.written.add(path);
				break;
			case "edit":
				fileOps.edited.add(path);
				break;
		}
	}
}
function computeFileLists(fileOps) {
	const modified = new Set([...fileOps.edited, ...fileOps.written]);
	return {
		readFiles: [...fileOps.read].filter((f) => !modified.has(f)).sort(),
		modifiedFiles: [...modified].sort()
	};
}
function formatFileOperations(readFiles, modifiedFiles) {
	const sections = [];
	if (readFiles.length > 0) sections.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
	if (modifiedFiles.length > 0) sections.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
	if (sections.length === 0) return "";
	return `\n\n${sections.join("\n\n")}`;
}
const TOOL_RESULT_MAX_CHARS = 2e3;
function truncateForSummary(text, maxChars) {
	if (text.length <= maxChars) return text;
	const truncatedChars = text.length - maxChars;
	return `${text.slice(0, maxChars)}\n\n[... ${truncatedChars} more characters truncated]`;
}
/** Serialize messages to text so the summarization model doesn't treat it as a conversation to continue. */
function serializeConversation(messages) {
	const parts = [];
	for (const msg of messages) if (msg.role === "user") {
		const { content } = msg;
		const text = typeof content === "string" ? content : content.filter((c) => c.type === "text").map((c) => c.text).join("");
		if (text) parts.push(`[User]: ${text}`);
	} else if (msg.role === "assistant") {
		const { content } = msg;
		const textParts = [];
		const thinkingParts = [];
		const toolCalls = [];
		for (const block of content) if (block.type === "text") textParts.push(block.text);
		else if (block.type === "thinking") thinkingParts.push(block.thinking);
		else if (block.type === "toolCall") {
			const argsStr = Object.entries(block.arguments).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ");
			toolCalls.push(`${block.name}(${argsStr})`);
		}
		if (thinkingParts.length > 0) parts.push(`[Assistant thinking]: ${thinkingParts.join("\n")}`);
		if (textParts.length > 0) parts.push(`[Assistant]: ${textParts.join("\n")}`);
		if (toolCalls.length > 0) parts.push(`[Assistant tool calls]: ${toolCalls.join("; ")}`);
	} else if (msg.role === "toolResult") {
		const { content } = msg;
		const text = content.filter((c) => c.type === "text").map((c) => c.text).join("");
		if (text) parts.push(`[Tool result]: ${truncateForSummary(text, TOOL_RESULT_MAX_CHARS)}`);
	}
	return parts.join("\n\n");
}
const SUMMARIZATION_SYSTEM_PROMPT = "You are a context summarization assistant. Your task is to read a conversation between a user and an AI coding assistant, then produce a structured summary following the exact format specified.\n\nDo NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.";
const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;
const UPDATE_SUMMARIZATION_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- PRESERVE exact file paths, function names, and error messages
- If something is no longer relevant, you may remove it

Use this EXACT format:

## Goal
[Preserve existing goals, add new ones if the task expanded]

## Constraints & Preferences
- [Preserve existing, add new ones discovered]

## Progress
### Done
- [x] [Include previously done items AND newly completed items]

### In Progress
- [ ] [Current work - update based on progress]

### Blocked
- [Current blockers - remove if resolved]

## Key Decisions
- **[Decision]**: [Brief rationale] (preserve all previous, add new)

## Next Steps
1. [Update based on current state]

## Critical Context
- [Preserve important context, add new if needed]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;
const TURN_PREFIX_SUMMARIZATION_PROMPT = `This is the PREFIX of a turn that was too large to keep. The SUFFIX (recent work) is retained.

Summarize the prefix to provide context for the retained suffix:

## Original Request
[What did the user ask for in this turn?]

## Early Progress
- [Key decisions and work done in the prefix]

## Context for Suffix
- [Information needed to understand the retained recent work]

Be concise. Focus on what's needed to understand the kept suffix.`;
/** Valid cut points: user or assistant messages. Never cut at toolResult. */
function findValidCutPoints(messages, start, end) {
	const cutPoints = [];
	for (let i = start; i < end; i++) {
		const role = messages[i]?.role;
		if (role === "user" || role === "assistant") cutPoints.push(i);
	}
	return cutPoints;
}
function findTurnStartIndex(messages, index, start) {
	for (let i = index; i >= start; i--) if (messages[i]?.role === "user") return i;
	return -1;
}
function findCutPoint(messages, start, end, keepRecentTokens) {
	const cutPoints = findValidCutPoints(messages, start, end);
	if (cutPoints.length === 0) return {
		firstKeptIndex: start,
		turnStartIndex: -1,
		isSplitTurn: false
	};
	let accumulatedTokens = 0;
	let cutIndex = cutPoints[0] ?? start;
	for (let i = end - 1; i >= start; i--) {
		const message = messages[i];
		if (!message) continue;
		const messageTokens = estimateTokens(message);
		accumulatedTokens += messageTokens;
		if (accumulatedTokens >= keepRecentTokens) {
			for (const cutPoint of cutPoints) if (cutPoint >= i) {
				cutIndex = cutPoint;
				break;
			}
			break;
		}
	}
	const isUserMessage = messages[cutIndex]?.role === "user";
	const turnStartIndex = isUserMessage ? -1 : findTurnStartIndex(messages, cutIndex, start);
	return {
		firstKeptIndex: cutIndex,
		turnStartIndex,
		isSplitTurn: !isUserMessage && turnStartIndex !== -1
	};
}
/** Pure function — no I/O. Finds cut point, extracts messages to summarize, tracks file ops. */
function prepareCompaction(messages, settings, previousCompaction) {
	if (messages.length === 0) return void 0;
	const boundaryStart = previousCompaction ? previousCompaction.firstKeptIndex : 0;
	const boundaryEnd = messages.length;
	const tokensBefore = estimateContextTokens(messages);
	const cutPoint = findCutPoint(messages, boundaryStart, boundaryEnd, settings.keepRecentTokens);
	if (cutPoint.firstKeptIndex <= boundaryStart) return void 0;
	const historyEnd = cutPoint.isSplitTurn ? cutPoint.turnStartIndex : cutPoint.firstKeptIndex;
	const messagesToSummarize = messages.slice(boundaryStart, historyEnd);
	const turnPrefixMessages = cutPoint.isSplitTurn ? messages.slice(cutPoint.turnStartIndex, cutPoint.firstKeptIndex) : [];
	const fileOps = createFileOps();
	if (previousCompaction?.details) {
		for (const f of previousCompaction.details.readFiles ?? []) fileOps.read.add(f);
		for (const f of previousCompaction.details.modifiedFiles ?? []) fileOps.edited.add(f);
	}
	for (const msg of messagesToSummarize) extractFileOpsFromMessage(msg, fileOps);
	for (const msg of turnPrefixMessages) extractFileOpsFromMessage(msg, fileOps);
	return {
		firstKeptIndex: cutPoint.firstKeptIndex,
		messagesToSummarize,
		turnPrefixMessages,
		isSplitTurn: cutPoint.isSplitTurn,
		tokensBefore,
		previousSummary: previousCompaction?.summary,
		fileOps,
		settings
	};
}
async function generateSummary(currentMessages, model, reserveTokens, apiKey, signal, previousSummary, observer) {
	const maxTokens = Math.min(Math.floor(.8 * reserveTokens), 16e3);
	const basePrompt = previousSummary ? UPDATE_SUMMARIZATION_PROMPT : SUMMARIZATION_PROMPT;
	let promptText = `<conversation>\n${serializeConversation(currentMessages)}\n</conversation>\n\n`;
	if (previousSummary) promptText += `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n`;
	promptText += basePrompt;
	const summarizationMessages = [{
		role: "user",
		content: [{
			type: "text",
			text: promptText
		}],
		timestamp: Date.now()
	}];
	const completionOptions = {
		maxTokens,
		signal
	};
	if (apiKey) completionOptions.apiKey = apiKey;
	if (model.reasoning) completionOptions.reasoning = "high";
	const context = {
		systemPrompt: SUMMARIZATION_SYSTEM_PROMPT,
		messages: summarizationMessages
	};
	const handle = observer?.start("compaction", model, context, completionOptions);
	let response;
	try {
		response = await completeSimple(model, context, completionOptions);
		if (handle) observer?.end("compaction", handle, model, response, void 0);
	} catch (error) {
		if (handle) observer?.end("compaction", handle, model, void 0, error);
		throw error;
	}
	if (response.stopReason === "error") throw new Error(`Summarization failed: ${response.errorMessage || "Unknown error"}`);
	return {
		text: response.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"),
		usage: response.usage
	};
}
async function generateTurnPrefixSummary(messages, model, reserveTokens, apiKey, signal, observer) {
	const maxTokens = Math.min(Math.floor(.5 * reserveTokens), 16e3);
	const summarizationMessages = [{
		role: "user",
		content: [{
			type: "text",
			text: `<conversation>\n${serializeConversation(messages)}\n</conversation>\n\n${TURN_PREFIX_SUMMARIZATION_PROMPT}`
		}],
		timestamp: Date.now()
	}];
	const completionOptions = {
		maxTokens,
		signal
	};
	if (apiKey) completionOptions.apiKey = apiKey;
	if (model.reasoning) completionOptions.reasoning = "high";
	const context = {
		systemPrompt: SUMMARIZATION_SYSTEM_PROMPT,
		messages: summarizationMessages
	};
	const handle = observer?.start("compaction_prefix", model, context, completionOptions);
	let response;
	try {
		response = await completeSimple(model, context, completionOptions);
		if (handle) observer?.end("compaction_prefix", handle, model, response, void 0);
	} catch (error) {
		if (handle) observer?.end("compaction_prefix", handle, model, void 0, error);
		throw error;
	}
	if (response.stopReason === "error") throw new Error(`Turn prefix summarization failed: ${response.errorMessage || "Unknown error"}`);
	return {
		text: response.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"),
		usage: response.usage
	};
}
async function compact(preparation, model, apiKey, signal, observer) {
	const { messagesToSummarize, turnPrefixMessages, isSplitTurn, tokensBefore, previousSummary, fileOps, settings } = preparation;
	let summary;
	let aggregateUsage;
	const addCallUsage = (usage) => {
		const normalized = fromProviderUsage(usage);
		if (!normalized) return;
		aggregateUsage = aggregateUsage ? addUsage(aggregateUsage, normalized) : normalized;
	};
	if (isSplitTurn && turnPrefixMessages.length > 0) {
		const [historyResult, turnPrefixResult] = await Promise.all([messagesToSummarize.length > 0 ? generateSummary(messagesToSummarize, model, settings.reserveTokens, apiKey, signal, previousSummary, observer) : Promise.resolve({
			text: "No prior history.",
			usage: void 0
		}), generateTurnPrefixSummary(turnPrefixMessages, model, settings.reserveTokens, apiKey, signal, observer)]);
		addCallUsage(historyResult.usage);
		addCallUsage(turnPrefixResult.usage);
		summary = `${historyResult.text}\n\n---\n\n**Turn Context (split turn):**\n\n${turnPrefixResult.text}`;
	} else {
		const historyResult = await generateSummary(messagesToSummarize, model, settings.reserveTokens, apiKey, signal, previousSummary, observer);
		addCallUsage(historyResult.usage);
		summary = historyResult.text;
	}
	const { readFiles, modifiedFiles } = computeFileLists(fileOps);
	summary += formatFileOperations(readFiles, modifiedFiles);
	return {
		summary,
		tokensBefore,
		details: {
			readFiles,
			modifiedFiles
		},
		usage: aggregateUsage
	};
}
//#endregion
//#region src/context.ts
/**
* Context discovery: reads AGENTS.md and .agents/skills/ from a session's
* working directory. Used at runtime by the session initialisation path.
*/
function isWorkspaceSkill(skill) {
	const candidate = skill;
	return candidate.__flueWorkspaceSkill === true && typeof candidate.directory === "string" && typeof candidate.skillMdPath === "string";
}
/** Read AGENTS.md (and CLAUDE.md if present) from a directory. Returns concatenated contents. */
async function readAgentsMd(env, basePath) {
	const parts = [];
	for (const filename of ["AGENTS.md", "CLAUDE.md"]) {
		const filePath = basePath.endsWith("/") ? basePath + filename : `${basePath}/${filename}`;
		if (await env.exists(filePath)) {
			const content = await env.readFile(filePath);
			parts.push(content.trim());
		}
	}
	return parts.join("\n\n");
}
/** Path to the skills directory under a given base path. */
function skillsDirIn(basePath) {
	return basePath.endsWith("/") ? `${basePath}.agents/skills` : `${basePath}/.agents/skills`;
}
/**
* Discover skills from `.agents/skills/<name>/SKILL.md` under basePath.
*
* Skill bodies are intentionally not retained. Autonomous activation
* rereads SKILL.md before injecting its instructions, while direct name
* invocation lets the model read workspace files itself. This keeps
* relative references resolvable and picks up mid-session edits without
* re-initialising the agent. We parse the frontmatter here only to
* populate the system-prompt's "Available Skills" registry.
*
* Discovered skills the user didn't opt into must not be able to brick
* the session: a malformed SKILL.md is skipped with a warning instead of
* failing init(). Explicitly imported/packaged skills stay strict — they
* are validated at build time where a hard error is actionable.
*/
async function discoverLocalSkills(env, basePath) {
	const skillsDir = skillsDirIn(basePath);
	if (!await env.exists(skillsDir)) return {};
	const skills = Object.create(null);
	const entries = await env.readdir(skillsDir);
	for (const entry of entries) {
		const skillDir = `${skillsDir}/${entry}`;
		try {
			if (!(await env.stat(skillDir)).isDirectory) continue;
		} catch {
			continue;
		}
		const skillMdPath = `${skillDir}/SKILL.md`;
		if (!await env.exists(skillMdPath)) continue;
		const content = await env.readFile(skillMdPath);
		let parsed;
		try {
			parsed = parseSkillMarkdown(content, {
				directoryName: entry,
				path: skillMdPath
			});
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			console.warn(`[flue] Skipping invalid workspace skill "${entry}": ${detail}`);
			continue;
		}
		const workspaceSkill = {
			__flueWorkspaceSkill: true,
			name: parsed.name,
			description: parsed.description,
			directory: skillDir,
			skillMdPath
		};
		skills[parsed.name] = workspaceSkill;
	}
	return skills;
}
function mergeSkillCatalog(definitionSkills, discoveredSkills) {
	const merged = Object.create(null);
	for (const skill of definitionSkills) merged[skill.name] = skill;
	for (const [name, skill] of Object.entries(discoveredSkills)) {
		if (Object.hasOwn(merged, name)) throw new Error(`[flue] Skill name "${name}" appears in both agent definition and workspace discovery.`);
		merged[name] = skill;
	}
	return merged;
}
/**
* Headless-mode preamble. Included once at the top of every session's
* system prompt so the model knows it's running without a human operator
* before the first turn — and doesn't get reminded of it on every
* `prompt()` / `skill()` call. Previously this lived in
* `result.ts:buildPromptText` / `buildSkillPrompt` and was inlined into
* each per-call user message; that was redundant noise once the harness
* gained tool-call shape (it can't ask questions or wait for input
* regardless of what the user message says).
*/
const HEADLESS_PREAMBLE = "You are running in headless mode with no human operator. Work autonomously — never ask questions, never wait for user input. Make your best judgment and proceed independently.";
function composeSystemPrompt(agentsMd, skills, env, instructions) {
	const parts = [HEADLESS_PREAMBLE];
	if (instructions) parts.push("", instructions);
	if (agentsMd) parts.push("", agentsMd);
	const skillEntries = Object.values(skills);
	if (skillEntries.length > 0) {
		parts.push("", "## Available Skills", "", "The following skills provide specialized instructions for specific tasks. When a task matches a skill description, call the `activate_skill` tool with that skill name before proceeding so its full instructions are loaded. Skill instructions and supporting resources stay lazy until activation or explicit file reads.", "");
		for (const skill of skillEntries) {
			const desc = skill.description ? ` — ${skill.description}` : "";
			parts.push(`- **${skill.name}**${desc}`);
		}
	}
	if (env) {
		const date = (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", {
			weekday: "short",
			year: "numeric",
			month: "short",
			day: "numeric"
		});
		parts.push("", `Date: ${date}`);
		parts.push(`Working directory: ${env.cwd}`);
		if (env.directoryListing && env.directoryListing.length > 0) parts.push("", "Directory structure:", env.directoryListing.join("\n"));
	}
	return parts.join("\n");
}
/** Discover AGENTS.md, local skills, and directory listing from the session's cwd. */
async function discoverSessionContext(env, instructions, definitionSkills = []) {
	const cwd = env.cwd;
	const agentsMd = await readAgentsMd(env, cwd);
	const skills = mergeSkillCatalog(definitionSkills, await discoverLocalSkills(env, cwd));
	let directoryListing;
	try {
		directoryListing = await env.readdir(cwd);
	} catch {}
	return {
		systemPrompt: composeSystemPrompt(agentsMd, skills, {
			cwd,
			directoryListing
		}, instructions),
		skills
	};
}
//#endregion
//#region src/persisted-images.ts
const IMAGE_DATA_CHUNK_LENGTH = 256 * 1024;
const markerPrefix = "__flue_image_chunks__:";
/**
* Operation entry points (prompt/skill/task) call this before any history
* mutation so oversized images are rejected identically across session store
* adapters, instead of failing later inside SQL persistence and leaving an
* unsaveable entry in in-memory history. The check inside
* `extractImageBlocks` remains as a persistence-layer invariant.
*/
function assertImagesWithinLimit(images) {
	for (const image of images ?? []) if (image.data.length > 14680064) throw new Error(`[flue] Image data exceeds the ${MAX_IMAGE_DATA_LENGTH} character limit.`);
}
function extractSessionEntryImages(entry) {
	if (entry.type !== "message" || !isMessageWithImageContent(entry.message)) return {
		value: entry,
		chunks: []
	};
	const extracted = extractContentImages(entry.message.content);
	return {
		value: {
			...entry,
			message: {
				...entry.message,
				content: extracted.value
			}
		},
		chunks: extracted.chunks
	};
}
function hydrateSessionEntryImages(entry, imageData) {
	if (entry.type !== "message" || !isMessageWithImageContent(entry.message)) {
		assertExactImageGroups([], imageData);
		return entry;
	}
	assertExactImageGroups(markerIds(entry.message.content), imageData);
	return {
		...entry,
		message: {
			...entry.message,
			content: hydrateContentImages(entry.message.content, imageData)
		}
	};
}
function extractDirectSubmissionImages(input) {
	const extracted = extractImageArray(input.payload.images);
	return {
		value: {
			...input,
			payload: {
				...input.payload,
				...extracted.value === void 0 ? {} : { images: extracted.value }
			}
		},
		chunks: extracted.chunks
	};
}
function hydrateDirectSubmissionImages(input, imageData) {
	if (input.payload.images === void 0) {
		assertExactImageGroups([], imageData);
		return input;
	}
	assertExactImageGroups(markerIds(input.payload.images), imageData);
	return {
		...input,
		payload: {
			...input.payload,
			images: hydrateImageArray(input.payload.images, imageData)
		}
	};
}
function isMessageWithImageContent(message) {
	if (!message || typeof message !== "object") return false;
	const role = message.role;
	return role === "user" || role === "toolResult";
}
function extractContentImages(content) {
	if (!Array.isArray(content)) return {
		value: content,
		chunks: []
	};
	return extractImageBlocks(content);
}
function extractImageArray(images) {
	if (images === void 0) return {
		value: void 0,
		chunks: []
	};
	return extractImageBlocks(images);
}
function extractImageBlocks(blocks) {
	const chunks = [];
	let imageIndex = 0;
	return {
		value: blocks.map((block) => {
			if (!isImageBlock(block)) return block;
			if (block.data.length > 14680064) throw new Error(`[flue] Image data exceeds the ${MAX_IMAGE_DATA_LENGTH} character limit.`);
			const imageId = String(imageIndex++);
			const count = Math.max(1, Math.ceil(block.data.length / IMAGE_DATA_CHUNK_LENGTH));
			for (let index = 0; index < count; index++) chunks.push({
				imageId,
				index,
				count,
				data: block.data.slice(index * IMAGE_DATA_CHUNK_LENGTH, (index + 1) * IMAGE_DATA_CHUNK_LENGTH)
			});
			return {
				...block,
				data: `${markerPrefix}${imageId}`
			};
		}),
		chunks
	};
}
function markerIds(content) {
	if (!Array.isArray(content)) return [];
	return content.flatMap((block) => {
		if (!isImageBlock(block) || !block.data.startsWith(markerPrefix)) return [];
		return [block.data.slice(22)];
	});
}
function assertExactImageGroups(markerImageIds, imageData) {
	const markers = new Set(markerImageIds);
	if (markers.size !== markerImageIds.length || markers.size !== imageData.size) throw new Error("[flue] Persisted image chunks do not match persisted image markers.");
	for (const imageId of imageData.keys()) if (!markers.has(imageId)) throw new Error("[flue] Persisted image chunks do not match persisted image markers.");
}
function hydrateContentImages(content, imageData) {
	if (!Array.isArray(content)) return content;
	return hydrateImageArray(content, imageData);
}
function hydrateImageArray(blocks, imageData) {
	return blocks.map((block) => {
		if (!isImageBlock(block) || !block.data.startsWith(markerPrefix)) return block;
		const data = imageData.get(block.data.slice(22));
		if (data === void 0) throw new Error("[flue] Persisted image chunks are missing.");
		return {
			...block,
			data
		};
	});
}
function isImageBlock(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const block = value;
	return block.type === "image" && typeof block.data === "string";
}
//#endregion
//#region src/runtime/stream-chunks.ts
const STREAM_FLUSH_INTERVAL_MS = 3e3;
var StreamChunkWriter = class {
	store;
	streamKey;
	pending = [];
	segmentIndex = 0;
	timer;
	flushing;
	failed = false;
	active = true;
	constructor(store, streamKey) {
		this.store = store;
		this.streamKey = streamKey;
	}
	write(event) {
		if (!this.active || this.failed) return;
		this.pending.push(event);
		if (!this.timer) this.timer = setTimeout(() => {
			this.timer = void 0;
			this.flush().catch((err) => {
				this.failed = true;
				console.warn("[flue:stream-chunks] Throttled flush failed:", err);
			});
		}, STREAM_FLUSH_INTERVAL_MS);
	}
	async flush() {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = void 0;
		}
		if (this.flushing) await this.flushing;
		if (this.failed || this.pending.length === 0) return;
		const events = this.pending;
		this.pending = [];
		const segmentIndex = this.segmentIndex++;
		this.flushing = this.store.appendStreamChunkSegment(this.streamKey, segmentIndex, JSON.stringify(events)).then((inserted) => {
			if (!inserted) this.failed = true;
		});
		try {
			await this.flushing;
		} catch (error) {
			this.failed = true;
			throw error;
		} finally {
			this.flushing = void 0;
		}
		if (this.active && this.pending.length > 0 && !this.timer && !this.failed) this.timer = setTimeout(() => {
			this.timer = void 0;
			this.flush().catch((err) => {
				this.failed = true;
				console.warn("[flue:stream-chunks] Throttled flush failed:", err);
			});
		}, STREAM_FLUSH_INTERVAL_MS);
	}
	async close() {
		this.active = false;
		await this.flush();
	}
	cancel() {
		this.active = false;
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = void 0;
		}
	}
};
function reconstructInterruptedStream(segments, streamKey) {
	const events = segments.flatMap((segment) => parseSegment(segment.body));
	const blocks = [];
	let partial;
	let sawToolCall = false;
	for (const update of events) {
		if ("partial" in update) partial = update.partial;
		if (update.type === "toolcall_start" || update.type === "toolcall_delta" || update.type === "toolcall_end") {
			sawToolCall = true;
			continue;
		}
		if (update.type === "text_delta") {
			const existing = blocks[update.contentIndex];
			if (existing?.type === "text") existing.text += update.delta;
			else blocks[update.contentIndex] = {
				type: "text",
				text: update.delta
			};
		} else if (update.type === "text_end") {
			const existing = blocks[update.contentIndex];
			if (existing?.type === "text") existing.text = update.content;
			else blocks[update.contentIndex] = {
				type: "text",
				text: update.content
			};
		} else if (update.type === "thinking_start") blocks[update.contentIndex] = {
			type: "thinking",
			thinking: ""
		};
		else if (update.type === "thinking_delta") {
			const existing = blocks[update.contentIndex];
			if (existing?.type === "thinking") existing.thinking += update.delta;
			else blocks[update.contentIndex] = {
				type: "thinking",
				thinking: update.delta
			};
		} else if (update.type === "thinking_end") {
			const existing = blocks[update.contentIndex];
			if (existing?.type === "thinking") existing.thinking = update.content;
			else blocks[update.contentIndex] = {
				type: "thinking",
				thinking: update.content
			};
		}
	}
	if (sawToolCall || !partial) return null;
	const content = blocks.filter((block) => {
		if (!block) return false;
		return block.type === "text" ? block.text.length > 0 : block.type === "thinking" && block.thinking.length > 0;
	});
	if (content.length === 0) return null;
	return {
		partial: {
			...partial,
			content,
			stopReason: "aborted",
			errorMessage: "Stream interrupted before completion."
		},
		interrupted: {
			role: "signal",
			type: "stream_interrupted",
			content: "The previous assistant response was interrupted before completion.",
			attributes: { streamKey },
			timestamp: Date.now()
		},
		continued: {
			role: "signal",
			type: "stream_continued",
			content: "Continue the previous assistant response from exactly where it left off. Do not repeat content already provided.",
			attributes: { streamKey },
			timestamp: Date.now()
		}
	};
}
function parseSegment(body) {
	try {
		const parsed = JSON.parse(body);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}
//#endregion
//#region src/session-history.ts
var SessionHistory = class SessionHistory {
	entries;
	byId;
	leafId;
	constructor(entries, leafId) {
		this.entries = [...entries];
		this.leafId = leafId;
		this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
	}
	static empty() {
		return new SessionHistory([], null);
	}
	static fromData(data) {
		if (!data) return SessionHistory.empty();
		if (data.version !== 6) throw new Error(`[flue] Session data version ${String(data.version)} is unsupported. Clear persisted session state created by an earlier Flue beta.`);
		if (typeof data.affinityKey !== "string" || !/^aff_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(data.affinityKey)) throw new Error("[flue] Session data affinity key is malformed. Clear malformed persisted session state.");
		return new SessionHistory(data.entries, data.leafId);
	}
	getLeafId() {
		return this.leafId;
	}
	getActivePath() {
		const path = [];
		let current = this.leafId ? this.byId.get(this.leafId) : void 0;
		while (current) {
			path.push(current);
			current = current.parentId ? this.byId.get(current.parentId) : void 0;
		}
		return path.reverse();
	}
	/**
	* Active-path entries appended after `afterLeafId` (exclusive), in order.
	*
	* - `afterLeafId === null` means "from the start of the path" → returns
	*   the entire active path.
	* - When the id is found, returns entries strictly after it.
	* - When the id is *not* on the current active path (e.g. a branch
	*   switch happened mid-window), returns `[]`. Callers use this for
	*   bounded windowing — falling back to the full path would silently
	*   include unrelated history. An empty result is the safer answer
	*   for usage aggregation: zero is loud (sums won't match expectations)
	*   while full-history is silent overcounting.
	*/
	getActivePathSince(afterLeafId) {
		const path = this.getActivePath();
		if (afterLeafId === null) return path;
		const startIndex = path.findIndex((entry) => entry.id === afterLeafId);
		if (startIndex === -1) return [];
		return path.slice(startIndex + 1);
	}
	buildContextEntries() {
		const path = this.getActivePath();
		const latestCompactionIndex = findLatestCompactionIndex(path);
		if (latestCompactionIndex === -1) return pathToContextEntries(path);
		const compaction = path[latestCompactionIndex];
		const firstKeptIndex = path.findIndex((entry) => entry.id === compaction.firstKeptEntryId);
		const keptStart = firstKeptIndex >= 0 ? firstKeptIndex : latestCompactionIndex + 1;
		const context = [{
			message: createContextSummaryMessage(compaction.summary, compaction.timestamp),
			entry: compaction
		}];
		context.push(...pathToContextEntries(path.slice(keptStart, latestCompactionIndex)));
		context.push(...pathToContextEntries(path.slice(latestCompactionIndex + 1)));
		return context;
	}
	buildContext() {
		return this.buildContextEntries().map((entry) => entry.message);
	}
	getLatestCompaction() {
		const path = this.getActivePath();
		for (let i = path.length - 1; i >= 0; i--) {
			const entry = path[i];
			if (entry?.type === "compaction") return entry;
		}
	}
	appendMessage(message, metadata) {
		const entry = {
			type: "message",
			id: generateEntryId(this.byId),
			parentId: this.leafId,
			timestamp: (/* @__PURE__ */ new Date()).toISOString(),
			message
		};
		if (metadata?.dispatch) entry.dispatch = metadata.dispatch;
		if (metadata?.directSubmissionId) entry.directSubmissionId = metadata.directSubmissionId;
		if (metadata?.submissionTerminal) entry.submissionTerminal = metadata.submissionTerminal;
		this.appendEntry(entry);
		return entry.id;
	}
	findDispatchInput(dispatchId) {
		return this.getActivePath().find((entry) => entry.type === "message" && entry.dispatch?.dispatchId === dispatchId);
	}
	findDirectSubmissionInput(submissionId) {
		return this.getActivePath().find((entry) => entry.type === "message" && entry.directSubmissionId === submissionId);
	}
	findSubmissionTerminal(submissionId) {
		return this.getActivePath().find((entry) => entry.type === "message" && entry.submissionTerminal?.submissionId === submissionId);
	}
	appendMessages(messages) {
		return messages.map((message) => this.appendMessage(message));
	}
	appendCompaction(input) {
		if (!this.byId.has(input.firstKeptEntryId)) throw new Error(`[flue] Cannot compact: entry "${input.firstKeptEntryId}" does not exist.`);
		const entry = {
			type: "compaction",
			id: generateEntryId(this.byId),
			parentId: this.leafId,
			timestamp: (/* @__PURE__ */ new Date()).toISOString(),
			summary: input.summary,
			firstKeptEntryId: input.firstKeptEntryId,
			tokensBefore: input.tokensBefore,
			details: input.details,
			usage: input.usage
		};
		this.appendEntry(entry);
		return entry.id;
	}
	toData(affinityKey, taskSessions, metadata, createdAt, updatedAt) {
		return {
			version: 6,
			affinityKey,
			entries: [...this.entries],
			leafId: this.leafId,
			taskSessions: [...taskSessions],
			metadata,
			createdAt,
			updatedAt
		};
	}
	/**
	* Rewind the active path to a specific entry. Used during interrupted-tool
	* repair to branch from the assistant message when partial out-of-order
	* results need to be replaced with a correctly ordered complete batch.
	*/
	setLeaf(entryId) {
		if (!this.byId.has(entryId)) throw new Error(`[flue] Cannot set leaf: entry "${entryId}" does not exist.`);
		this.leafId = entryId;
	}
	appendEntry(entry) {
		this.entries.push(entry);
		this.byId.set(entry.id, entry);
		this.leafId = entry.id;
	}
};
function pathToContextEntries(path) {
	const context = [];
	let index = 0;
	while (index < path.length) {
		const entry = path[index];
		if (entry?.type === "message") {
			if (entry.message.role === "signal") {
				context.push({
					message: createUserContextMessage(renderSignalMessage(entry.message), entry.timestamp),
					entry
				});
				index += 1;
				continue;
			}
			if (entry.message.role === "assistant") {
				if (entry.message.stopReason === "error" || entry.message.stopReason === "aborted") {
					const nextEntry = path[index + 1];
					const nextNextEntry = path[index + 2];
					if (!(entry.message.stopReason === "aborted" && nextEntry?.type === "message" && nextEntry.message.role === "signal" && nextEntry.message.type === "stream_interrupted" && nextNextEntry?.type === "message" && nextNextEntry.message.role === "signal" && nextNextEntry.message.type === "stream_continued")) {
						index += 1;
						continue;
					}
				}
				const toolCalls = entry.message.content.filter((content) => content.type === "toolCall");
				if (toolCalls.length > 0) {
					const resultEntries = [];
					let resultIndex = index + 1;
					while (resultIndex < path.length) {
						const resultEntry = path[resultIndex];
						if (resultEntry?.type !== "message" || resultEntry.message.role !== "toolResult") break;
						resultEntries.push(resultEntry);
						resultIndex += 1;
					}
					if (isCompleteToolResultBatch(toolCalls, resultEntries)) {
						context.push({
							message: entry.message,
							entry
						});
						for (const resultEntry of resultEntries) context.push({
							message: resultEntry.message,
							entry: resultEntry
						});
					}
					index = resultIndex;
					continue;
				}
				context.push({
					message: entry.message,
					entry
				});
				index += 1;
				continue;
			}
			if (entry.message.role !== "toolResult") context.push({
				message: entry.message,
				entry
			});
		}
		index += 1;
	}
	return context;
}
function isCompleteToolResultBatch(toolCalls, resultEntries) {
	if (toolCalls.length !== resultEntries.length) return false;
	const seenToolCallIds = /* @__PURE__ */ new Set();
	for (let index = 0; index < toolCalls.length; index++) {
		const toolCall = toolCalls[index];
		const result = resultEntries[index]?.message;
		if (!toolCall || !result || result.role !== "toolResult") return false;
		if (seenToolCallIds.has(toolCall.id)) return false;
		seenToolCallIds.add(toolCall.id);
		if (result.toolCallId !== toolCall.id || result.toolName !== toolCall.name) return false;
	}
	return true;
}
function findLatestCompactionIndex(path) {
	for (let i = path.length - 1; i >= 0; i--) if (path[i]?.type === "compaction") return i;
	return -1;
}
function createContextSummaryMessage(summary, timestamp) {
	return createUserContextMessage(renderSignalMessage({
		role: "signal",
		type: "context_summary",
		tagName: "compaction",
		content: summary,
		timestamp: new Date(timestamp).getTime()
	}), timestamp);
}
function createUserContextMessage(text, timestamp, images = []) {
	return {
		role: "user",
		content: [{
			type: "text",
			text
		}, ...images],
		timestamp: new Date(timestamp).getTime()
	};
}
function renderSignalMessage(message) {
	const tagName = message.tagName ?? "signal";
	return `<${tagName}${[["type", message.type], ...Object.entries(message.attributes ?? {})].map(([name, value]) => ` ${escapeXmlAttribute(name ?? "")}="${escapeXmlAttribute(value ?? "")}"`).join("")}>\n${escapeXmlText(message.content)}\n</${tagName}>`;
}
function escapeXmlText(value) {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function escapeXmlAttribute(value) {
	return escapeXmlText(value).replaceAll("\"", "&quot;");
}
function generateEntryId(byId) {
	for (let i = 0; i < 100; i++) {
		const id = crypto.randomUUID().slice(0, 8);
		if (!byId.has(id)) return id;
	}
	return crypto.randomUUID();
}
//#endregion
//#region src/shell.ts
/**
* Run `command` through `env.exec` wrapped in the bash tool-event envelope:
* a `tool_start` emit up front, then a terminal `tool` emit carrying either
* the formatted bash result or the `details: { command, exitCode: -1 }`
* error-result shape. The optional `record` hook runs before each terminal
* emit so `session.shell()` can append its transcript triple at the same
* point in the sequence on both branches.
*/
async function execShellWithEvents(env, emit, command, options, signal, record) {
	const toolCallId = crypto.randomUUID();
	const startedAt = Date.now();
	const args = { command };
	if (options?.cwd !== void 0) args.cwd = options.cwd;
	if (options?.env !== void 0) args.env = redactEnvValues(options.env);
	emit({
		type: "tool_start",
		toolName: "bash",
		toolCallId,
		args
	});
	try {
		const result = await env.exec(command, {
			env: options?.env,
			cwd: options?.cwd,
			timeoutMs: options?.timeoutMs,
			signal
		});
		const shellResult = {
			stdout: result.stdout,
			stderr: result.stderr,
			exitCode: result.exitCode
		};
		const toolResult = formatBashResult(shellResult, command);
		await record?.(toolCallId, args, toolResult, false);
		emit({
			type: "tool",
			toolName: "bash",
			toolCallId,
			isError: false,
			result: toolResult,
			durationMs: Date.now() - startedAt
		});
		return shellResult;
	} catch (error) {
		const errResult = {
			content: [{
				type: "text",
				text: getErrorMessage(error)
			}],
			details: {
				command,
				exitCode: -1
			}
		};
		await record?.(toolCallId, args, errResult, true);
		emit({
			type: "tool",
			toolName: "bash",
			toolCallId,
			isError: true,
			result: errResult,
			durationMs: Date.now() - startedAt
		});
		throw error;
	}
}
function getErrorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}
function redactEnvValues(env) {
	return Object.fromEntries(Object.keys(env).map((key) => [key, "<redacted>"]));
}
//#endregion
//#region src/submission-state.ts
/**
* Classify how far a persisted submission input progressed.
*
* @param following - `history.getActivePathSince(inputEntry.id)` for the
*   persisted input entry, or `undefined` when the input entry is absent
*   from history.
* @param opts.contextWindow - The active model's context window, used for
*   silent-overflow detection; pass 0 when no model is resolved (only
*   explicit overflow error messages are detected then).
*/
function classifySubmissionState(following, opts) {
	if (following === void 0) return { kind: "absent" };
	if (following.some((entry) => entry.type === "message" && entry.message.role === "user")) return { kind: "advanced_past_input" };
	const assistant = following.findLast((entry) => entry.type === "message" && entry.message.role === "assistant")?.message;
	if (!assistant) return {
		kind: "resume",
		mode: "input_only",
		consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
	};
	const overflow = isContextOverflow(assistant, opts.contextWindow);
	if (isCompletedAssistantResponse(assistant)) return {
		kind: "completed",
		assistant,
		overflow
	};
	if (overflow) return {
		kind: "resume",
		mode: "overflow",
		assistant,
		consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
	};
	if (isRetryableModelError(assistant)) return {
		kind: "resume",
		mode: "transient_retry",
		assistant,
		consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
	};
	if (assistant.stopReason === "aborted" && following.some((entry) => entry.type === "message" && entry.message.role === "signal" && entry.message.type === "stream_continued")) return {
		kind: "resume",
		mode: "stream_continuation",
		assistant,
		consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
	};
	if (assistant.stopReason === "toolUse") {
		if (following.some((entry) => entry.type === "message" && entry.message.role === "toolResult")) return {
			kind: "resume",
			mode: findTrailingPartialToolBatch(following) ? "tool_results_partial" : "tool_results",
			assistant,
			consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
		};
		return {
			kind: "tool_use_unresolved",
			assistant
		};
	}
	if (assistant.stopReason === "aborted") {
		if (findTrailingPartialToolBatch(following)) return {
			kind: "resume",
			mode: "tool_results_partial",
			assistant,
			consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
		};
		return {
			kind: "resume",
			mode: "aborted_partial",
			assistant,
			consecutiveRetryableErrors: countConsecutiveRetryableModelErrors(following)
		};
	}
	return {
		kind: "terminal_error",
		reason: assistant.errorMessage ?? assistant.stopReason
	};
}
/**
* Locate the trailing toolUse turn whose persisted tool-result batch is
* incomplete — the persistence shape left behind when an abort breaks the
* tool loop mid-batch. The toolUse assistant is either the last assistant in
* `following`, or the second-to-last when the final entry is the aborted
* partial of the next turn the abort also cut short.
*
* Conservative by construction: returns undefined when the batch is
* complete (every call id has a recorded result), when a recovered stream
* continuation exists (resumption continues from the recovered partial and
* must not rewind history), or when any unexpected entry interrupts the
* trailing `assistant → toolResults → [aborted assistant]` shape.
*
* Both the classifier and the session-side repair derive the batch through
* this single function so they can never disagree about which turn is
* incomplete.
*/
function findTrailingPartialToolBatch(following) {
	if (following.some((entry) => entry.type === "message" && entry.message.role === "signal" && entry.message.type === "stream_continued")) return;
	let end = following.length;
	const lastEntry = following[end - 1];
	if (lastEntry?.type === "message" && lastEntry.message.role === "assistant" && lastEntry.message.stopReason === "aborted") end -= 1;
	let index = end - 1;
	const resultIds = /* @__PURE__ */ new Set();
	while (index >= 0) {
		const entry = following[index];
		if (entry?.type !== "message" || entry.message.role !== "toolResult") break;
		resultIds.add(entry.message.toolCallId);
		index -= 1;
	}
	const assistantEntry = following[index];
	if (index < 0 || assistantEntry?.type !== "message" || assistantEntry.message.role !== "assistant") return;
	const assistant = assistantEntry.message;
	if (assistant.stopReason !== "toolUse") return void 0;
	const toolCalls = assistant.content.flatMap((content) => content.type === "toolCall" ? [{
		type: "toolCall",
		id: content.id,
		name: content.name
	}] : []);
	if (toolCalls.length === 0) return void 0;
	if (toolCalls.every((toolCall) => resultIds.has(toolCall.id))) return void 0;
	return {
		entryId: assistantEntry.id,
		assistant,
		toolCalls
	};
}
function isRetryableModelError(message) {
	if (message.stopReason !== "error" || !message.errorMessage) return false;
	return /overloaded|rate.?limit|too many requests|429|500|502|503|504|service.?unavailable|server.?error|network.?error|connection.?(?:reset|refused|lost)|socket hang up|fetch failed|timed? out|timeout|terminated/i.test(message.errorMessage);
}
function isCompletedAssistantResponse(message) {
	return message.stopReason === "stop" || message.stopReason === "length";
}
function countConsecutiveRetryableModelErrors(entries) {
	let count = 0;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry?.type !== "message") continue;
		if (entry.message.role === "user") return count;
		if (entry.message.role !== "assistant") continue;
		if (!isRetryableModelError(entry.message)) return count;
		count += 1;
	}
	return count;
}
//#endregion
//#region src/session.ts
const MAX_TASK_DEPTH = 4;
const MAX_TRANSIENT_MODEL_RETRIES = 3;
const TRANSIENT_MODEL_RETRY_BASE_DELAY_MS = 2e3;
function toTurnMessage(message) {
	if (message.role === "signal") return {
		role: "user",
		content: renderSignalMessage(message)
	};
	if (message.role === "user") return {
		role: "user",
		content: typeof message.content === "string" ? message.content : message.content.map(toTurnContent)
	};
	if (message.role === "assistant") return {
		role: "assistant",
		content: message.content.map(toTurnContent)
	};
	if (message.role === "toolResult") return {
		role: "toolResult",
		toolCallId: message.toolCallId,
		toolName: message.toolName,
		content: message.content.map(toTurnContent),
		isError: message.isError
	};
	throw new Error(`[flue] Unsupported message role in turn context: ${message.role}`);
}
function toTurnContent(block) {
	if (block.type === "text") return {
		type: "text",
		text: block.text,
		textSignature: block.textSignature
	};
	if (block.type === "image") return {
		type: "image",
		data: IMAGE_DATA_OMITTED,
		mimeType: block.mimeType
	};
	if (block.type === "thinking") return {
		type: "thinking",
		thinking: block.thinking,
		thinkingSignature: block.thinkingSignature,
		redacted: block.redacted
	};
	return {
		type: "toolCall",
		id: block.id,
		name: block.name,
		arguments: block.arguments,
		thoughtSignature: block.thoughtSignature
	};
}
function getRegisteredPackagedSkills(skills, packagedSkills) {
	const registered = {};
	for (const skill of Object.values(skills)) {
		if (!("__flueSkillReference" in skill)) continue;
		const packaged = packagedSkills?.[skill.id];
		if (packaged) registered[skill.id] = packaged;
	}
	return registered;
}
/** In-memory session store. Sessions persist for the lifetime of the process. */
var InMemorySessionStore = class {
	store = /* @__PURE__ */ new Map();
	async save(id, data) {
		this.store.set(id, data);
	}
	async load(id) {
		return this.store.get(id) ?? null;
	}
	async delete(id) {
		this.store.delete(id);
	}
};
function createDispatchInputSignal(input) {
	return {
		role: "signal",
		type: "dispatch_input",
		tagName: "dispatch",
		content: stableStringify(input.input),
		attributes: {
			agent: input.agent,
			id: input.id,
			session: "default",
			dispatchId: input.dispatchId,
			acceptedAt: input.acceptedAt
		},
		timestamp: Date.now()
	};
}
function dispatchMetadata(input) {
	return { dispatchId: input.dispatchId };
}
function stableStringify(value) {
	return JSON.stringify(sortJsonLike(value), null, 2);
}
function sortJsonLike(value) {
	if (Array.isArray(value)) return value.map(sortJsonLike);
	if (!value || typeof value !== "object") return value;
	const sorted = {};
	for (const key of Object.keys(value).sort()) sorted[key] = sortJsonLike(value[key]);
	return sorted;
}
function modelRetryDelayMs(attempt) {
	const baseDelay = TRANSIENT_MODEL_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
	return Math.round(baseDelay * (.75 + Math.random() * .25));
}
function sleepUntilRetry(delayMs, signal) {
	if (signal.aborted) return Promise.reject(abortErrorFor(signal));
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, delayMs);
		const onAbort = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			reject(abortErrorFor(signal));
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
var Session = class {
	name;
	fs;
	metadata;
	taskSessions;
	agentLoop;
	storageKey;
	affinityKey;
	config;
	env;
	store;
	history;
	createdAt;
	compactionAbortController;
	modelRetryAbortController;
	eventCallback;
	agentTools;
	toolFactory;
	deleted = false;
	deletionPromise;
	activeOperation;
	activeOperationId;
	toolStartTimes = /* @__PURE__ */ new Map();
	turnStartTime;
	activeTurnId;
	activeTasks = /* @__PURE__ */ new Set();
	taskDepth;
	createTaskSession;
	onDelete;
	submissionStore;
	pendingSave = Promise.resolve();
	agentLoopMessageCheckpointCursor = 0;
	activeJournalCallbacks;
	activeTimeoutAt;
	activeTurnCanCommitJournal = false;
	activeStreamChunkWriter;
	/**
	* Stream keys whose chunk segments belong to aborted/error turns of this
	* session. They are kept durable so restart reconciliation can recover the
	* partial stream, and deleted once a later turn checkpoint supersedes them.
	*/
	staleStreamChunkKeys = /* @__PURE__ */ new Set();
	activeSubmissionId;
	activeSubmissionAttemptId;
	emitTurnRequestAndStream = async (model, context, options) => {
		if (this.activeTurnId === void 0) this.activeTurnId = generateTurnId();
		const turnId = this.activeTurnId;
		const streamKey = this.activeSubmissionId && this.activeSubmissionAttemptId ? `${this.activeSubmissionId}:${turnId}:${this.activeSubmissionAttemptId}` : void 0;
		const state = {
			operationId: this.activeOperationId ?? generateOperationId(),
			turnId,
			checkpointLeafId: this.history.getLeafId() ?? void 0,
			streamKey
		};
		await this.activeJournalCallbacks?.beforeProvider?.(state);
		if (streamKey && this.submissionStore) this.activeStreamChunkWriter = new StreamChunkWriter(this.submissionStore, streamKey);
		else {
			this.activeStreamChunkWriter?.cancel();
			this.activeStreamChunkWriter = void 0;
		}
		this.emitTurnRequest(turnId, "agent", model, context, options?.reasoning);
		await this.activeJournalCallbacks?.providerStarted?.(state);
		return streamSimple(model, context, options);
	};
	emitTurnRequest(turnId, purpose, model, context, reasoning) {
		const tools = context.tools?.map((tool) => ({
			name: tool.name,
			description: tool.description,
			parameters: tool.parameters
		}));
		this.emit({
			type: "turn_request",
			turnId,
			purpose,
			model: model.id,
			provider: model.provider,
			api: model.api,
			input: {
				systemPrompt: context.systemPrompt,
				messages: context.messages.map(toTurnMessage),
				tools
			},
			reasoning
		});
	}
	constructor(options) {
		this.name = options.name;
		this.storageKey = options.storageKey;
		this.affinityKey = options.affinityKey;
		this.config = options.config;
		this.env = options.env;
		this.fs = createFlueFs(options.env);
		this.store = options.store;
		this.agentTools = options.agentTools ?? [];
		this.toolFactory = options.toolFactory;
		this.taskDepth = options.taskDepth ?? 0;
		this.createTaskSession = options.createTaskSession;
		this.onDelete = options.onDelete;
		this.submissionStore = options.submissionStore;
		this.metadata = options.existingData?.metadata ?? {};
		this.taskSessions = options.existingData?.taskSessions ?? [];
		this.createdAt = options.existingData?.createdAt;
		this.history = SessionHistory.fromData(options.existingData);
		const systemPrompt = this.config.systemPrompt;
		const builtinTools = this.createBuiltinTools(this.env, []);
		const tools = [...builtinTools, ...this.createCustomTools(this.agentTools, builtinTools)];
		const previousMessages = this.history.buildContext();
		this.agentLoop = new Agent({
			initialState: {
				systemPrompt,
				model: this.config.model,
				tools,
				messages: previousMessages,
				thinkingLevel: this.config.thinkingLevel ?? "medium"
			},
			getApiKey: (provider) => this.getProviderApiKey(provider),
			onPayload: (payload, model) => this.applyProviderPayloadOverrides(payload, model),
			streamFn: this.emitTurnRequestAndStream,
			toolExecution: "parallel",
			sessionId: this.affinityKey
		});
		this.agentLoopMessageCheckpointCursor = this.agentLoop.state.messages.length;
		this.eventCallback = options.onAgentEvent;
		this.agentLoop.subscribe(async (event) => {
			switch (event.type) {
				case "agent_start":
					this.emit({ type: "agent_start" });
					break;
				case "turn_start":
					this.turnStartTime = Date.now();
					this.activeTurnId ??= generateTurnId();
					this.activeTurnCanCommitJournal = false;
					this.emit({
						type: "turn_start",
						turnId: this.activeTurnId,
						purpose: "agent"
					});
					break;
				case "message_start": {
					const turnId = this.activeTurnId ?? generateTurnId();
					this.activeTurnId = turnId;
					this.emit({
						type: "message_start",
						message: event.message,
						turnId
					});
					break;
				}
				case "message_update": {
					this.activeStreamChunkWriter?.write(event.assistantMessageEvent);
					const aEvent = event.assistantMessageEvent;
					if (aEvent.type === "text_delta") this.emit({
						type: "text_delta",
						text: aEvent.delta
					});
					else if (aEvent.type === "thinking_start") this.emit({ type: "thinking_start" });
					else if (aEvent.type === "thinking_delta") this.emit({
						type: "thinking_delta",
						delta: aEvent.delta
					});
					else if (aEvent.type === "thinking_end") this.emit({
						type: "thinking_end",
						content: aEvent.content
					});
					break;
				}
				case "message_end": {
					const turnId = this.activeTurnId ?? generateTurnId();
					this.activeTurnId = turnId;
					if (event.message.role === "assistant") {
						const toolCalls = event.message.content.filter((content) => content.type === "toolCall");
						if (toolCalls.length > 0) {
							await this.checkpointHarnessMessages();
							await this.activeJournalCallbacks?.toolRequestRecorded?.({
								operationId: this.activeOperationId ?? generateOperationId(),
								turnId: this.activeTurnId ?? generateTurnId(),
								checkpointLeafId: this.history.getLeafId() ?? void 0,
								toolRequest: { toolCalls }
							});
						}
					}
					if (event.message.role === "user") await this.checkpointHarnessMessages();
					this.emit({
						type: "message_end",
						message: event.message,
						turnId
					});
					break;
				}
				case "tool_execution_start":
					this.toolStartTimes.set(event.toolCallId, Date.now());
					this.emit({
						type: "tool_start",
						toolName: event.toolName,
						toolCallId: event.toolCallId,
						args: event.args
					});
					break;
				case "tool_execution_update": break;
				case "tool_execution_end":
					this.emit({
						type: "tool",
						toolName: event.toolName,
						toolCallId: event.toolCallId,
						isError: event.isError,
						result: event.result,
						durationMs: durationSince(this.toolStartTimes.get(event.toolCallId))
					});
					this.toolStartTimes.delete(event.toolCallId);
					break;
				case "turn_end": {
					const turnId = this.activeTurnId ?? generateTurnId();
					await this.activeStreamChunkWriter?.flush();
					const message = event.message;
					const assistant = message.role === "assistant" ? message : void 0;
					const turnInterrupted = assistant?.stopReason === "aborted" || assistant?.stopReason === "error";
					this.activeTurnCanCommitJournal = !turnInterrupted;
					if (turnInterrupted && this.activeStreamChunkWriter) this.staleStreamChunkKeys.add(this.activeStreamChunkWriter.streamKey);
					await this.checkpointHarnessMessages();
					this.emit({
						type: "turn_messages",
						turnId,
						purpose: "agent",
						message: event.message,
						toolResults: event.toolResults
					});
					const output = assistant ? toTurnMessage(assistant) : void 0;
					const model = this.agentLoop.state.model;
					this.emit({
						type: "turn",
						turnId,
						purpose: "agent",
						durationMs: durationSince(this.turnStartTime),
						model: model?.id,
						provider: model?.provider,
						api: model?.api,
						output,
						usage: fromProviderUsage(assistant?.usage),
						stopReason: assistant?.stopReason,
						isError: assistant?.stopReason === "error" || assistant?.stopReason === "aborted",
						error: assistant?.errorMessage
					});
					this.turnStartTime = void 0;
					this.activeTurnId = void 0;
					await this.activeStreamChunkWriter?.close();
					this.activeStreamChunkWriter = void 0;
					break;
				}
				case "agent_end":
					await this.activeStreamChunkWriter?.flush();
					await this.checkpointHarnessMessages();
					this.emit({
						type: "agent_end",
						messages: event.messages
					});
					this.turnStartTime = void 0;
					this.activeTurnId = void 0;
					await this.activeStreamChunkWriter?.close();
					this.activeStreamChunkWriter = void 0;
					break;
			}
		});
	}
	resolveCompactionSettings(model) {
		const cc = this.config.compaction;
		const defaults = model ? deriveCompactionDefaults({
			contextWindow: model.contextWindow ?? 0,
			maxTokens: model.maxTokens ?? 0
		}) : DEFAULT_COMPACTION_SETTINGS;
		if (cc === false) return {
			...defaults,
			enabled: false
		};
		if (!cc) return defaults;
		return {
			enabled: true,
			reserveTokens: cc.reserveTokens ?? defaults.reserveTokens,
			keepRecentTokens: cc.keepRecentTokens ?? defaults.keepRecentTokens
		};
	}
	prompt(text, options) {
		return createCallHandle(options?.signal, (signal) => this.runOperation("prompt", signal, async () => {
			const schema = options?.result;
			return this.runPromptCall({
				promptText: buildPromptText(text, schema),
				schema,
				tools: options?.tools,
				model: options?.model,
				thinkingLevel: options?.thinkingLevel,
				images: options?.images,
				errorLabel: "prompt",
				callSite: "this prompt() call",
				signal
			});
		}));
	}
	inspectSubmissionInput(input) {
		return this.inspectPersistedInput(input.kind === "dispatch" ? this.history.findDispatchInput(input.dispatchId) : this.history.findDirectSubmissionInput(input.submissionId));
	}
	/**
	* Reconstruct the submission result from persisted history for a
	* submission whose canonical response completed but whose settlement was
	* interrupted. Mirrors the response shape of `processSubmissionInput`
	* (text/usage/model) without replaying any provider work, so
	* reconciliation can resolve a waiting observer with the real result.
	* Returns undefined when the input or a completed response is absent.
	*/
	reconstructSubmissionResult(input) {
		const inputEntry = input.kind === "dispatch" ? this.history.findDispatchInput(input.dispatchId) : this.history.findDirectSubmissionInput(input.submissionId);
		if (!inputEntry) return void 0;
		const assistant = this.history.getActivePathSince(inputEntry.id).findLast((entry) => entry.type === "message" && entry.message.role === "assistant")?.message;
		if (!assistant || !isCompletedAssistantResponse(assistant)) return void 0;
		return {
			text: assistant.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n"),
			usage: this.aggregateUsageSince(inputEntry.id),
			model: {
				provider: assistant.provider,
				id: assistant.model
			}
		};
	}
	processSubmissionInput(input, options) {
		return createCallHandle(void 0, (signal) => this.runOperation("prompt", signal, () => input.kind === "dispatch" ? this.runPersistedDispatchInput(agentSubmissionDispatchInput(input), signal, options) : this.runPersistedDirectSubmissionInput(input, signal, options)));
	}
	/**
	* Repair interrupted tool calls by building a complete ordered result batch
	* for all tool calls in the journal's toolRequest. Already-settled results
	* are preserved (first-write-wins); unresolved tools get synthetic error
	* results. Results are appended in original tool-call order so
	* `isCompleteToolResultBatch` positional matching succeeds.
	*
	* Returns the new leaf ID after repair, or undefined if no repair was needed.
	*/
	async repairInterruptedToolCalls(input, toolRequest) {
		const inputEntry = input.kind === "dispatch" ? this.history.findDispatchInput(input.dispatchId) : this.history.findDirectSubmissionInput(input.submissionId);
		if (!inputEntry) return void 0;
		const following = this.history.getActivePathSince(inputEntry.id);
		const assistant = following.findLast((entry) => entry.type === "message" && entry.message.role === "assistant");
		if (!assistant || assistant.message.stopReason !== "toolUse") return void 0;
		return this.appendRepairedToolResultBatch(assistant.id, toolRequest.toolCalls, following);
	}
	/**
	* Complete the trailing partial tool-result batch left by a turn that was
	* interrupted mid-batch, so resumption continues from the repaired batch
	* instead of replaying — and re-executing — tool calls whose results were
	* already recorded. Same conservative semantics as
	* `repairInterruptedToolCalls`, with the batch derived from persisted
	* history (the journal's toolRequest does not survive the next turn the
	* abort also cut short). No-op when no trailing partial batch exists.
	*/
	async repairTrailingPartialToolBatch(inputEntry) {
		const following = this.history.getActivePathSince(inputEntry.id);
		const partial = findTrailingPartialToolBatch(following);
		if (!partial) return;
		await this.appendRepairedToolResultBatch(partial.entryId, partial.toolCalls, following);
	}
	/**
	* Shared repair core: build a complete ordered result batch for
	* `toolCalls`, preserving already-settled results (first-write-wins) and
	* synthesizing interrupted-marker error results for unresolved calls —
	* never a fabricated or assumed outcome. Returns the new leaf ID, or
	* undefined when every call already has a result.
	*/
	async appendRepairedToolResultBatch(assistantEntryId, toolCalls, following) {
		const settledByCallId = /* @__PURE__ */ new Map();
		for (const entry of following) if (entry.type === "message" && entry.message.role === "toolResult") {
			const result = entry.message;
			if (!settledByCallId.has(result.toolCallId)) settledByCallId.set(result.toolCallId, result);
		}
		if (!toolCalls.some((tc) => !settledByCallId.has(tc.id))) return void 0;
		const now = Date.now();
		const orderedResults = toolCalls.map((tc) => {
			const settled = settledByCallId.get(tc.id);
			if (settled) return settled;
			return {
				role: "toolResult",
				toolCallId: tc.id,
				toolName: tc.name,
				content: [{
					type: "text",
					text: JSON.stringify({
						type: "interrupted",
						message: "Tool execution was interrupted before completion. The outcome is unknown."
					})
				}],
				isError: true,
				timestamp: now
			};
		});
		this.history.setLeaf(assistantEntryId);
		this.history.appendMessages(orderedResults);
		this.rebuildHarnessContext();
		await this.save();
		return this.history.getLeafId() ?? void 0;
	}
	async recoverInterruptedStream(streamKey, turnCheckpointLeafId) {
		if (!this.submissionStore) return false;
		const recovered = reconstructInterruptedStream(await this.submissionStore.getStreamChunkSegments(streamKey), streamKey);
		if (!recovered) return false;
		const activePath = this.history.getActivePath();
		if (activePath.some((entry) => entry.type === "message" && entry.message.role === "signal" && entry.message.type === "stream_continued" && entry.message.attributes?.streamKey === streamKey)) return true;
		const last = activePath.at(-1);
		const partialAlreadyCheckpointed = last?.type === "message" && last.message.role === "assistant" && last.message.stopReason === "aborted" && last.id !== turnCheckpointLeafId;
		this.history.appendMessages(partialAlreadyCheckpointed ? [recovered.interrupted, recovered.continued] : [
			recovered.partial,
			recovered.interrupted,
			recovered.continued
		]);
		this.rebuildHarnessContext();
		await this.save();
		return true;
	}
	async recordSubmissionTerminal(input) {
		if (this.history.findSubmissionTerminal(input.submissionId)) return;
		let body = input.message;
		if (input.interruptedTools && input.interruptedTools.length > 0) {
			const toolList = input.interruptedTools.map((t) => `  - ${t.name} (${t.id})`).join("\n");
			body += `\n\nInterrupted tool call(s):\n${toolList}`;
		}
		const signal = {
			role: "signal",
			type: "submission_interrupted",
			content: body,
			attributes: {
				submissionId: input.submissionId,
				kind: input.kind,
				reason: input.reason
			},
			timestamp: Date.now()
		};
		this.history.appendMessage(signal, { submissionTerminal: {
			submissionId: input.submissionId,
			kind: input.kind,
			reason: input.reason
		} });
		this.rebuildHarnessContext();
		await this.save();
	}
	skill(skill, options) {
		return createCallHandle(options?.signal, (signal) => this.runOperation("skill", signal, async () => {
			const schema = options?.result;
			let promptText;
			let skillName;
			let activePackagedSkills;
			if (typeof skill === "string") {
				const registered = this.config.skills[skill];
				if (registered && "__flueSkillReference" in registered) {
					const packaged = this.resolvePackagedSkill(registered);
					promptText = buildPackagedSkillPrompt(registered, packaged, options?.args, schema);
					activePackagedSkills = { [registered.id]: packaged };
				} else if (registered) promptText = buildSkillByPathlessNamePrompt(skill, options?.args, schema);
				else this.throwMissingSkill(skill);
				skillName = skill;
			} else {
				const packaged = this.resolvePackagedSkill(skill);
				promptText = buildPackagedSkillPrompt(skill, packaged, options?.args, schema);
				activePackagedSkills = { [skill.id]: packaged };
				skillName = skill.name;
			}
			return this.runPromptCall({
				promptText,
				schema,
				tools: options?.tools,
				model: options?.model,
				thinkingLevel: options?.thinkingLevel,
				images: options?.images,
				errorLabel: `skill("${skillName}")`,
				callSite: `this skill("${skillName}") call`,
				activePackagedSkills,
				signal
			});
		}));
	}
	task(text, options) {
		return createCallHandle(options?.signal, (signal) => this.runOperation("task", signal, async () => (await this.executeTask(text, options, signal)).output));
	}
	shell(command, options) {
		return createCallHandle(options?.signal, (signal) => this.runOperation("shell", signal, () => execShellWithEvents(this.env, (event) => this.emit(event), command, options, signal, (toolCallId, args, result, isError) => this.appendShellTriple(toolCallId, args, result, isError))));
	}
	async compact() {
		await this.runOperation("compact", void 0, async () => {
			await this.runCompaction("manual");
		});
	}
	abort() {
		this.agentLoop.abort();
		this.compactionAbortController?.abort();
		this.modelRetryAbortController?.abort();
		for (const task of this.activeTasks) task.abort();
	}
	/**
	* Detach a child task session after its task completes. Aborts pending
	* work and fires the onDelete callback but does NOT delete stored data —
	* child session storage is parent-owned and cleaned up when the parent
	* session is deleted via the session-tree cascade.
	*/
	close() {
		if (this.deleted) return;
		this.deleted = true;
		this.abort();
		this.onDelete?.();
	}
	delete() {
		if (this.deletionPromise) return this.deletionPromise;
		if (this.deleted) return Promise.resolve();
		if (this.activeOperation) return Promise.reject(new SessionBusyError({
			session: this.name,
			activeOperation: this.activeOperation
		}));
		this.deleted = true;
		this.deletionPromise = Promise.resolve().then(() => {
			const deleteTree = () => deleteSessionTree(this.store, this.storageKey);
			return this.submissionStore?.deleteSession(this.storageKey, deleteTree) ?? deleteTree();
		}).then(() => {
			this.onDelete?.();
		}).catch((error) => {
			this.deleted = false;
			this.deletionPromise = void 0;
			throw error;
		});
		return this.deletionPromise;
	}
	/** Precedence: call-level > agent-level default. */
	resolveModelForCall(modelSpecifier, callSite) {
		const model = modelSpecifier ? this.config.resolveModel(modelSpecifier) : this.config.model;
		return this.requireModel(model, callSite);
	}
	/** Precedence: call-level > agent-level default > 'medium'. */
	resolveThinkingLevelForCall(callValue) {
		return callValue ?? this.config.thinkingLevel ?? "medium";
	}
	/**
	* Throws a clear, actionable error when no model is configured for a call.
	* Use with the resolved model (post-precedence) to guarantee we never hand
	* `undefined` to the underlying agent.
	*/
	requireModel(model, callSite) {
		if (model) return model;
		throw new ModelNotConfiguredError({ callSite });
	}
	getProviderApiKey(providerId) {
		return getRegisteredApiKey(providerId);
	}
	/**
	* Provider-specific payload overrides. Returning undefined keeps the
	* upstream-built payload as-is.
	*/
	applyProviderPayloadOverrides(payload, model) {
		if (model.api !== "openai-responses" && model.api !== "azure-openai-responses") return;
		if (!getRegisteredStoreResponses(model.provider)) return;
		return {
			...payload,
			store: true
		};
	}
	resolvePackagedSkill(reference) {
		const packaged = this.config.packagedSkills?.[reference.id];
		if (!packaged) throw new Error(`[flue] Packaged skill "${reference.name}" is unavailable for this application build.`);
		return packaged;
	}
	async activateSkillForTool(name) {
		const registered = this.config.skills[name];
		if (!registered) this.throwMissingSkill(name);
		if ("__flueSkillReference" in registered) return buildPackagedSkillPrompt(registered, this.resolvePackagedSkill(registered));
		if (isWorkspaceSkill(registered)) return buildWorkspaceSkillPrompt(registered.name, registered.directory, registered.skillMdPath, await this.env.readFile(registered.skillMdPath));
		return buildSkillByPathlessNamePrompt(name);
	}
	throwMissingSkill(skill) {
		throw new SkillNotRegisteredError({
			skill,
			available: Object.keys(this.config.skills),
			skillsDir: skillsDirIn(this.env.cwd)
		});
	}
	createCustomTools(tools, builtinTools) {
		this.validateCustomToolNames(tools, builtinTools);
		return tools.map((rawToolDef) => {
			const toolDef = normalizeToolDefinition(rawToolDef);
			return {
				name: toolDef.name,
				label: toolDef.name,
				description: toolDef.description,
				parameters: toolDef.parameters,
				async execute(_toolCallId, params, signal) {
					if (signal?.aborted) throw abortErrorFor(signal);
					return {
						content: [{
							type: "text",
							text: await toolDef.execute(params, signal)
						}],
						details: { customTool: toolDef.name }
					};
				}
			};
		});
	}
	/** Reject custom tools that collide with active built-ins or each other. */
	validateCustomToolNames(tools, builtinTools) {
		const reserved = new Set(builtinTools.map((t) => t.name));
		reserved.add("task");
		reserved.add("activate_skill");
		reserved.add(FINISH_TOOL_NAME);
		reserved.add(GIVE_UP_TOOL_NAME);
		const names = /* @__PURE__ */ new Set();
		for (const toolDef of tools) {
			if (reserved.has(toolDef.name)) throw new ToolNameConflictError({
				name: toolDef.name,
				conflict: "reserved",
				source: "custom",
				reserved: [...reserved]
			});
			if (names.has(toolDef.name)) throw new ToolNameConflictError({
				name: toolDef.name,
				conflict: "duplicate",
				source: "custom"
			});
			names.add(toolDef.name);
		}
	}
	/** Build built-in tools from the sandbox adapter or the framework defaults. */
	createBuiltinTools(env, tools, model, thinkingLevel, activePackagedSkills) {
		const runTask = (params, signal) => this.runTaskForTool(params, tools, model, thinkingLevel, signal);
		const packagedSkills = {
			...getRegisteredPackagedSkills(this.config.skills, this.config.packagedSkills),
			...activePackagedSkills
		};
		const skillNames = Object.keys(this.config.skills);
		const activateSkillTool = skillNames.length > 0 ? createActivateSkillTool(skillNames, (name) => this.activateSkillForTool(name)) : void 0;
		const appendActivateSkillTool = (builtinTools) => activateSkillTool ? [...builtinTools, activateSkillTool] : builtinTools;
		if (this.toolFactory) {
			let adapterTools = this.toolFactory(env, { subagents: this.config.subagents ?? {} });
			if (Object.keys(packagedSkills).length > 0) {
				const packagedRead = createPackagedSkillReadTool(packagedSkills);
				const adapterRead = adapterTools.find((tool) => tool.name === "read");
				if (adapterRead) adapterTools = adapterTools.map((tool) => tool !== adapterRead ? tool : {
					...tool,
					execute: (id, params, signal) => {
						const resourcePath = typeof params === "object" && params !== null && "path" in params ? params.path : void 0;
						return typeof resourcePath === "string" && resourcePath.startsWith("/.flue/packaged-skills/") ? packagedRead.execute(id, params, signal) : adapterRead.execute(id, params, signal);
					}
				});
				else adapterTools = [...adapterTools, packagedRead];
			}
			this.validateAdapterTools(adapterTools);
			return appendActivateSkillTool([...adapterTools, createTaskTool(runTask, this.config.subagents ?? {})]);
		}
		return appendActivateSkillTool(createTools(env, {
			subagents: this.config.subagents ?? {},
			packagedSkills,
			task: runTask
		}));
	}
	/** Validate sandbox adapter tool names before handing them to the agent loop. */
	validateAdapterTools(tools) {
		const names = /* @__PURE__ */ new Set();
		for (const tool of tools) {
			if (tool.name === "task" || tool.name === "activate_skill") throw new ToolNameConflictError({
				name: tool.name,
				conflict: "reserved",
				source: "adapter"
			});
			if (names.has(tool.name)) throw new ToolNameConflictError({
				name: tool.name,
				conflict: "duplicate",
				source: "adapter"
			});
			names.add(tool.name);
		}
	}
	async withCallOverrides(options, fn) {
		const previousTools = this.agentLoop.state.tools;
		const previousModel = this.agentLoop.state.model;
		const previousThinkingLevel = this.agentLoop.state.thinkingLevel;
		const resolvedModel = this.resolveModelForCall(options.model, options.callSite);
		this.agentLoop.state.model = resolvedModel;
		this.agentLoop.state.thinkingLevel = this.resolveThinkingLevelForCall(options.thinkingLevel);
		const builtinTools = this.createBuiltinTools(this.env, options.tools, options.model, options.thinkingLevel, options.activePackagedSkills);
		const customTools = this.createCustomTools([...this.agentTools, ...options.tools], builtinTools);
		this.agentLoop.state.tools = [
			...builtinTools,
			...customTools,
			...options.extraTools ?? []
		];
		try {
			return await fn({ resolvedModel });
		} finally {
			this.agentLoop.state.tools = previousTools;
			this.agentLoop.state.model = previousModel;
			this.agentLoop.state.thinkingLevel = previousThinkingLevel;
		}
	}
	resolveDeclaredSubagent(name) {
		const subagents = this.config.subagents ?? {};
		const subagent = subagents[name];
		if (subagent) return subagent;
		throw new SubagentNotDeclaredError({
			subagent: name,
			available: Object.keys(subagents)
		});
	}
	async runTaskForTool(params, tools, inheritedModel, inheritedThinkingLevel, signal) {
		const result = await this.executeTask(params.prompt, {
			agent: params.agent,
			inheritedModel,
			inheritedThinkingLevel,
			cwd: params.cwd,
			tools: params.agent ? void 0 : tools
		}, signal);
		return {
			content: [{
				type: "text",
				text: result.text || "(task completed with no text)"
			}],
			details: {
				taskId: result.taskId,
				session: result.session,
				messageId: result.messageId,
				agent: result.agent,
				cwd: result.cwd
			}
		};
	}
	async executeTask(text, options, signal) {
		this.assertActive();
		if (!this.createTaskSession) throw new Error("[flue] This session cannot create task sessions.");
		if (this.taskDepth >= MAX_TASK_DEPTH) throw new TaskDepthExceededError({ maxDepth: MAX_TASK_DEPTH });
		assertImagesWithinLimit(options?.images);
		if (signal?.aborted) throw abortErrorFor(signal);
		const taskId = crypto.randomUUID();
		const taskAgent = options?.agent ? this.resolveDeclaredSubagent(options.agent) : void 0;
		let child;
		let abortListener;
		this.emit({
			type: "task_start",
			taskId,
			prompt: text,
			agent: taskAgent?.name,
			cwd: options?.cwd,
			parentSession: this.name
		});
		const taskStartMs = Date.now();
		try {
			child = await this.createTaskSession({
				parentSession: this.name,
				taskId,
				parentEnv: this.env,
				cwd: options?.cwd,
				agent: taskAgent,
				depth: this.taskDepth + 1
			});
			await this.recordTaskSession(child.name, taskId);
			await child.save();
			this.activeTasks.add(child);
			if (signal) {
				abortListener = () => child?.abort();
				signal.addEventListener("abort", abortListener, { once: true });
			}
			const schema = options?.result;
			const childOptions = {
				model: options?.model ?? (taskAgent?.model !== void 0 ? void 0 : options?.inheritedModel),
				thinkingLevel: options?.thinkingLevel ?? (taskAgent?.thinkingLevel !== void 0 ? void 0 : options?.inheritedThinkingLevel),
				tools: options?.tools,
				images: options?.images,
				signal
			};
			if (schema) childOptions.result = schema;
			const output = await child.prompt(text, childOptions);
			const taskResult = {
				output,
				text: typeof output?.text === "string" ? output.text : child.getAssistantText(),
				taskId,
				session: child.name,
				messageId: child.getLatestAssistantMessageId(),
				agent: taskAgent?.name,
				cwd: options?.cwd
			};
			this.emit({
				type: "task",
				taskId,
				agent: taskAgent?.name,
				isError: false,
				result: taskResult.text,
				durationMs: durationSince(taskStartMs),
				parentSession: this.name
			});
			return taskResult;
		} catch (error) {
			this.emit({
				type: "task",
				taskId,
				agent: taskAgent?.name,
				isError: true,
				result: getErrorMessage(error),
				durationMs: durationSince(taskStartMs),
				parentSession: this.name
			});
			throw error;
		} finally {
			if (signal && abortListener) signal.removeEventListener("abort", abortListener);
			if (child) {
				this.activeTasks.delete(child);
				child.close();
			}
		}
	}
	async runOperation(operation, signal, fn) {
		return this.runExclusive(operation, async () => {
			if (signal?.aborted) throw abortErrorFor(signal);
			this.activeOperationId = generateOperationId();
			const operationId = this.activeOperationId;
			const startedAt = Date.now();
			this.emit({
				type: "operation_start",
				operationId,
				operationKind: operation
			});
			const onAbort = () => {
				this.agentLoop.abort();
				this.compactionAbortController?.abort(signal?.reason);
				this.modelRetryAbortController?.abort(signal?.reason);
				for (const task of this.activeTasks) task.abort();
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			try {
				const result = await fn();
				this.emit({
					type: "operation",
					operationId,
					operationKind: operation,
					durationMs: durationSince(startedAt),
					isError: false,
					result,
					usage: usageFromResult(result)
				});
				return result;
			} catch (error) {
				const surfaced = signal?.aborted ? abortErrorFor(signal) : error;
				this.emit({
					type: "operation",
					operationId,
					operationKind: operation,
					durationMs: durationSince(startedAt),
					isError: true,
					error: serializeError(surfaced)
				});
				throw surfaced;
			} finally {
				signal?.removeEventListener("abort", onAbort);
				this.emit({ type: "idle" });
				this.activeOperationId = void 0;
			}
		});
	}
	async runExclusive(operation, fn) {
		this.assertActive();
		if (this.activeOperation) throw new SessionBusyError({
			session: this.name,
			activeOperation: this.activeOperation
		});
		this.activeOperation = operation;
		try {
			return await fn();
		} finally {
			this.activeOperation = void 0;
		}
	}
	emit(event) {
		const decorated = {
			...redactEventImages(event),
			session: event.session ?? this.name
		};
		const operationId = event.operationId ?? this.activeOperationId;
		if (operationId !== void 0) decorated.operationId = operationId;
		const turnId = event.turnId ?? this.activeTurnId;
		if (turnId !== void 0) decorated.turnId = turnId;
		this.eventCallback?.(decorated);
	}
	assertActive() {
		if (this.deleted) throw new SessionDeletedError({ session: this.name });
	}
	/** Append a `session.shell()` call as an LLM-shaped bash tool exchange. */
	async appendShellTriple(toolCallId, args, toolResult, isError) {
		const timestamp = Date.now();
		const userMessage = {
			role: "user",
			content: `Run this shell command:\n\n\`\`\`bash\n${args.command}\n\`\`\``,
			timestamp
		};
		const assistantMessage = {
			role: "assistant",
			content: [{
				type: "toolCall",
				id: toolCallId,
				name: "bash",
				arguments: args
			}],
			api: "flue-shell",
			provider: "flue",
			model: "",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					total: 0
				}
			},
			stopReason: "toolUse",
			timestamp
		};
		const toolResultMessage = {
			role: "toolResult",
			toolCallId,
			toolName: "bash",
			content: toolResult.content,
			details: toolResult.details,
			isError,
			timestamp
		};
		this.history.appendMessages([
			userMessage,
			assistantMessage,
			toolResultMessage
		]);
		this.rebuildHarnessContext();
		await this.save();
	}
	rebuildHarnessContext() {
		const messages = this.history.buildContext();
		this.agentLoop.state.messages = messages;
		this.agentLoopMessageCheckpointCursor = messages.length;
	}
	async checkpointHarnessMessages() {
		const messages = this.agentLoop.state.messages.slice(this.agentLoopMessageCheckpointCursor);
		if (messages.length === 0) return;
		this.history.appendMessages(messages);
		this.agentLoopMessageCheckpointCursor = this.agentLoop.state.messages.length;
		await this.save();
		if (this.activeTurnCanCommitJournal) {
			const leafId = this.history.getLeafId();
			if (!leafId) throw new Error("[flue] Invariant: checkpoint leaf ID is null after saving messages.");
			if (messages.at(-1)?.role === "toolResult") await this.activeJournalCallbacks?.checkpointReady?.({
				operationId: this.activeOperationId ?? generateOperationId(),
				turnId: this.activeTurnId ?? generateTurnId(),
				checkpointLeafId: leafId
			});
			else await this.activeJournalCallbacks?.committed?.({
				operationId: this.activeOperationId ?? generateOperationId(),
				turnId: this.activeTurnId ?? generateTurnId(),
				checkpointLeafId: leafId,
				committedLeafId: leafId
			});
			await this.deleteSupersededStreamChunks();
			this.activeTurnCanCommitJournal = false;
		}
	}
	/**
	* Delete stream chunk segments that a durable turn checkpoint has just
	* superseded: the active turn's own segments plus any segments staged by
	* earlier aborted/error turns of this session (kept alive until now so an
	* intervening crash could still recover the interrupted stream).
	*/
	async deleteSupersededStreamChunks() {
		if (!this.submissionStore) return;
		if (this.activeStreamChunkWriter) await this.submissionStore.deleteStreamChunkSegments(this.activeStreamChunkWriter.streamKey);
		for (const streamKey of this.staleStreamChunkKeys) await this.submissionStore.deleteStreamChunkSegments(streamKey);
		this.staleStreamChunkKeys.clear();
	}
	async save() {
		const result = this.pendingSave.then(async () => {
			const now = (/* @__PURE__ */ new Date()).toISOString();
			const data = this.history.toData(this.affinityKey, this.taskSessions, this.metadata, this.createdAt ?? now, now);
			if (!this.createdAt) this.createdAt = now;
			await this.store.save(this.storageKey, data);
		});
		this.pendingSave = result.then(() => {}, () => {});
		await result;
	}
	async recordTaskSession(session, taskId) {
		if (!this.taskSessions.some((task) => task.session === session)) {
			this.taskSessions.push({
				session,
				taskId
			});
			await this.save();
		}
	}
	/**
	* Drive the agent loop with recovery: each iteration first evaluates the
	* trailing assistant (overflow → compact, transient error → back off) and
	* then starts the next turn, so one loop body serves both live turns and
	* resumption of persisted state.
	*
	* Live callers pass only `start`; their first iteration has nothing to
	* evaluate and recovery applies to the turns the loop itself produces.
	* The persisted-input resume path additionally passes `resume` with the
	* trailing assistant the classifier found after the input (if any), so
	* the persisted state gets the same recovery evaluation before the first
	* `continue()`. When recovery is already exhausted at resume entry, the
	* loop throws `OperationFailedError` for `resume.errorLabel`: no live
	* turn has run, so `agentLoop.state.errorMessage` is unset and the
	* caller's `throwIfError` could not surface the failure.
	*/
	async runModelTurnWithRecovery(options) {
		let start = options.start;
		let assistant = options.resume?.assistant;
		let turnCompleted = false;
		let overflowRecoveryAttempted = false;
		const throwIfHalted = () => {
			if (options.signal.aborted) throw abortErrorFor(options.signal);
			if (this.activeTimeoutAt !== void 0 && Date.now() >= this.activeTimeoutAt) throw new SubmissionTimeoutError();
		};
		while (true) {
			const overflow = assistant !== void 0 && isContextOverflow(assistant, this.agentLoop.state.model.contextWindow ?? 0);
			const retryable = !overflow && assistant !== void 0 && isRetryableModelError(assistant);
			if (turnCompleted && !overflow && !retryable) {
				if (assistant !== void 0) {
					await this.checkCompaction(assistant);
					if (assistant.stopReason === "error" || assistant.stopReason === "aborted") this.rebuildHarnessContext();
				}
				return;
			}
			if (overflow && overflowRecoveryAttempted) {
				this.rebuildHarnessContext();
				return;
			}
			throwIfHalted();
			if (overflow && assistant !== void 0) {
				overflowRecoveryAttempted = true;
				this.internalLog("info", "[flue:compaction] Overflow detected, compacting and retrying...");
				this.rebuildHarnessContext();
				if (!await this.runCompaction("overflow")) {
					if (!turnCompleted && options.resume) throw new OperationFailedError({
						operation: options.resume.errorLabel,
						reason: assistant.errorMessage ?? assistant.stopReason
					});
					return;
				}
				this.internalLog("info", "[flue:compaction] Retrying after overflow recovery...");
				start = () => this.agentLoop.continue();
			} else if (retryable && assistant !== void 0) {
				const transientRetries = countConsecutiveRetryableModelErrors(this.history.getActivePath());
				if (!await this.waitForTransientModelRetry(assistant, transientRetries)) {
					if (!turnCompleted && options.resume) throw new OperationFailedError({
						operation: options.resume.errorLabel,
						reason: assistant.errorMessage ?? assistant.stopReason
					});
					return;
				}
				start = () => this.agentLoop.continue();
			}
			if (overflow || retryable) throwIfHalted();
			try {
				await start();
				await this.agentLoop.waitForIdle();
				await this.checkpointHarnessMessages();
			} catch (error) {
				try {
					await this.activeStreamChunkWriter?.flush();
				} catch {}
				this.activeStreamChunkWriter?.cancel();
				this.activeStreamChunkWriter = void 0;
				this.rebuildHarnessContext();
				throw error;
			}
			turnCompleted = true;
			const messages = this.agentLoop.state.messages;
			const latest = messages[messages.length - 1];
			assistant = latest?.role === "assistant" ? latest : void 0;
		}
	}
	async waitForTransientModelRetry(assistant, attempt) {
		if (attempt > MAX_TRANSIENT_MODEL_RETRIES) {
			this.internalLog("warn", "[flue:model-retry] Transient model error retries exhausted", {
				attempts: attempt - 1,
				error: assistant.errorMessage
			});
			this.rebuildHarnessContext();
			return false;
		}
		const delayMs = modelRetryDelayMs(attempt);
		this.rebuildHarnessContext();
		this.modelRetryAbortController = new AbortController();
		this.internalLog("warn", "[flue:model-retry] Retrying transient model error", {
			attempt,
			maxRetries: MAX_TRANSIENT_MODEL_RETRIES,
			delayMs,
			error: assistant.errorMessage
		});
		try {
			await sleepUntilRetry(delayMs, this.modelRetryAbortController.signal);
		} finally {
			this.modelRetryAbortController = void 0;
		}
		return true;
	}
	async checkCompaction(assistantMessage) {
		if (assistantMessage.stopReason === "aborted" || assistantMessage.stopReason === "error") return;
		const model = this.agentLoop.state.model;
		const settings = this.resolveCompactionSettings(model);
		if (!settings.enabled) return;
		const contextWindow = model.contextWindow ?? 0;
		const contextTokens = calculateContextTokens(assistantMessage.usage);
		if (shouldCompact(contextTokens, contextWindow, settings)) {
			this.internalLog("info", `[flue:compaction] Threshold reached — ${contextTokens} tokens used, window ${contextWindow}, reserve ${settings.reserveTokens}, triggering compaction`);
			await this.runCompaction("threshold");
		}
	}
	/**
	* Runs a compaction pass. The summarization cost (1–2 internal LLM
	* calls) is persisted on the resulting `CompactionEntry.usage`, which
	* `aggregateUsageSince` later folds into the surrounding call's
	* `response.usage` — so users see the true cost of the call that
	* triggered compaction.
	*/
	async runCompaction(reason) {
		this.compactionAbortController = new AbortController();
		const messagesBefore = this.agentLoop.state.messages.length;
		const compactionStartMs = Date.now();
		let terminalPending = false;
		try {
			const sessionModel = this.agentLoop.state.model;
			const settings = this.resolveCompactionSettings(sessionModel);
			const compactionConfig = this.config.compaction === false ? void 0 : this.config.compaction;
			const summarizationModel = compactionConfig?.model ? this.config.resolveModel(compactionConfig.model) ?? sessionModel : sessionModel;
			const contextEntries = this.history.buildContextEntries();
			const messages = contextEntries.map((entry) => entry.message);
			const latestCompaction = this.history.getLatestCompaction();
			const preparation = prepareCompaction(messages, settings, latestCompaction ? {
				summary: latestCompaction.summary,
				firstKeptIndex: 1,
				details: latestCompaction.details
			} : void 0);
			if (!preparation) {
				this.internalLog("info", "[flue:compaction] Nothing to compact (no valid cut point found)");
				return false;
			}
			const firstKeptEntry = contextEntries[preparation.firstKeptIndex]?.entry;
			if (!firstKeptEntry || firstKeptEntry.type !== "message") {
				this.internalLog("info", "[flue:compaction] Nothing to compact (first kept message has no entry)");
				return false;
			}
			this.internalLog("info", `[flue:compaction] Summarizing ${preparation.messagesToSummarize.length} messages` + (preparation.isSplitTurn ? ` (split turn: ${preparation.turnPrefixMessages.length} prefix messages)` : "") + `, keeping messages from index ${preparation.firstKeptIndex}`);
			const estimatedTokens = preparation.tokensBefore;
			this.emit({
				type: "compaction_start",
				reason,
				estimatedTokens
			});
			terminalPending = true;
			const result = await compact(preparation, summarizationModel, this.getProviderApiKey(summarizationModel.provider), this.compactionAbortController.signal, {
				start: (purpose, model, context, options) => {
					const handle = {
						turnId: generateTurnId(),
						startedAt: Date.now()
					};
					this.emitTurnRequest(handle.turnId, purpose, model, context, options.reasoning);
					return handle;
				},
				end: (purpose, handle, model, response, error) => {
					const output = response ? toTurnMessage(response) : void 0;
					this.emit({
						type: "turn",
						turnId: handle.turnId,
						purpose,
						durationMs: durationSince(handle.startedAt),
						model: model.id,
						provider: model.provider,
						api: model.api,
						output,
						usage: fromProviderUsage(response?.usage),
						stopReason: response?.stopReason,
						isError: error !== void 0 || response?.stopReason === "error" || response?.stopReason === "aborted",
						error: error === void 0 ? response?.errorMessage : serializeError(error)
					});
				}
			});
			if (this.compactionAbortController.signal.aborted) {
				const abortError = abortErrorFor(this.compactionAbortController.signal);
				this.emit({
					type: "compaction",
					messagesBefore,
					messagesAfter: this.agentLoop.state.messages.length,
					durationMs: durationSince(compactionStartMs),
					isError: true,
					error: serializeError(abortError)
				});
				terminalPending = false;
				if (reason === "manual") throw abortError;
				return false;
			}
			this.history.appendCompaction({
				summary: result.summary,
				firstKeptEntryId: firstKeptEntry.id,
				tokensBefore: result.tokensBefore,
				details: result.details,
				usage: result.usage
			});
			this.rebuildHarnessContext();
			const messagesAfter = this.agentLoop.state.messages.length;
			this.internalLog("info", `[flue:compaction] Complete — messages: ${messagesBefore} → ${messagesAfter}, tokens before: ${result.tokensBefore}`);
			this.emit({
				type: "compaction",
				messagesBefore,
				messagesAfter,
				durationMs: durationSince(compactionStartMs),
				isError: false,
				usage: result.usage
			});
			terminalPending = false;
			await this.save();
			return true;
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			this.internalLog("error", `[flue:compaction] Failed: ${errorMessage}`, { error });
			if (terminalPending) this.emit({
				type: "compaction",
				messagesBefore,
				messagesAfter: this.agentLoop.state.messages.length,
				durationMs: durationSince(compactionStartMs),
				isError: true,
				error: serializeError(error)
			});
			if (reason === "manual") throw error;
			return false;
		} finally {
			this.compactionAbortController = void 0;
		}
	}
	internalLog(level, message, attributes) {
		if (level === "error") console.error(message);
		this.emit({
			type: "log",
			level,
			message,
			attributes: normalizeLogAttributes(attributes)
		});
	}
	throwIfError(context) {
		const errorMsg = this.agentLoop.state.errorMessage;
		if (errorMsg) throw new OperationFailedError({
			operation: context,
			reason: errorMsg
		});
	}
	/**
	* Sum the usage of every entry the call appended to the active path
	* after `beforeLeafId`: assistant messages contribute their per-turn
	* `usage` (provider-reported, normalized through `fromProviderUsage`),
	* and compaction entries contribute the aggregated cost of the
	* summarization call(s) they dispatched. Returns zeros when nothing
	* was appended (defensive — `throwIfError` normally fires first).
	*
	* Walks the durable, parent-linked active path rather than the volatile
	* flat `agentLoop.state.messages` array, so the result is robust to
	* mid-call mutations (e.g. overflow recovery removing a failed
	* assistant turn before retry).
	*/
	aggregateUsageSince(beforeLeafId) {
		let totals = emptyUsage();
		for (const entry of this.history.getActivePathSince(beforeLeafId)) if (entry.type === "message" && entry.message.role === "assistant") {
			const usage = fromProviderUsage(entry.message.usage);
			if (usage) totals = addUsage(totals, usage);
		} else if (entry.type === "compaction" && entry.usage) totals = addUsage(totals, entry.usage);
		return totals;
	}
	getAssistantText() {
		const messages = this.agentLoop.state.messages;
		for (let i = messages.length - 1; i >= 0; i--) {
			const msg = messages[i];
			if (msg?.role !== "assistant") continue;
			const content = msg.content;
			if (!Array.isArray(content)) continue;
			const textParts = [];
			for (const block of content) if (block.type === "text") textParts.push(block.text);
			return textParts.join("\n");
		}
		return "";
	}
	getLatestAssistantMessageId() {
		const path = this.history.getActivePath();
		for (let i = path.length - 1; i >= 0; i--) {
			const entry = path[i];
			if (entry?.type === "message" && entry.message.role === "assistant") return entry.id;
		}
	}
	inspectPersistedInput(inputEntry) {
		const state = classifySubmissionState(inputEntry ? this.history.getActivePathSince(inputEntry.id) : void 0, { contextWindow: this.agentLoop.state.model?.contextWindow ?? 0 });
		switch (state.kind) {
			case "absent": return "absent";
			case "completed": return "completed";
			case "resume": return state.mode === "overflow" || state.mode === "input_only" ? "uncertain" : "continuable";
			default: return "uncertain";
		}
	}
	async runPersistedDispatchInput(input, signal, options) {
		return this.runPersistedContextInput({
			findInput: () => this.history.findDispatchInput(input.dispatchId),
			persistInput: () => this.history.appendMessage(createDispatchInputSignal(input), { dispatch: dispatchMetadata(input) }),
			errorLabel: `dispatch(${input.dispatchId})`,
			callSite: "this dispatched input",
			onInputApplied: options?.onInputApplied,
			submissionAttempt: options?.submissionAttempt,
			journal: options?.journal,
			startedAt: options?.startedAt,
			timeoutAt: options?.timeoutAt,
			signal
		});
	}
	async runPersistedDirectSubmissionInput(input, signal, options) {
		return this.runPersistedContextInput({
			findInput: () => this.history.findDirectSubmissionInput(input.submissionId),
			persistInput: () => this.history.appendMessage(createUserContextMessage(input.payload.message, (/* @__PURE__ */ new Date()).toISOString(), input.payload.images), { directSubmissionId: input.submissionId }),
			errorLabel: `direct(${input.submissionId})`,
			callSite: "this direct input",
			onInputApplied: options?.onInputApplied,
			submissionAttempt: options?.submissionAttempt,
			journal: options?.journal,
			startedAt: options?.startedAt,
			timeoutAt: options?.timeoutAt,
			signal
		});
	}
	resolveSubmissionDurability(startedAt, timeoutAt) {
		return {
			maxRetry: this.config.durability?.maxAttempts ?? 10,
			timeoutAt: timeoutAt ?? (startedAt ?? Date.now()) + (this.config.durability?.timeoutMs ?? 36e5)
		};
	}
	async runPersistedContextInput(options) {
		return this.withCallOverrides({
			tools: [],
			model: void 0,
			thinkingLevel: void 0,
			callSite: options.callSite
		}, async ({ resolvedModel }) => {
			this.activeJournalCallbacks = options.journal;
			this.activeSubmissionId = options.submissionAttempt?.submissionId;
			this.activeSubmissionAttemptId = options.submissionAttempt?.attemptId;
			const durability = this.resolveSubmissionDurability(options.startedAt, options.timeoutAt);
			this.activeTimeoutAt = durability.timeoutAt;
			try {
				let inputEntry = options.findInput();
				if (!inputEntry) {
					options.persistInput();
					this.rebuildHarnessContext();
					await this.save();
					inputEntry = options.findInput();
				}
				if (!inputEntry) throw new OperationFailedError({
					operation: options.errorLabel,
					reason: "the input could not be persisted"
				});
				await options.onInputApplied?.(durability);
				const state = classifySubmissionState(this.history.getActivePathSince(inputEntry.id), { contextWindow: this.agentLoop.state.model.contextWindow ?? 0 });
				switch (state.kind) {
					case "absent": throw new OperationFailedError({
						operation: options.errorLabel,
						reason: "the input could not be persisted"
					});
					case "advanced_past_input": throw new OperationFailedError({
						operation: options.errorLabel,
						reason: "the session advanced past this input before it completed"
					});
					case "terminal_error": throw new OperationFailedError({
						operation: options.errorLabel,
						reason: state.reason
					});
					case "completed":
					case "resume":
						if (state.kind === "completed" && !state.overflow) break;
						if (state.kind === "resume" && state.mode === "tool_results_partial") await this.repairTrailingPartialToolBatch(inputEntry);
						await this.runModelTurnWithRecovery({
							start: () => this.agentLoop.continue(),
							signal: options.signal,
							resume: {
								assistant: state.assistant,
								errorLabel: options.errorLabel
							}
						});
						this.throwIfError(options.errorLabel);
						break;
					case "tool_use_unresolved": break;
				}
				return {
					text: this.getAssistantText(),
					usage: this.aggregateUsageSince(inputEntry.id),
					model: {
						provider: resolvedModel.provider,
						id: resolvedModel.id
					}
				};
			} finally {
				this.activeJournalCallbacks = void 0;
				this.activeSubmissionId = void 0;
				this.activeSubmissionAttemptId = void 0;
				this.activeTimeoutAt = void 0;
				this.activeStreamChunkWriter?.cancel();
				this.activeStreamChunkWriter = void 0;
			}
		});
	}
	/**
	* Shared body of `prompt()` and `skill()`: scope the runtime, optionally
	* inject the result-tool pair, drive the agent loop, and aggregate usage.
	*
	* Returns `PromptResultResponse<T>` when a result schema is set, else `PromptResponse`.
	*/
	async runPromptCall(args) {
		assertImagesWithinLimit(args.images);
		const resultBundle = args.schema ? createResultTools(args.schema) : void 0;
		return this.withCallOverrides({
			tools: args.tools ?? [],
			model: args.model,
			thinkingLevel: args.thinkingLevel,
			callSite: args.callSite,
			extraTools: resultBundle?.tools,
			activePackagedSkills: args.activePackagedSkills
		}, async ({ resolvedModel }) => {
			const beforeLeafId = this.history.getLeafId();
			const model = {
				provider: resolvedModel.provider,
				id: resolvedModel.id
			};
			if (resultBundle) return {
				data: await this.runWithResultTools(args.promptText, resultBundle, args.errorLabel, args.signal, args.images),
				usage: this.aggregateUsageSince(beforeLeafId),
				model
			};
			await this.runModelTurnWithRecovery({
				start: () => this.agentLoop.prompt(args.promptText, args.images),
				signal: args.signal
			});
			this.throwIfError(args.errorLabel);
			return {
				text: this.getAssistantText(),
				usage: this.aggregateUsageSince(beforeLeafId),
				model
			};
		});
	}
	/**
	* Drive the agent loop through one or more turns until the LLM either calls
	* the `finish` tool (success) or the `give_up` tool (typed error).
	*
	* If a turn ends with neither tool called, we send a brief reminder and
	* loop. There is no retry cap from the framework's perspective: the model has a
	* clear escape hatch via `give_up`, the user has cancellation via `signal`,
	* and pi-agent-core has its own iteration limits as the final ceiling.
	* `MAX_FOLLOWUPS` is a defense-in-depth ceiling against pathological loops.
	*
	*/
	async runWithResultTools(initialPrompt, bundle, errorLabel, signal, initialImages) {
		let nextPrompt = initialPrompt;
		const MAX_FOLLOWUPS = 32;
		for (let attempt = 0; attempt <= MAX_FOLLOWUPS; attempt++) {
			if (signal.aborted) throw abortErrorFor(signal);
			await this.runModelTurnWithRecovery({
				start: () => this.agentLoop.prompt(nextPrompt, attempt === 0 ? initialImages : void 0),
				signal
			});
			this.throwIfError(errorLabel);
			const outcome = bundle.getOutcome();
			if (outcome.type === "finished") return outcome.value;
			if (outcome.type === "gave_up") throw new ResultUnavailableError(outcome.reason, this.getAssistantText());
			nextPrompt = buildResultFollowUpPrompt();
		}
		throw new ResultUnavailableError(`Agent did not call \`finish\` or \`give_up\` after 33 attempts.`, this.getAssistantText());
	}
};
const publicSessionsBySession = /* @__PURE__ */ new WeakMap();
const internalSessionsByFacade = /* @__PURE__ */ new WeakMap();
/**
* Wrap an internal Session in a facade exposing exactly the {@link FlueSession}
* contract. Session instances carry internal runtime surface (the durable
* submission executor, `abort()`/`close()`, load-bearing `metadata`) that must
* not leak to user code at runtime. Repeated calls for the same Session return
* the same facade.
*/
function createPublicSession(session) {
	const existing = publicSessionsBySession.get(session);
	if (existing) return existing;
	const facade = {
		name: session.name,
		fs: session.fs,
		prompt: session.prompt.bind(session),
		shell: session.shell.bind(session),
		skill: session.skill.bind(session),
		task: session.task.bind(session),
		compact: session.compact.bind(session),
		delete: session.delete.bind(session)
	};
	publicSessionsBySession.set(session, facade);
	internalSessionsByFacade.set(facade, session);
	return facade;
}
/**
* Recover the internal Session behind a facade produced by
* {@link createPublicSession}, or `undefined` when the object is not a
* registered facade (e.g. a test fake injected through a harness seam).
* Runtime-internal use only (durable submission processing).
*/
function getInternalSession(session) {
	return internalSessionsByFacade.get(session);
}
async function deleteSessionTree(store, storageKey, seen = /* @__PURE__ */ new Set()) {
	if (seen.has(storageKey)) return;
	seen.add(storageKey);
	const data = await store.load(storageKey);
	for (const task of data?.taskSessions ?? []) {
		const childStorageKey = childTaskSessionStorageKey(storageKey, task);
		if (childStorageKey) await deleteSessionTree(store, childStorageKey, seen);
	}
	await store.delete(storageKey);
}
function serializeError(error) {
	if (error instanceof Error) return {
		name: error.name,
		message: error.message
	};
	return error;
}
function normalizeLogAttributes(attributes) {
	if (!attributes) return void 0;
	if (!(attributes.error instanceof Error)) return attributes;
	return {
		...attributes,
		error: serializeError(attributes.error)
	};
}
function durationSince(start) {
	return start === void 0 ? 0 : Date.now() - start;
}
function usageFromResult(result) {
	if (typeof result !== "object" || result === null) return void 0;
	const usage = result.usage;
	return isPromptUsage(usage) ? usage : void 0;
}
function isPromptUsage(value) {
	return typeof value === "object" && value !== null && typeof value.input === "number" && typeof value.output === "number" && typeof value.totalTokens === "number";
}
//#endregion
//#region src/runtime/agent-submissions.ts
function createDispatchAgentSubmissionInput(input) {
	return {
		...input,
		kind: "dispatch",
		submissionId: input.dispatchId
	};
}
function createDirectAgentSubmissionInput(options) {
	return {
		kind: "direct",
		submissionId: crypto.randomUUID(),
		agent: options.agent,
		id: options.id,
		payload: options.payload,
		acceptedAt: (/* @__PURE__ */ new Date()).toISOString()
	};
}
function createAgentSubmissionSessionHandler(agent, input, execute) {
	return async (ctx) => {
		return execute(await openAgentSubmissionSession(ctx, agent, input));
	};
}
/** Context payload for all submission contexts: the user's direct payload or the public dispatch input. */
function agentSubmissionPayload(input) {
	return input.kind === "dispatch" ? agentSubmissionDispatchInput(input) : input.payload;
}
function agentSubmissionDispatchId(input) {
	return input.kind === "dispatch" ? input.dispatchId : void 0;
}
function agentSubmissionDispatchInput(input) {
	const { kind: _kind, submissionId: _submissionId, ...dispatch } = input;
	return dispatch;
}
function createAgentSubmissionObserverRegistry() {
	const observers = /* @__PURE__ */ new Map();
	return {
		attach(submissionId, observer) {
			if (observers.has(submissionId)) throw new Error("[flue] Internal agent submission observer is already attached.");
			let resolve;
			let reject;
			const completion = new Promise((resolve_, reject_) => {
				resolve = resolve_;
				reject = reject_;
			});
			completion.catch(() => {});
			const attached = {
				...observer,
				resolve,
				reject
			};
			observers.set(submissionId, attached);
			return {
				completion,
				detach() {
					if (observers.get(submissionId) === attached) observers.delete(submissionId);
				}
			};
		},
		async publish(submissionId, event) {
			try {
				await observers.get(submissionId)?.onEvent?.(event);
			} catch (error) {
				console.warn("[flue:submission-observer] onEvent callback failed:", error);
			}
		},
		complete(submissionId, result) {
			observers.get(submissionId)?.resolve(result);
			observers.delete(submissionId);
		},
		fail(submissionId, error) {
			observers.get(submissionId)?.reject(error);
			observers.delete(submissionId);
		}
	};
}
/**
* Build the journal callback object for a submission attempt. Both the
* Cloudflare coordinator and the Node dispatch processor use the same
* journal phase lifecycle; this factory eliminates the duplication.
*/
function createSubmissionJournalCallbacks(submissions, submission, attempt) {
	let journalTurnId;
	return {
		beforeProvider: async (state) => {
			if (state.turnId !== journalTurnId) {
				journalTurnId = state.turnId;
				await submissions.beginTurnJournal({
					submissionId: submission.submissionId,
					sessionKey: submission.sessionKey,
					kind: submission.kind,
					attemptId: attempt.attemptId,
					operationId: state.operationId,
					turnId: state.turnId,
					phase: "before_provider",
					checkpointLeafId: state.checkpointLeafId
				});
			}
		},
		providerStarted: async (state) => {
			await submissions.updateTurnJournalPhase(attempt, "provider_started", {
				checkpointLeafId: state.checkpointLeafId,
				streamKey: state.streamKey
			});
		},
		toolRequestRecorded: async (state) => {
			await submissions.updateTurnJournalPhase(attempt, "tool_request_recorded", {
				checkpointLeafId: state.checkpointLeafId,
				toolRequest: state.toolRequest
			});
		},
		checkpointReady: async (state) => {
			await submissions.updateTurnJournalPhase(attempt, "before_provider", { checkpointLeafId: state.checkpointLeafId });
		},
		committed: async (state) => {
			await submissions.commitTurnJournal(attempt, state.committedLeafId);
		}
	};
}
/**
* Shared reconciliation decision tree for an interrupted running submission.
* Used by both the Cloudflare and Node agent coordinators.
*
* The `createContext` callback builds a `FlueContextInternal` for handler
* execution. The shared function selects the appropriate payload internally
* (read-only for inspection/repair, processing for terminal handlers).
*/
async function reconcileInterruptedSubmission(submissions, submission, agent, createContext, lease) {
	const { input } = submission;
	const attempt = submissionAttemptRef(submission);
	if (!attempt) return { disposition: "stale" };
	const payload = agentSubmissionPayload(input);
	const dispatchId = agentSubmissionDispatchId(input);
	const ctx = createContext(payload, dispatchId);
	if (submission.kind === "direct") ctx.setSubmissionId?.(submission.submissionId);
	const inspected = await createAgentSubmissionSessionHandler(agent, input, (s) => {
		const state = s.inspectSubmissionInput(input);
		return {
			state,
			result: state === "completed" ? s.reconstructSubmissionResult(input) : void 0
		};
	})(ctx);
	const state = inspected.state;
	const journal = await submissions.getTurnJournal(submission.submissionId);
	if (state === "completed") {
		if (await submissions.completeSubmission(attempt)) {
			emitSubmissionSettled(ctx, submission.submissionId, "completed");
			if (journal?.streamKey) await submissions.deleteStreamChunkSegments(journal.streamKey);
		}
		return {
			disposition: "completed",
			result: inspected.result
		};
	}
	if (submission.attemptCount >= submission.maxRetry) return failInterruptedSubmission(submissions, submission, attempt, agent, "exhausted_retry_budget", submission.inputAppliedAt === void 0 ? new SubmissionInterruptedError({
		phase: "retry_exhausted_before_input",
		attemptCount: submission.attemptCount,
		maxAttempts: submission.maxRetry
	}) : new SubmissionRetryExhaustedError({
		attemptCount: submission.attemptCount,
		maxAttempts: submission.maxRetry
	}), createContext, journal?.streamKey);
	if (submission.timeoutAt > 0 && Date.now() >= submission.timeoutAt) return failInterruptedSubmission(submissions, submission, attempt, agent, "exceeded_timeout", new SubmissionTimeoutError(), createContext, journal?.streamKey);
	if (journal?.phase === "provider_started" && journal.committed === false && journal.streamKey && journal.streamConsumedAt === void 0) {
		const streamKey = journal.streamKey;
		const turnCheckpointLeafId = journal.checkpointLeafId;
		const recoveryCtx = createContext(payload, dispatchId);
		if (submission.kind === "direct") recoveryCtx.setSubmissionId?.(submission.submissionId);
		if (await createAgentSubmissionSessionHandler(agent, input, (s) => s.recoverInterruptedStream(streamKey, turnCheckpointLeafId))(recoveryCtx)) {
			await submissions.markStreamConsumed(attempt, journal.streamKey);
			await submissions.deleteStreamChunkSegments(journal.streamKey);
			const replacement = await submissions.replaceTurnJournalAttempt(attempt, crypto.randomUUID(), lease);
			if (replacement) return {
				disposition: "replacement",
				submission: replacement
			};
		}
	}
	const providerUnreached = journal === null || journal.phase === "before_provider";
	if (submission.inputAppliedAt !== void 0 && (journal === null || (journal.phase === "before_provider" || journal.phase === "provider_started") && !journal.committed) && (state === "continuable" || state === "uncertain" && providerUnreached)) {
		const replacement = await submissions.replaceTurnJournalAttempt(attempt, crypto.randomUUID(), lease);
		if (replacement) return {
			disposition: "replacement",
			submission: replacement
		};
	}
	if (journal?.phase === "tool_request_recorded" && journal.committed === false && journal.toolRequest) {
		const repairCtx = createContext(payload, dispatchId);
		if (submission.kind === "direct") repairCtx.setSubmissionId?.(submission.submissionId);
		const repairedLeafId = await createAgentSubmissionSessionHandler(agent, input, (s) => s.repairInterruptedToolCalls(input, journal.toolRequest))(repairCtx);
		if (repairedLeafId) {
			await submissions.updateTurnJournalPhase(attempt, "before_provider", { checkpointLeafId: repairedLeafId });
			const replacement = await submissions.replaceTurnJournalAttempt(attempt, crypto.randomUUID(), lease);
			if (replacement) return {
				disposition: "replacement",
				submission: replacement
			};
		}
		if (state === "continuable") {
			const replacement = await submissions.replaceTurnJournalAttempt(attempt, crypto.randomUUID(), lease);
			if (replacement) return {
				disposition: "replacement",
				submission: replacement
			};
		}
	}
	if (submission.inputAppliedAt === void 0) {
		if (state === "absent") {
			await submissions.requeueSubmissionBeforeInputApplied(attempt);
			return { disposition: "requeued" };
		}
		return failInterruptedSubmission(submissions, submission, attempt, agent, "interrupted_before_input_marker", new SubmissionInterruptedError({ phase: "before_input_marker" }), createContext, journal?.streamKey);
	}
	const interruptedTools = journal?.toolRequest ? journal.toolRequest.toolCalls.map((tc) => ({
		name: tc.name,
		id: tc.id
	})) : void 0;
	return failInterruptedSubmission(submissions, submission, attempt, agent, "interrupted_after_input_application", new SubmissionInterruptedError({
		phase: "after_input_application",
		interruptedTools
	}), createContext, journal?.streamKey, interruptedTools);
}
/**
* Create the event callback that forwards submission events to attached
* observers. Filters `run_start`/`run_end`, strips `runId`, and sets
* `instanceId`. Used by both Node and Cloudflare coordinators for direct
* submissions.
*/
function createSubmissionEventCallback(submissionId, instanceId, publish) {
	return (event) => {
		if (event.type === "run_start" || event.type === "run_end") return;
		const attachedEvent = {
			...event,
			instanceId,
			submissionId
		};
		delete attachedEvent.runId;
		return publish(submissionId, attachedEvent);
	};
}
/** Synthetic request for the submission's kind: an agent route for direct prompts, the dispatch path for dispatches. */
function submissionSyntheticRequest(input) {
	if (input.kind === "direct") return new Request(`https://flue.invalid/agents/${encodeURIComponent(input.agent)}/${encodeURIComponent(input.id)}`, { method: "POST" });
	return new Request("https://flue.invalid/_dispatch", { method: "POST" });
}
/**
* Shared submission processing logic used by both Node and Cloudflare
* coordinators. Validates the submission, creates a context, wires event
* forwarding for direct submissions, runs the agent handler, and settles
* the submission on success or failure.
*/
async function processSubmission(opts) {
	const { submissions, submission, observers } = opts;
	const { input } = submission;
	if (!submission.attemptId) return;
	if (input.kind === "dispatch") assertAgentDispatchAdmissionInput(input);
	const attempt = {
		submissionId: submission.submissionId,
		attemptId: submission.attemptId
	};
	const persisted = await submissions.getSubmission(submission.submissionId);
	if (persisted?.status !== "running" || persisted.attemptId !== attempt.attemptId) return;
	const agent = opts.resolveAgent(input.agent);
	const ctx = opts.createContext(agentSubmissionPayload(input), agentSubmissionDispatchId(input));
	if (submission.kind === "direct") {
		ctx.setSubmissionId?.(submission.submissionId);
		ctx.setEventCallback(createSubmissionEventCallback(submission.submissionId, input.id, (sid, event) => observers.publish(sid, event)));
	}
	const execute = () => createAgentSubmissionSessionHandler(agent, input, (session) => {
		const handle = session.processSubmissionInput(input, {
			onInputApplied: async (durability) => {
				if (!await submissions.markSubmissionInputApplied(attempt, durability)) throw new Error("[flue] Agent submission attempt lost ownership before input application.");
			},
			startedAt: submission.startedAt,
			timeoutAt: submission.inputAppliedAt !== void 0 && submission.timeoutAt > 0 ? submission.timeoutAt : void 0,
			submissionAttempt: attempt,
			journal: createSubmissionJournalCallbacks(submissions, submission, attempt)
		});
		if (opts.signal && !opts.signal.aborted) {
			const signal = opts.signal;
			const onAbort = () => handle.abort(signal.reason);
			signal.addEventListener("abort", onAbort, { once: true });
			handle.then(() => signal.removeEventListener("abort", onAbort), () => signal.removeEventListener("abort", onAbort));
		} else if (opts.signal?.aborted) handle.abort(opts.signal.reason);
		return handle;
	})(ctx);
	try {
		const result = opts.wrapExecution ? await opts.wrapExecution(execute) : await execute();
		await submissions.completeSubmission(attempt);
		if (submission.kind === "direct") observers.complete(submission.submissionId, result);
	} catch (error) {
		if (opts.isShutdownAbort?.(error)) {
			if (submission.kind === "direct") observers.fail(submission.submissionId, error);
			throw error;
		}
		await submissions.failSubmission(attempt, error);
		if (submission.kind === "direct") observers.fail(submission.submissionId, error);
		throw error;
	} finally {
		if (submission.kind === "direct") ctx.setEventCallback(void 0);
		opts.onSettled?.();
	}
}
async function failInterruptedSubmission(submissions, submission, attempt, agent, reason, error, createContext, journalStreamKey, interruptedTools) {
	const { input } = submission;
	const ctx = createContext(agentSubmissionPayload(input), agentSubmissionDispatchId(input));
	if (submission.kind === "direct") ctx.setSubmissionId?.(submission.submissionId);
	try {
		await createAgentSubmissionSessionHandler(agent, input, (s) => s.recordSubmissionTerminal({
			submissionId: submission.submissionId,
			kind: submission.kind,
			reason,
			message: error.message,
			interruptedTools
		}))(ctx);
	} catch (terminalError) {
		console.error("[flue:submission-reconciliation] Failed to record terminal message for submission", submission.submissionId, terminalError);
	}
	if (!await submissions.failSubmission(attempt, error)) return { disposition: "stale" };
	emitSubmissionSettled(ctx, submission.submissionId, "failed", error);
	if (journalStreamKey) await submissions.deleteStreamChunkSegments(journalStreamKey);
	return {
		disposition: "failed",
		error
	};
}
/**
* Durable settlement marker for reconciliation-driven outcomes. Normal
* processing leaves its own event trail; reconciliation settles work whose
* original process is gone, so detached stream readers would otherwise never
* learn the outcome. Best-effort: durable persistence rides the stream
* subscription the coordinator wired onto the context, and a delivery
* failure must never affect settlement itself.
*/
function emitSubmissionSettled(ctx, submissionId, outcome, error) {
	try {
		ctx.emitEvent({
			type: "submission_settled",
			submissionId,
			outcome,
			...error ? { error: error.message } : {}
		});
	} catch (emitError) {
		console.warn("[flue:submission-reconciliation] Failed to emit settlement event for submission", submissionId, emitError);
	}
}
function submissionAttemptRef(submission) {
	if (!submission.attemptId) return null;
	return {
		submissionId: submission.submissionId,
		attemptId: submission.attemptId
	};
}
async function openAgentSubmissionSession(ctx, agent, _input) {
	const session = await (await ctx.initializeCreatedAgent(agent, void 0)).session(SUBMISSION_SESSION_NAME);
	return getInternalSession(session) ?? session;
}
//#endregion
//#region src/persisted-image-placement.ts
function sessionEntryChunkOwner(sessionId, entryId) {
	return {
		kind: "session_entry",
		id: sessionId,
		part: entryId
	};
}
function submissionChunkOwner(submissionId) {
	return {
		kind: "submission",
		id: submissionId,
		part: ""
	};
}
function prepareSessionEntry(entry) {
	return extractSessionEntryImages(entry);
}
function prepareDirectSubmission(input) {
	return extractDirectSubmissionImages(input);
}
function hydratePersistedSessionEntry(entry, rows) {
	return hydrateSessionEntryImages(entry, reassemblePersistedChunks(rows));
}
function hydratePersistedDirectSubmission(input, rows) {
	return hydrateDirectSubmissionImages(input, reassemblePersistedChunks(rows));
}
function matchesPersistedDirectSubmission(input, persistedInput, rows) {
	try {
		return JSON.stringify(hydratePersistedDirectSubmission(persistedInput, rows)) === JSON.stringify(input);
	} catch {
		return false;
	}
}
function reassemblePersistedChunks(rows) {
	const grouped = /* @__PURE__ */ new Map();
	for (const row of rows) {
		const imageRows = grouped.get(row.imageId) ?? [];
		imageRows.push(row);
		grouped.set(row.imageId, imageRows);
	}
	const data = /* @__PURE__ */ new Map();
	for (const [imageId, imageRows] of grouped) {
		const ordered = imageRows.toSorted((left, right) => left.index - right.index);
		const expectedCount = ordered[0]?.count;
		if (expectedCount === void 0 || expectedCount < 1 || ordered.length !== expectedCount || ordered.some((row, index) => row.count !== expectedCount || row.index !== index)) throw new Error("[flue] Persisted image chunks are missing or malformed.");
		data.set(imageId, ordered.map((row) => row.data).join(""));
	}
	return data;
}
function samePersistedChunks(left, right) {
	if (left.length !== right.length) return false;
	const rightByKey = new Map(right.map((chunk) => [chunkKey(chunk), chunk]));
	return left.every((chunk) => {
		const other = rightByKey.get(chunkKey(chunk));
		return other !== void 0 && chunk.count === other.count && chunk.data === other.data;
	});
}
function chunkKey(chunk) {
	return `${chunk.imageId}\u0000${chunk.index}`;
}
//#endregion
export { LEASE_DURATION_MS as C, DURABILITY_DEFAULT_TIMEOUT_MS as S, createPublicSession as _, prepareSessionEntry as a, discoverSessionContext as b, submissionChunkOwner as c, createDispatchAgentSubmissionInput as d, processSubmission as f, Session as g, InMemorySessionStore as h, prepareDirectSubmission as i, createAgentSubmissionObserverRegistry as l, submissionSyntheticRequest as m, hydratePersistedSessionEntry as n, samePersistedChunks as o, reconcileInterruptedSubmission as p, matchesPersistedDirectSubmission as r, sessionEntryChunkOwner as s, hydratePersistedDirectSubmission as t, createDirectAgentSubmissionInput as u, deleteSessionTree as v, DURABILITY_DEFAULT_MAX_ATTEMPTS as x, execShellWithEvents as y };
