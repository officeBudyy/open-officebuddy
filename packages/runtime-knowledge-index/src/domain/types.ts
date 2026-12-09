/** 索引包对外的数据契约：不依赖 runtime-knowledge，避免域层与存储层双向耦合。 */

export const KB_INDEX_DB_FILE = "knowledge.sqlite";
export const PARSER_VERSION = "kb-index-v1";
export const DEFAULT_KNOWLEDGE_BASE_ID = "default_kb";

export interface IndexedPageFrontmatter {
	id: string;
	source: string;
	source_path: string;
	source_hash: string;
	title: string;
	summary: string;
	tags: string[];
	created_at?: string;
	updated_at?: string;
	orphaned_at?: string | null;
}

/** 由调用方从 wiki/ 扫描后传入，索引包本身不负责读取文件系统中的 wiki 页。 */
export interface IndexablePage {
	frontmatter: IndexedPageFrontmatter;
	body: string;
	/** 相对 wiki/ 的路径，作为可定位的引用来源。 */
	path: string;
}

export interface IndexableRaw {
	source_path: string;
	source_hash: string;
	source?: string;
}

/** 政策类元数据；未提供时索引器会从正文中做规则抽取。 */
export interface PolicyMetadata {
	revisionLabel?: string;
	publishedAt?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
	status?: string;
	approvalState?: string;
	changeSummary?: string;
	supersedesVersionId?: string;
}

export interface EmbeddingProvider {
	/** 稳定的模型 id，用于把向量绑定到具体模型。 */
	readonly id: string;
	readonly modelName: string;
	readonly dimension: number;
	readonly metric?: "cosine" | "l2";
	embed(texts: readonly string[]): Promise<number[][]>;
}

export interface IndexSyncInput {
	root: string;
	pages: readonly IndexablePage[];
	raws?: readonly IndexableRaw[];
	knowledgeBaseId?: string;
	now?: string;
	embeddingProvider?: EmbeddingProvider;
	/** 显式指定的政策元数据，按文档 id 索引。 */
	policyMetadata?: Record<string, PolicyMetadata>;
	/** 为 true 时即使有 provider 也不生成向量（轻量 FTS5 模式）。 */
	ftsOnly?: boolean;
}

export interface IndexSyncIssue {
	stage:
		| "discovered"
		| "parsed"
		| "chunked"
		| "fts_indexed"
		| "embedding_pending"
		| "vector_indexed"
		| "failed"
		| "duplicate_candidate";
	documentId?: string;
	blockId?: string;
	message: string;
	retryable: boolean;
}

export interface IndexSyncResult {
	knowledgeBaseId: string;
	documents: number;
	newVersions: number;
	blocks: number;
	reusedBlocks: number;
	embeddings: number;
	moved: number;
	deleted: number;
	unchanged: number;
	/** 仅 sidecar 元数据变化、内容未变时原地更新的版本数（不产生新版本）。 */
	metadataUpdated?: number;
	/** 跨版本内容未变、复用旧块身份的块数；与 unchanged（同版本重复同步）不同。 */
	crossVersionReusedBlocks?: number;
	issues: IndexSyncIssue[];
	degraded: string[];
	/** 自动恢复记录：数据库损坏被备份并重建后填写，供桌面端提示用户。 */
	recovered?: IndexRecoveryInfo;
}

export interface IndexRecoveryInfo {
	/** 触发恢复的错误分类（当前只有 corrupt 会自动恢复）。 */
	kind: import("../db/index-errors.js").IndexErrorKind;
	/** 原始错误信息。 */
	message: string;
	/** 损坏库的备份路径（indexes/backups/ 下）。 */
	backupPath?: string;
}

export interface KnowledgeSearchInput {
	root: string;
	query: string;
	topK?: number;
	mode?: "keyword" | "semantic" | "hybrid";
	filters?: {
		documentIds?: string[];
		sourceTypes?: string[];
		tags?: string[];
		updatedAfter?: string;
	};
	/** current（默认，只返回当前有效政策）| as-of | compare | all */
	policyMode?: "current" | "as-of" | "compare" | "all";
	/** policyMode = as-of 时使用的日期；未提供时从 query 中抽取。 */
	asOf?: string;
	/** compare/all 模式可指定要比较的版本 id。 */
	versionIds?: string[];
	now?: string;
	embeddingProvider?: EmbeddingProvider;
	ftsOnly?: boolean;
}

export interface KnowledgeSearchHit {
	blockId: string;
	documentId: string;
	versionId: string;
	title: string;
	content: string;
	headingPath?: string;
	sourcePath: string;
	/** raw 文件相对路径还是 wiki 页相对路径；决定 renderer 用哪个根目录解析。 */
	sourceKind?: "raw" | "wiki";
	/** 两者都保留时，供 UI 同时提供「原文」与「Wiki 页」入口。 */
	wikiPath?: string;
	sourceLocator?: string;
	tags: string[];
	revisionLabel?: string;
	versionStatus?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
	updatedAt?: string;
	lexicalScore?: number;
	vectorScore?: number;
	finalScore: number;
}

export interface IndexStats {
	available: boolean;
	/** 索引不可用时的人类可读原因。 */
	reason?: string;
	/** 不可用原因分类（损坏/原生模块缺失/被占用…），供 UI 给出分类提示与自动恢复判断。 */
	reasonKind?: import("../db/index-errors.js").IndexErrorKind;
	databasePath: string;
	documents: number;
	activeDocuments: number;
	versions: number;
	blocks: number;
	ftsBlocks: number;
	vectors: number;
	pendingJobs: number;
	failedJobs: number;
	errors: number;
	fts5: boolean;
	vector: boolean;
	activeModelId?: string;
	/** 当前模型下仍缺向量的块数（历史文档未回填或模型刚切换）。 */
	missingVectors: number;
	/** 向量覆盖率 0..1；无内容块时为 1，索引不可用时为 0。 */
	vectorCoverage: number;
	/** 各 embedding 模型的向量表统计；active 为当前检索使用的模型。 */
	vectorModels?: Array<{
		modelId: string;
		modelName: string;
		dimension: number;
		metric: string;
		vectors: number;
		active: boolean;
	}>;
	/** 历史版本数（不含 active）。 */
	historicalVersions: number;
	/** 块/FTS 一致性检查结果。 */
	consistency?: import("./../ingest/chunk-indexer.js").BlockConsistency;
	/** 最近一次失败摘要（已脱敏，不含正文）。 */
	lastFailure?: { stage: string; message: string; createdAt: string };
	/** 等待人工确认的重复/版本决策数。 */
	pendingDecisions: number;
	databaseBytes: number;
	schemaVersion: number;
}
