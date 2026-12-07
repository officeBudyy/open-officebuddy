/**
 * 统一知识查询入口。
 *
 * 优先使用索引包（SQLite FTS5 + 可选 sqlite-vec）；索引不可用或 schema 不兼容时
 * 自动退回原有的标签查询/页面扫描，问答层不直接依赖 SQLite。
 */
import { join } from "node:path";
import { classifyIndexError } from "@astravia/runtime-knowledge-index";
import { readPolicyMetadata } from "../domain/policy-metadata.js";
import { scanRaws, scanWikiPages } from "../storage/file-knowledge-store.js";
import { fallbackSearch } from "./fallback-search.js";

export type {
	EmbeddingProvider,
	IndexStats,
	IndexSyncResult,
	KnowledgeSearchHit,
	KnowledgeSearchInput,
} from "@astravia/runtime-knowledge-index";

export interface KnowledgeQueryResult {
	source: "index" | "tags";
	hits: import("@astravia/runtime-knowledge-index").KnowledgeSearchHit[];
	/** 检索能力受限时必须说明（如 compare 在回退路径不可用），问答层需展示。 */
	notice?: string;
}

type SearchInput = Omit<import("@astravia/runtime-knowledge-index").KnowledgeSearchInput, "root">;

type SyncOptions = {
	embeddingProvider?: import("@astravia/runtime-knowledge-index").EmbeddingProvider;
	ftsOnly?: boolean;
	policyMetadata?: Record<string, import("@astravia/runtime-knowledge-index").PolicyMetadata>;
	/** 写入版本 created_at / updated_at 的时间；测试可固定时钟。 */
	now?: string;
};

async function loadIndex() {
	return import("@astravia/runtime-knowledge-index");
}

/** 退化路径：版本感知的 wiki 页扫描，不依赖 SQLite / 原生模块。 */
async function fallbackQuery(root: string, input: SearchInput): Promise<KnowledgeQueryResult> {
	return fallbackSearch(root, {
		query: input.query,
		topK: input.topK,
		filters: input.filters,
		policyMode: input.policyMode,
		asOf: input.asOf,
		now: input.now,
	});
}

/** 统一搜索：索引可用时走 FTS5/向量/混合检索，否则退回标签查询。 */
export async function queryKnowledge(root: string, input: SearchInput): Promise<KnowledgeQueryResult> {
	// semantic 模式没有 embedding provider 时，绝不静默跑关键词检索伪装成语义结果。
	if (input.mode === "semantic" && !input.embeddingProvider) {
		return {
			source: "tags",
			hits: [],
			notice:
				"语义检索未配置 embedding provider：当前仅支持关键词检索。请在设置中启用并配置远程 embedding，或改用 keyword / hybrid 模式。",
		};
	}
	try {
		const index = await loadIndex();
		const probe = await index.probeKnowledgeIndex(root, { enableVector: !input.ftsOnly });
		if (!probe.available || !probe.fts5) return fallbackQuery(root, input);
		const hits = await index.searchKnowledge({ ...input, root });
		if (hits.length === 0 && (input.filters?.tags?.length ?? 0) > 0) return fallbackQuery(root, input);
		return { source: "index", hits };
	} catch {
		return fallbackQuery(root, input);
	}
}

/** 把 wiki 页与 raws 的差异同步到 SQLite 索引；文件扫描仍由 runtime-knowledge 负责。 */
export async function syncKnowledgeIndexes(
	root: string,
	options: SyncOptions = {},
): Promise<import("@astravia/runtime-knowledge-index").IndexSyncResult> {
	const index = await loadIndex();
	const [{ pages }, raws] = await Promise.all([scanWikiPages(root), scanRaws(root)]);
	return index.syncKnowledgeIndex({
		root,
		now: options.now,
		pages: pages
			.filter((page) => page.frontmatter.orphaned_at == null)
			.map((page) => ({
				frontmatter: page.frontmatter,
				body: page.body,
				path: page.path,
			})),
		raws: raws.map((raw) => ({ source_path: raw.source_path, source_hash: raw.source_hash, source: raw.source })),
		embeddingProvider: options.embeddingProvider,
		ftsOnly: options.ftsOnly,
		policyMetadata: options.policyMetadata ?? readPolicyMetadata(root),
	});
}

