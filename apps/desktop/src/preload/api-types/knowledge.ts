/** 知识库 raws ↔ UI 的读写契约。磁盘（~/officeBuddy/knowledges/raws/）是唯一真相源。 */

export interface KnowledgeNodeDto {
	/** 相对 raws/<kb>/ 的 posix 路径，稳定。 */
	id: string;
	name: string;
	type: "file" | "directory";
	/**
	 * 子节点。懒加载：`undefined` = 未拉取该层；数组 = 已拉取。
	 * list / listDir 每次只返回一层。
	 */
	children?: KnowledgeNodeDto[];
	/** 目录浅层子项数（未加载 children 时用于「N 项」）。 */
	childCount?: number;
	size?: number;
	/** 本地绝对路径（文件）。 */
	sourcePath?: string;
}

export interface KnowledgeBaseDto {
	/** = 顶层目录名。 */
	id: string;
	name: string;
	updatedAt: number;
	/** 默认「个人知识库」：不可删除 / 重命名。 */
	isDefault: boolean;
	nodes: KnowledgeNodeDto[];
}

/** 文件加工态：已加工 / 待更新（源已改待重加工）/ 加工失败（已隔离）/ 未加工。 */
export type KnowledgeProcessStatus = "processed" | "stale" | "failed" | "unprocessed";

export interface KnowledgeFileStatus {
	status: KnowledgeProcessStatus;
	/** 加工产物 wiki md 的本地绝对路径（processed / stale 有，供「查看 wiki」预览）。 */
	wikiPath?: string;
}

/** 本地索引状态（SQLite FTS5 + 可选 sqlite-vec）。 */
export interface KnowledgeIndexStatsDto {
	available: boolean;
	reason?: string;
	/** 不可用原因分类：corrupt 会自动重建、native_module 需重装、schema_ahead 需升级程序。 */
	reasonKind?: "corrupt" | "schema_ahead" | "native_module" | "locked" | "fts5_missing" | "unknown";
	databasePath: string;
	documents: number;
	activeDocuments: number;
	versions: number;
	blocks: number;
	ftsBlocks: number;
	vectors: number;
	/** 当前模型下仍缺向量的块数（历史文档未回填或模型刚切换）。 */
	missingVectors: number;
	/** 向量覆盖率 0..1。 */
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
	pendingJobs: number;
	failedJobs: number;
	errors: number;
	fts5: boolean;
	vector: boolean;
	activeModelId?: string;
	historicalVersions: number;
	pendingDecisions: number;
	consistency?: {
		blocks: number;
		ftsRows: number;
		missingFts: number;
		orphanFts: number;
		reusedAcrossVersions: number;
		consistent: boolean;
	};
	lastFailure?: { stage: string; message: string; createdAt: string };
	/** embedding 配置的生效状态与降级原因。 */
	embedding?: {
		enabled: boolean;
		configured: boolean;
		reason?: string;
		model?: string;
		endpoint?: string;
		dimension?: number;
	};
	databaseBytes: number;
	schemaVersion: number;
}

export interface KnowledgeEmbeddingTestResult {
	ok: boolean;
	message: string;
	dimension?: number;
}

export interface KnowledgeDuplicateCandidateDto {
	documentId: string;
	relatedDocumentId: string;
	title: string;
	relatedTitle: string;
	sourcePath: string;
	relatedSourcePath: string;
	decision: string;
	note?: string;
}

export interface KnowledgeVersionDto {
	id: string;
	versionNo: number;
	status: string;
	revisionLabel?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
}

export interface KnowledgeVersionRelationDto {
	versionId: string;
	relatedVersionId: string;
	relationType: string;
	note?: string;
	createdAt: string;
}

export interface KnowledgeVersionDiffDto {
	added: string[];
	removed: string[];
	modified: Array<{ heading: string; before: string; after: string }>;
}

export interface KnowledgeSearchHitDto {
	blockId: string;
	documentId: string;
	versionId: string;
	title: string;
	content: string;
	headingPath?: string;
	sourcePath: string;
	sourceLocator?: string;
	tags: string[];
	revisionLabel?: string;
	versionStatus?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
	updatedAt?: string;
	finalScore: number;
}

export interface KnowledgeSearchInputDto {
	query: string;
	topK?: number;
	mode?: "keyword" | "semantic" | "hybrid";
	tags?: string[];
	documentIds?: string[];
	policyMode?: "current" | "as-of" | "compare" | "all";
	asOf?: string;
	ftsOnly?: boolean;
}

export interface KnowledgeSearchResultDto {
	source: "index" | "tags";
	hits: KnowledgeSearchHitDto[];
}

export interface KnowledgeIndexSyncDto {
	documents: number;
	newVersions: number;
	blocks: number;
	reusedBlocks: number;
	embeddings: number;
	moved: number;
	deleted: number;
	unchanged: number;
	issues: Array<{ stage: string; documentId?: string; message: string; retryable: boolean }>;
	degraded: string[];
}

/** 向量回填结果：missing/remaining 用于提示「还需再回填几次」。 */
export interface KnowledgeVectorBackfillDto {
	ok: boolean;
	missing: number;
	embedded: number;
	remaining: number;
	error?: string;
}
export interface KnowledgeIndexFailureDto {
	documentId: string;
	jobId: string;
	errorCode: string | null;
	errorMessage: string | null;
	createdAt: string;
}

export interface KnowledgeIndexRetryResultDto {
	attempted: number;
	succeeded: number;
	failed: Array<{ documentId: string; message: string }>;
}

export interface KnowledgeIndexCleanupDto {
	blocks: number;
	ftsRows: number;
	vectorRows: number;
	versions: number;
	assets: number;
	relations: number;
	jobs: number;
	errors: number;
}

