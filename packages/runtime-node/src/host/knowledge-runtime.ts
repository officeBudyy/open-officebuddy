import { isAbsolute, join } from "node:path";
import {
	buildKnowledgeAnswerContext,
	type FilteredPage,
	type KnowledgeSearchHit,
	listAvailableTags,
	queryByTags,
	queryKnowledge,
	rawsDir,
	type TagCount,
	type TagQuery,
	type WritePageRequest,
	type WritePageResult,
	wikiDir,
	writeKnowledgePage,
} from "@astravia/runtime-knowledge";

export interface NodeKnowledgePage extends FilteredPage {
	readonly absolutePath: string;
}

export interface NodeKnowledgeSearchInput {
	readonly query: string;
	readonly topK?: number;
	readonly mode?: "keyword" | "semantic" | "hybrid";
	readonly policyMode?: "current" | "as-of" | "compare" | "all";
	readonly asOf?: string;
	readonly tags?: string[];
	readonly documentIds?: string[];
}

function resolveKnowledgeSourcePath(
	root: string,
	source: "index" | "tags",
	hit: { sourcePath: string; sourceKind?: "raw" | "wiki" },
): string {
	const { sourcePath, sourceKind } = hit;
	if (isAbsolute(sourcePath)) return sourcePath;
	// 回退命中已经明确标出来源类型，不能按 source 猜测：tags 结果的 sourcePath
	// 现在也可能是 raw 文件相对路径，拼到 wikiDir 会给出打不开的链接。
	const base = sourceKind === "raw" || (sourceKind == null && source === "index") ? rawsDir(root) : wikiDir(root);
	return join(base, sourcePath);
}

export interface NodeKnowledgeRuntime {
	readonly query: {
		listAvailableTags(): Promise<readonly TagCount[]>;
		queryByTags(input: TagQuery): Promise<readonly NodeKnowledgePage[]>;
		search(input: NodeKnowledgeSearchInput): Promise<{
			source: "index" | "tags";
			hits: ReadonlyArray<KnowledgeSearchHit & { absolutePath: string }>;
			context: string;
			notice?: string;
		}>;
	};
	readonly write: {
		write(request: WritePageRequest, now: string): Promise<WritePageResult>;
		resolveAbsolutePath(relativeWikiPath: string): string;
	};
}

export function createNodeKnowledgeRuntime(root: string): NodeKnowledgeRuntime {
	return {
		query: {
			listAvailableTags: () => listAvailableTags(root),
			queryByTags: async (input) => {
				const pages = await queryByTags(root, input);
				return pages.map((page) => ({
					...page,
					absolutePath: join(wikiDir(root), page.path),
				}));
			},
			search: async (input) => {
				const { tags, documentIds, ...rest } = input;
				const result = await queryKnowledge(root, {
					...rest,
					filters: { tags, documentIds },
				});
				const hits = result.hits.map((hit) => ({
					...hit,
					sourcePath: resolveKnowledgeSourcePath(root, result.source, hit),
				}));
				const context = await buildKnowledgeAnswerContext(hits);
				return {
					source: result.source,
					context: result.notice ? `${result.notice}\n\n${context}` : context,
					notice: result.notice,
					hits: hits.map((hit) => ({
						...hit,
						absolutePath: hit.sourcePath,
					})),
				};
			},
		},
		write: {
			write: (request, now) => writeKnowledgePage(root, request, now),
			resolveAbsolutePath: (relativeWikiPath) => join(wikiDir(root), relativeWikiPath),
		},
	};
}
