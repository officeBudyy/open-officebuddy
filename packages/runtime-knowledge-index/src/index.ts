export { type KnowledgeIndexDatabase, openKnowledgeIndex, probeKnowledgeIndex } from "./db/connection.js";
export { type ClassifiedIndexError, classifyIndexError, type IndexErrorKind } from "./db/index-errors.js";
export { backupIndexDatabase, INDEX_DB_FILE, indexDatabasePath, KB_SCHEMA_VERSION } from "./db/migrations.js";
export { supportsFts5 } from "./db/pragmas.js";
export * from "./domain/types.js";
export {
	type BlockConsistency,
	checkBlockConsistency,
	countFtsBlocks,
	writeVersionBlocks,
} from "./ingest/chunk-indexer.js";
export { type ChunkOptions, type ContentChunk, chunkDocument } from "./ingest/chunker.js";
export { syncKnowledgeIndex as syncIndexWithDatabase } from "./ingest/document-indexer.js";
export type {
	VectorBackfillOptions,
	VectorBackfillResult,
	VectorCoverage,
	VectorModelStat,
} from "./ingest/embedding-indexer.js";
export {
	activeModelId,
	backfillMissingVectors,
	countVectors,
	ensureEmbeddingModel,
	ensureVectorTable,
	listVectorModels,
	vectorCoverage,
	vectorTableName,
	writeEmbeddings,
} from "./ingest/embedding-indexer.js";
export { createHttpEmbeddingProvider } from "./ingest/http-embedding-provider.js";
export {
	cleanOrphanedIndex,
	deleteDocumentIndex,
	type IndexCleanupResult,
	listFailedIndexJobs,
	markJobsRetried,
	type RetryableIndexFailure,
	recoverStaleJobs,
} from "./ingest/index-maintenance.js";
export { buildKnowledgeContext } from "./search/context.js";
export { resolvePolicyWindow, searchKnowledge } from "./search/hybrid-search.js";
export { buildFtsQuery, lexicalSearch } from "./search/lexical-search.js";
export { RRF_K, reciprocalRankFusion } from "./search/ranking.js";
export {
	describeSourceReference,
	type SourceReference,
	type SourceReferenceInput,
} from "./search/source-locator.js";
export { vectorSearch } from "./search/vector-search.js";
export {
	compareVersions,
	confirmVersionStatus,
	type DuplicateCandidate,
	type DuplicateResolution,
	listDocumentVersions,
	listDuplicateCandidates,
	listVersionRelations,
	pendingDecisionCount,
	resolveDuplicateCandidate,
	restoreVersion,
	type VersionDiff,
	type VersionRelation,
	type VersionStatus,
} from "./versioning/document-decisions.js";
export {
	contentHashOf,
	extractPolicyMetadata,
	refreshVersionStatuses,
	resolveVersion,
	upsertDocumentAsset,
	upsertDocumentRelation,
} from "./versioning/version-service.js";

import { copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { openKnowledgeIndex, probeKnowledgeIndex } from "./db/connection.js";
import { classifyIndexError } from "./db/index-errors.js";
import { backupIndexDatabase, databaseSize, INDEX_DB_FILE, indexDatabasePath } from "./db/migrations.js";
import type { EmbeddingProvider, IndexStats, IndexSyncInput, IndexSyncResult } from "./domain/types.js";
import { checkBlockConsistency, countFtsBlocks } from "./ingest/chunk-indexer.js";
import { syncKnowledgeIndex as syncWithDatabase } from "./ingest/document-indexer.js";
import {
	activeModelId,
	backfillMissingVectors,
	countVectors,
	listVectorModels,
	type VectorBackfillOptions,
	type VectorBackfillResult,
	vectorCoverage,
} from "./ingest/embedding-indexer.js";
import { pendingDecisionCount } from "./versioning/document-decisions.js";

/** 默认同步入口：使用知识库根目录下的 knowledge.sqlite。数据库损坏时自动备份并重建一次。 */
export async function syncKnowledgeIndex(input: IndexSyncInput): Promise<IndexSyncResult> {
	try {
		return await syncWithDatabase(input, () => openKnowledgeIndex(input.root));
	} catch (error) {
		const classified = classifyIndexError(error);
		if (!classified.recoverable) throw error;
		// 损坏库先备份再删除，从 raws/wiki 事实源重建一次；重建仍失败则抛出。
		const backupPath = resetKnowledgeIndex(input.root);
		const result = await syncWithDatabase(input, () => openKnowledgeIndex(input.root));
		return { ...result, recovered: { kind: classified.kind, message: classified.message, backupPath } };
	}
}

function count(db: Database.Database, table: string): number {
	try {
		return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
	} catch {
		return 0;
	}
}

/** 索引状态：供桌面端展示文档数、块数、向量覆盖率和失败任务。 */
export async function getIndexStats(root: string): Promise<IndexStats> {
	const probe = await probeKnowledgeIndex(root);
	const path = indexDatabasePath(root);
	const empty: IndexStats = {
		available: false,
		databasePath: path,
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
		historicalVersions: 0,
		pendingDecisions: 0,
		databaseBytes: databaseSize(path),
		schemaVersion: 0,
	};
	if (!probe.available) return { ...empty, reason: probe.reason, reasonKind: probe.reasonKind };
	const index = await openKnowledgeIndex(root, { readOnly: true });
	try {
		const db = index.db;
		// 向量覆盖率用于发现「历史文档未回填」「模型切换/维度变更」两类需要重建的情况。
		const coverage = vectorCoverage(db);
		const pendingJobs = Number(
			(
				db.prepare("SELECT COUNT(*) AS n FROM index_job WHERE status IN ('running', 'pending')").get() as {
					n: number;
				}
			).n,
		);
		return {
			...empty,
			available: true,
			documents: count(db, "document"),
			activeDocuments: Number(
				(db.prepare("SELECT COUNT(*) AS n FROM document WHERE status = 'active'").get() as { n: number }).n,
			),
			versions: count(db, "document_version"),
			blocks: count(db, "content_block"),
			ftsBlocks: countFtsBlocks(db),
			vectors: countVectors(db, activeModelId(db)),
			missingVectors: coverage.missing,
			vectorCoverage: coverage.ratio,
			pendingJobs,
			failedJobs: Number(
				(db.prepare("SELECT COUNT(*) AS n FROM index_job WHERE status = 'failed'").get() as { n: number }).n,
			),
			errors: count(db, "processing_error"),
			historicalVersions: Number(
				(db.prepare("SELECT COUNT(*) AS n FROM document_version WHERE status <> 'active'").get() as { n: number })
					.n,
			),
			consistency: checkBlockConsistency(db),
			pendingDecisions: pendingDecisionCount(db),
			lastFailure: (() => {
				const row = db
					.prepare(
						"SELECT stage, error_message AS message, created_at AS createdAt FROM processing_error ORDER BY created_at DESC LIMIT 1",
					)
					.get() as { stage: string; message: string; createdAt: string } | undefined;
				if (!row) return undefined;
				// 只保留摘要：路径脱敏并截断，绝不把知识库正文写进统计。
				return { stage: row.stage, message: row.message.slice(0, 200), createdAt: row.createdAt };
			})(),
			fts5: index.fts5,
			vector: index.vector,
			activeModelId: activeModelId(db),
			vectorModels: listVectorModels(db),
			schemaVersion: index.schemaVersion,
		};
	} finally {
		index.close();
	}
}
/**
 * 为历史内容块补齐当前模型的向量（模型切换后也可用）。
 * 只处理缺向量的块，命中 embedding 缓存的部分不请求远程服务；失败时已完成部分保留。
 */
export async function backfillIndexVectors(
	root: string,
	provider: EmbeddingProvider,
	options: VectorBackfillOptions = {},
): Promise<VectorBackfillResult> {
	const index = await openKnowledgeIndex(root);
	try {
		return await backfillMissingVectors(index, provider, options);
	} finally {
		index.close();
	}
}
/** 数据库损坏或 schema 不兼容时：保留备份并从 raws/wiki 重建。 */
export function resetKnowledgeIndex(root: string): string | undefined {
	const path = indexDatabasePath(root);
	const backup = backupIndexDatabase(root);
	for (const suffix of ["", "-wal", "-shm"]) {
		const file = `${path}${suffix}`;
		if (existsSync(file)) rmSync(file, { force: true });
	}
	return backup;
}

/** 列出已有索引备份（供 UI 选择恢复点）。 */
export function listKnowledgeIndexBackups(root: string): Array<{ name: string; bytes: number; createdAt: string }> {
	const dir = join(root, "indexes", "backups");
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.startsWith(`${INDEX_DB_FILE}.`))
		.map((name) => {
			const full = join(dir, name);
			return { name, bytes: databaseSize(full), createdAt: name.slice(INDEX_DB_FILE.length + 1) };
		})
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 从备份恢复：先把当前库另存为备份，再覆盖；恢复后由调用方重建/校验。 */
export function restoreKnowledgeIndexBackup(root: string, name: string): string {
	if (!/^[\w.-]+$/.test(name)) throw new Error("非法的备份文件名");
	const backupDir = join(root, "indexes", "backups");
	const source = join(backupDir, name);
	if (!existsSync(source)) throw new Error(`备份不存在: ${name}`);
	const safety = backupIndexDatabase(root);
	const target = indexDatabasePath(root);
	for (const suffix of ["", "-wal", "-shm"]) {
		const file = `${target}${suffix}`;
		if (existsSync(file)) rmSync(file, { force: true });
	}
	copyFileSync(source, target);
	return safety ?? "";
}