/** 索引状态与重建：数据库损坏时保留备份，再从 raws/wiki 重建。 */
export async function getKnowledgeIndexStatsFor(
	root: string,
): Promise<import("@astravia/runtime-knowledge-index").IndexStats> {
	try {
		const index = await loadIndex();
		return await index.getIndexStats(root);
	} catch (error) {
		return {
			available: false,
			// 分类原因供设置页给出针对性提示（损坏可自动恢复、原生模块需重装等）。
			reasonKind: classifyIndexError(error).kind,
			databasePath: join(root, "indexes", "knowledge.sqlite"),
			documents: 0,
			activeDocuments: 0,
			versions: 0,
			blocks: 0,
			ftsBlocks: 0,
			vectors: 0,
			missingVectors: 0,
			vectorCoverage: 0,
			pendingJobs: 0,
			failedJobs: 0,
			errors: 0,
			fts5: false,
			vector: false,
			databaseBytes: 0,
			schemaVersion: 0,
			historicalVersions: 0,
			pendingDecisions: 0,
		};
	}
}

/** 向量回填：为历史内容块补齐当前模型的向量（模型切换后调用）。 */
export async function backfillKnowledgeVectors(
	root: string,
	options: {
		embeddingProvider?: import("@astravia/runtime-knowledge-index").EmbeddingProvider;
		batchSize?: number;
		maxBlocks?: number;
		onProgress?: (done: number, total: number) => void;
	} = {},
): Promise<import("@astravia/runtime-knowledge-index").VectorBackfillResult> {
	if (!options.embeddingProvider) throw new Error("embedding 未配置，无法回填向量");
	const index = await loadIndex();
	return index.backfillIndexVectors(root, options.embeddingProvider, {
		batchSize: options.batchSize,
		maxBlocks: options.maxBlocks,
		onProgress: options.onProgress,
	});
}
export async function rebuildKnowledgeIndexes(
	root: string,
	options: SyncOptions = {},
): Promise<import("@astravia/runtime-knowledge-index").IndexSyncResult> {
	const index = await loadIndex();
	index.resetKnowledgeIndex(root);
	return syncKnowledgeIndexes(root, options);
}

export async function buildKnowledgeAnswerContext(
	hits: readonly import("@astravia/runtime-knowledge-index").KnowledgeSearchHit[],
): Promise<string> {
	const index = await loadIndex();
	return index.buildKnowledgeContext(hits);
}

async function collectSyncPages(root: string, documentIds?: readonly string[]) {
	const [{ pages }, raws] = await Promise.all([scanWikiPages(root), scanRaws(root)]);
	const filtered = pages.filter((page) => page.frontmatter.orphaned_at == null);
	const selected = documentIds ? filtered.filter((page) => documentIds.includes(page.frontmatter.id)) : filtered;
	return {
		pages: selected.map((page) => ({
			frontmatter: page.frontmatter,
			body: page.body,
			path: page.path,
		})),
		raws: raws.map((raw) => ({ source_path: raw.source_path, source_hash: raw.source_hash, source: raw.source })),
	};
}

/** 单文档重建：先删除该文档索引记录，再从 wiki 原文重新同步。 */
export async function reindexKnowledgeDocument(
	root: string,
	documentId: string,
	options: SyncOptions = {},
): Promise<import("@astravia/runtime-knowledge-index").IndexSyncResult> {
	const index = await loadIndex();
	const prepared = await collectSyncPages(root, [documentId]);
	if (prepared.pages.length === 0) {
		throw new Error(`未找到文档 ${documentId} 对应的 wiki 页，无法重建索引`);
	}
	const handle = await index.openKnowledgeIndex(root);
	try {
		index.deleteDocumentIndex(handle.db, documentId);
	} finally {
		handle.close();
	}
	const result = await index.syncKnowledgeIndex({
		root,
		pages: prepared.pages,
		raws: prepared.raws,
		embeddingProvider: options.embeddingProvider,
		ftsOnly: options.ftsOnly,
		policyMetadata: options.policyMetadata ?? readPolicyMetadata(root),
	});
	const retryHandle = await index.openKnowledgeIndex(root);
	try {
		index.markJobsRetried(retryHandle.db, documentId);
	} finally {
		retryHandle.close();
	}
	return result;
}

/** 列出某知识库根目录下可重试的失败索引任务（按文档去重）。 */
export async function listKnowledgeIndexFailuresFor(
	root: string,
): Promise<import("@astravia/runtime-knowledge-index").RetryableIndexFailure[]> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.listFailedIndexJobs(handle.db);
	} finally {
		handle.close();
	}
}

