import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import { ToolCallDescriptionSchema } from "@astravia/runtime-tools/coding";
import { type Static, Type } from "@sinclair/typebox";
import type { ConversationScenario } from "../../profiles/index.js";
import type { CodingAgentRuntimeToolRegistration } from "../../runtime-contracts/index.js";
import type { CodingAgentKnowledgeQueryOperations } from "./contracts.js";

export const CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_DESCRIPTION = `Search the local knowledge base by meaning and keywords (SQLite FTS5 + optional vector search), returning content chunks with citations.

Use this FIRST for answering questions from imported documents, policies or procedures. It returns version/status/effective-date/source-path/locator for every chunk; quote those references when answering. If the index is unavailable it falls back to tag search and says so in the result. For an inventory of all pages, use kb_filter_by_tags instead.`;

export const CodingAgentKnowledgeSearchToolInputSchema = Type.Object({
	description: ToolCallDescriptionSchema,
	query: Type.String({ description: "The question or keywords to search for." }),
	topK: Type.Optional(
		Type.Integer({ minimum: 1, maximum: 20, description: "Number of chunks to return (default 8)." }),
	),
	mode: Type.Optional(
		Type.Union([Type.Literal("keyword"), Type.Literal("semantic"), Type.Literal("hybrid")], {
			description: "keyword = FTS5 only; semantic = vectors only; hybrid = fused (default).",
		}),
	),
	policyMode: Type.Optional(
		Type.Union([Type.Literal("current"), Type.Literal("as-of"), Type.Literal("compare"), Type.Literal("all")], {
			description: "current (default) returns only currently effective versions; as-of needs asOf.",
		}),
	),
	asOf: Type.Optional(Type.String({ description: "ISO date for historical policy lookup, e.g. 2024-06-30." })),
	tags: Type.Optional(Type.Array(Type.String(), { description: "Limit results to pages carrying these tags." })),
	documentIds: Type.Optional(Type.Array(Type.String(), { description: "Limit results to these documents." })),
});

export type CodingAgentKnowledgeSearchToolInput = Static<typeof CodingAgentKnowledgeSearchToolInputSchema>;

export interface CodingAgentKnowledgeSearchDetails {
	readonly count: number;
	readonly source: "index" | "tags";
	readonly hits: ReadonlyArray<{
		title: string;
		versionStatus?: string;
		absolutePath: string;
		sourceLocator?: string;
		content: string;
	}>;
}

export interface CodingAgentKnowledgeSearchToolOptions {
	readonly operations: CodingAgentKnowledgeQueryOperations;
	readonly modelOrder?: number;
}

export const CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_SCOPES = [
	"im-claw",
	"conversation",
	"project",
	"automation",
	"kb-processing",
	"cli",
] as const satisfies readonly ConversationScenario[];
export const CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_REQUIRES = ["knowledge"] as const;
export const CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_CATEGORY = "kb-read" as const;

function createCodingAgentKnowledgeSearchTool(
	options: CodingAgentKnowledgeSearchToolOptions,
): RuntimeToolDefinition<CodingAgentKnowledgeSearchToolInput> {
	return {
		name: "kb_search",
		label: "KB Search",
		description: CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_DESCRIPTION,
		inputSchema: CodingAgentKnowledgeSearchToolInputSchema,
		async execute({ input }) {
			const result = await options.operations.search({
				query: input.query,
				topK: input.topK,
				mode: input.mode,
				policyMode: input.policyMode,
				asOf: input.asOf,
				tags: input.tags,
				documentIds: input.documentIds,
			});
			const details: CodingAgentKnowledgeSearchDetails = {
				count: result.hits.length,
				source: result.source,
				hits: result.hits.map((hit) => ({
					title: hit.title,
					versionStatus: hit.versionStatus,
					absolutePath: hit.absolutePath,
					sourceLocator: hit.sourceLocator,
					content: hit.content,
				})),
			};
			const sources = result.hits
				.map(
					(hit, index) =>
						`[${index + 1}] ${hit.title} — ${hit.absolutePath}${hit.sourceLocator ? ` (${hit.sourceLocator})` : ""}`,
				)
				.join("\n");
			return {
				content: [
					{
						type: "text",
						text: `${result.context}${sources ? `\n\n来源文件：\n${sources}` : ""}`,
					},
				],
				details,
			};
		},
	};
}

export function createCodingAgentKnowledgeSearchToolRegistration(
	options: CodingAgentKnowledgeSearchToolOptions,
): CodingAgentRuntimeToolRegistration<CodingAgentKnowledgeSearchToolInput> {
	const tool = createCodingAgentKnowledgeSearchTool(options);
	return {
		tool: { ...tool, modelOrder: options.modelOrder },
		scopeUse: CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_SCOPES,
		requires: CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_REQUIRES,
		modelOrder: options.modelOrder,
		category: CODING_AGENT_KNOWLEDGE_SEARCH_TOOL_CATEGORY,
		availabilityPolicy: "knowledge-runtime",
	};
}