export interface DesktopKnowledgeApi {
	/** 立即跑一轮加工（手动触发，不等轮询周期）。skipped 时 reason 指明原因（无变更/未配置模型）。 */
	scanNow(): Promise<{ skipped: boolean; reason?: "no-model" }>;
	/** 解除全部加工失败（隔离）文件的隔离并立即重试加工一轮。 */
	retryFailed(): Promise<{ skipped: boolean; reason?: "no-model" }>;
	/** 据当前设置重新调度后台轮询器（保存知识库设置后调用）。 */
	reload(): Promise<void>;
	/** 从磁盘 raws/ 读出全部知识库；每个库仅根层 nodes（一层，不递归）。 */
	list(): Promise<KnowledgeBaseDto[]>;
	/**
	 * 列出某库内一层目录（relPath 相对 raws/<kb>/，空串 = 库根）。
	 * 不递归；进入子目录需再调。
	 */
	listDir(kbId: string, relPath: string): Promise<KnowledgeNodeDto[]>;
	/** 推导全部 raws 文件的加工态，按 source_path（`${kbId}/${relPath}`）索引。 */
	fileStatuses(): Promise<Record<string, KnowledgeFileStatus>>;
	/** 把磁盘上的文件/目录放进某库顶层。move=true 移走源，false 复制留源。同名文件按原路径更新，同名目录保留副本。 */
	addFiles(kbId: string, sourcePaths: string[], move: boolean): Promise<void>;
	/** 删除库内某文件/子目录。 */
	deleteEntry(kbId: string, relPath: string): Promise<void>;
	/** 重命名库内某文件/子目录（newName 为纯文件名）。 */
	renameEntry(kbId: string, relPath: string, newName: string): Promise<void>;
	/** 新建知识库（顶层目录）。 */
	create(name: string): Promise<void>;
	/** 删除整个知识库。 */
	delete(name: string): Promise<void>;
	/** 重命名知识库。 */
	rename(oldName: string, newName: string): Promise<void>;
	/** 清空全部已整理的 wiki 产物（影响所有知识库）并重建空索引；原始资料保留，下一轮会重新整理。 */
	clearWiki(): Promise<void>;
	/** 只清空加工历史记录（每轮加工的会话）；已整理的 wiki 产物不受影响。 */
	clearRecords(): Promise<void>;
	/** 删除指定原始文件（relPaths，相对 raws/<kbId>/）已整理出的 wiki 页并重建索引；删后下一轮重整理。 */
	deleteWiki(kbId: string, relPaths: string[]): Promise<void>;
	/** 本地检索索引状态；未初始化时 available=false 并给出原因。 */
	indexStats(): Promise<KnowledgeIndexStatsDto>;
	/** 使用固定探测文本验证 embedding endpoint、鉴权、模型和向量维度，不写入知识库索引。 */
	testEmbeddingConnection(): Promise<KnowledgeEmbeddingTestResult>;
	/** 备份旧库后从 raws/wiki 全量重建索引。 */
	rebuildIndex(): Promise<KnowledgeIndexSyncDto>;
	/** 为历史内容块补齐当前模型的向量（embedding 新启用/模型切换后）。 */
	backfillVectors(): Promise<KnowledgeVectorBackfillDto>;
	/** 从 wiki 原文重建单个文档索引。 */
	reindexDocument(documentId: string): Promise<KnowledgeIndexSyncDto>;
	/** 可重试的索引失败任务（按文档去重）。 */
	listIndexFailures(): Promise<KnowledgeIndexFailureDto[]>;
	/** 批量重试失败的索引任务。 */
	retryIndexFailures(): Promise<KnowledgeIndexRetryResultDto>;
	/** 清理孤立索引记录。 */
	cleanupOrphanedIndex(): Promise<KnowledgeIndexCleanupDto>;
	/** 索引备份与恢复。 */
	listIndexBackups(): Promise<Array<{ name: string; bytes: number; createdAt: string }>>;
	restoreIndex(name: string): Promise<string>;
	/** 重复文档候选与人工处理。 */
	listDuplicates(): Promise<KnowledgeDuplicateCandidateDto[]>;
	resolveDuplicate(payload: {
		documentId: string;
		relatedDocumentId: string;
		resolution: "merge" | "independent" | "copy";
		note?: string;
	}): Promise<void>;
	/** 版本历史、关系链与条款级比较。 */
	/** 从 wiki 页绝对路径解析 documentId；未建立索引或损坏时返回 null。 */
	resolveDocumentId(wikiPath: string): Promise<string | null>;
	listVersions(documentId: string): Promise<KnowledgeVersionDto[]>;
	listVersionRelations(documentId: string): Promise<KnowledgeVersionRelationDto[]>;
	confirmVersion(payload: {
		versionId: string;
		status: "draft" | "pending_review" | "active" | "superseded" | "expired" | "revoked";
		note?: string;
	}): Promise<void>;
	restoreVersion(payload: { versionId: string; note?: string }): Promise<void>;
	compareVersions(payload: { fromVersionId: string; toVersionId: string }): Promise<KnowledgeVersionDiffDto>;
	/** 统一检索（FTS5 + 可选向量，失败退回标签查询），命中带来源引用。 */
	search(input: KnowledgeSearchInputDto): Promise<KnowledgeSearchResultDto>;
	/** 当前是否正在加工（建立索引）。 */
	isProcessing(): Promise<boolean>;
	/** 订阅加工状态变化（顶栏「正在建立索引…」徽标）。返回取消订阅函数。 */
	onProcessingChanged(handler: (processing: boolean) => void): () => void;
	/** 订阅文件加工态变化（每批加工完重建索引后触发）。渲染层据此重取文件列表状态。返回取消订阅函数。 */
	onStatusesChanged(handler: () => void): () => void;
}