/** 批量重试失败文档：逐个重建索引，返回成功与失败数。 */
export async function retryFailedKnowledgeIndexes(
	root: string,
	options: SyncOptions = {},
): Promise<{ attempted: number; succeeded: number; failed: Array<{ documentId: string; message: string }> }> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	let failures: import("@astravia/runtime-knowledge-index").RetryableIndexFailure[];
	try {
		failures = index.listFailedIndexJobs(handle.db);
	} finally {
		handle.close();
	}
	const failed: Array<{ documentId: string; message: string }> = [];
	for (const failure of failures) {
		try {
			await reindexKnowledgeDocument(root, failure.documentId, options);
		} catch (error) {
			failed.push({
				documentId: failure.documentId,
				message: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return { attempted: failures.length, succeeded: failures.length - failed.length, failed };
}

/** 清理孤立索引记录。 */
export async function cleanOrphanedKnowledgeIndexes(
	root: string,
): Promise<import("@astravia/runtime-knowledge-index").IndexCleanupResult> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.cleanOrphanedIndex(handle.db);
	} finally {
		handle.close();
	}
}

/** 列出待人工确认的重复文档候选。 */
export async function listKnowledgeDuplicateCandidates(
	root: string,
): Promise<import("@astravia/runtime-knowledge-index").DuplicateCandidate[]> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.listDuplicateCandidates(handle.db);
	} finally {
		handle.close();
	}
}

/** 处理重复候选：merge / independent / copy。 */
export async function resolveKnowledgeDuplicate(
	root: string,
	documentId: string,
	relatedDocumentId: string,
	resolution: import("@astravia/runtime-knowledge-index").DuplicateResolution,
	note?: string,
): Promise<void> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		index.resolveDuplicateCandidate(handle.db, {
			documentId,
			relatedDocumentId,
			resolution,
			note,
			now: new Date().toISOString(),
		});
	} finally {
		handle.close();
	}
}

/** 列出文档的全部版本与状态。 */
export async function listKnowledgeVersions(
	root: string,
	documentId: string,
): Promise<
	Array<{
		id: string;
		versionNo: number;
		status: string;
		revisionLabel?: string;
		effectiveFrom?: string;
		effectiveTo?: string;
	}>
> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.listDocumentVersions(handle.db, documentId);
	} finally {
		handle.close();
	}
}

export async function listKnowledgeVersionRelations(
	root: string,
	documentId: string,
): Promise<import("@astravia/runtime-knowledge-index").VersionRelation[]> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.listVersionRelations(handle.db, documentId);
	} finally {
		handle.close();
	}
}

export async function confirmKnowledgeVersion(
	root: string,
	versionId: string,
	status: import("@astravia/runtime-knowledge-index").VersionStatus,
	note?: string,
): Promise<void> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		index.confirmVersionStatus(handle.db, { versionId, status, note, now: new Date().toISOString() });
	} finally {
		handle.close();
	}
}

export async function restoreKnowledgeVersion(root: string, versionId: string, note?: string): Promise<void> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		index.restoreVersion(handle.db, { versionId, note, now: new Date().toISOString() });
	} finally {
		handle.close();
	}
}

/** 条款级版本比较：新增、删除与修改。 */
export async function compareKnowledgeVersions(
	root: string,
	fromVersionId: string,
	toVersionId: string,
): Promise<import("@astravia/runtime-knowledge-index").VersionDiff> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.compareVersions(handle.db, fromVersionId, toVersionId);
	} finally {
		handle.close();
	}
}

/** 启动恢复：异常退出遗留的 running 任务不能长期显示处理中。 */
export async function recoverKnowledgeIndexJobs(root: string): Promise<{ recovered: number; failed: number }> {
	const index = await loadIndex();
	const handle = await index.openKnowledgeIndex(root);
	try {
		return index.recoverStaleJobs(handle.db);
	} finally {
		handle.close();
	}
}

/** 索引备份列表与恢复（恢复前自动为当前库留一个备份）。 */
export async function listKnowledgeIndexBackups(
	root: string,
): Promise<Array<{ name: string; bytes: number; createdAt: string }>> {
	const index = await loadIndex();
	return index.listKnowledgeIndexBackups(root);
}

export async function restoreKnowledgeIndex(root: string, name: string): Promise<string> {
	const index = await loadIndex();
	return index.restoreKnowledgeIndexBackup(root, name);
}
