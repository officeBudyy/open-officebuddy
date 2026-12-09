import type { FilteredPage, TagCount, TagQuery, WritePageRequest, WritePageResult } from "@astravia/runtime-knowledge";

export interface CodingAgentKnowledgePage extends FilteredPage {
	readonly absolutePath: string;
}

export interface CodingAgentKnowledgeSearchQuery {
	readonly query: string;
	readonly topK?: number;
	readonly mode?: "keyword" | "semantic" | "hybrid";
	readonly policyMode?: "current" | "as-of" | "compare" | "all";
	readonly asOf?: string;
	readonly tags?: string[];
	readonly documentIds?: string[];
}

export interface CodingAgentKnowledgeSearchHit {
	readonly blockId: string;
	readonly documentId: string;
	readonly versionId: string;
	readonly title: string;
	readonly content: string;
	readonly headingPath?: string;
	readonly sourcePath: string;
	readonly absolutePath: string;
	readonly sourceLocator?: string;
	readonly tags: readonly string[];
	readonly revisionLabel?: string;
	readonly versionStatus?: string;
	readonly effectiveFrom?: string;
	readonly effectiveTo?: string;
	readonly updatedAt?: string;
	readonly finalScore: number;
}

export interface CodingAgentKnowledgeSearchResult {
	readonly source: "index" | "tags";
	readonly hits: readonly CodingAgentKnowledgeSearchHit[];
	/** 已组装好的引用上下文，回答时优先使用其中的来源与版本信息。 */
	readonly context: string;
}

export interface CodingAgentKnowledgeQueryOperations {
	listAvailableTags(): Promise<readonly TagCount[]>;
	queryByTags(input: TagQuery): Promise<readonly CodingAgentKnowledgePage[]>;
	search(input: CodingAgentKnowledgeSearchQuery): Promise<CodingAgentKnowledgeSearchResult>;
}

export interface CodingAgentKnowledgeWriteOperations {
	write(request: WritePageRequest, now: string): Promise<WritePageResult>;
	resolveAbsolutePath(relativeWikiPath: string): string;
}

export interface CodingAgentKnowledgeRuntime {
	readonly query: CodingAgentKnowledgeQueryOperations;
	readonly write: CodingAgentKnowledgeWriteOperations;
}
