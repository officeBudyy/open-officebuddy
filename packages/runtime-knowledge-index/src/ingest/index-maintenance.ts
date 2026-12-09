/**
 * 索引维护操作：单文档重建、失败任务列表与孤立记录清理。
 * 所有写操作在事务内完成；删除单个文档索引只影响该 document_id，
 * wiki 原文仍保留，下一轮同步可重新建回。
 */
import type Database from "better-sqlite3";
import { vectorTableName } from "./embedding-indexer.js";

export interface RetryableIndexFailure {
	documentId: string;
	jobId: string;
	errorCode: string | null;
	errorMessage: string | null;
	createdAt: string;
}

export interface IndexCleanupResult {
	blocks: number;
	ftsRows: number;
	vectorRows: number;
	versions: number;
	assets: number;
	relations: number;
	jobs: number;
	errors: number;
}

function exists(db: Database.Database, name: string): boolean {
	return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function countAndDelete(db: Database.Database, sql: string, params: unknown[] = []): number {
	return db.prepare(sql).run(...params).changes;
}

/** 删除某文档的整条索引记录（块、FTS、向量、版本、资产、任务、错误），不触碰 wiki 文件。 */
export function deleteDocumentIndex(db: Database.Database, documentId: string): void {
	const blockIds = (
		db.prepare("SELECT id FROM content_block WHERE document_id = ?").all(documentId) as Array<{ id: string }>
	).map((row) => row.id);
	const versionIds = (
		db.prepare("SELECT id FROM document_version WHERE document_id = ?").all(documentId) as Array<{ id: string }>
	).map((row) => row.id);
	db.transaction(() => {
		db.prepare("DELETE FROM content_blocks_fts WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM content_block WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM document_version WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM document_asset WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM processing_error WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM index_job WHERE document_id = ?").run(documentId);
		db.prepare("DELETE FROM document WHERE id = ?").run(documentId);
		for (const versionId of versionIds) {
			db.prepare("DELETE FROM document_relation WHERE from_version_id = ? OR to_version_id = ?").run(
				versionId,
				versionId,
			);
		}
		for (const table of vectorTables(db)) {
			for (const blockId of blockIds) {
				db.prepare(`DELETE FROM ${table} WHERE block_id = ?`).run(blockId);
			}
		}
	})();
}

function vectorTables(db: Database.Database): string[] {
	return (
		db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'content_vectors_%'")
			.all() as Array<{
			name: string;
		}>
	).map((row) => row.name);
}

/** 列出可重试的失败任务，按文档去重（取每个文档最近一次失败）。 */
export function listFailedIndexJobs(db: Database.Database): RetryableIndexFailure[] {
	const rows = db
		.prepare(`
			SELECT document_id AS documentId, id AS jobId, error_code AS errorCode,
			       error_message AS errorMessage, created_at AS createdAt
			FROM index_job
			WHERE status = 'failed' AND document_id IS NOT NULL
			ORDER BY created_at DESC
		`)
		.all() as RetryableIndexFailure[];
	const seen = new Set<string>();
	return rows.filter((row) => {
		if (seen.has(row.documentId)) return false;
		seen.add(row.documentId);
		return true;
	});
}

/** 清理引用已删除/不存在对象的索引记录，保留仍有效文档的历史版本。 */
export function cleanOrphanedIndex(db: Database.Database): IndexCleanupResult {
	const result: IndexCleanupResult = {
		blocks: 0,
		ftsRows: 0,
		vectorRows: 0,
		versions: 0,
		assets: 0,
		relations: 0,
		jobs: 0,
		errors: 0,
	};
	db.transaction(() => {
		result.ftsRows = countAndDelete(
			db,
			"DELETE FROM content_blocks_fts WHERE block_id NOT IN (SELECT id FROM content_block)",
		);
		for (const table of vectorTables(db)) {
			result.vectorRows += countAndDelete(
				db,
				`DELETE FROM ${table} WHERE block_id NOT IN (SELECT id FROM content_block)`,
			);
		}
		result.relations = countAndDelete(
			db,
			"DELETE FROM document_relation WHERE from_version_id NOT IN (SELECT id FROM document_version) OR to_version_id NOT IN (SELECT id FROM document_version)",
		);
		result.blocks = countAndDelete(
			db,
			"DELETE FROM content_block WHERE version_id NOT IN (SELECT id FROM document_version) OR document_id NOT IN (SELECT id FROM document)",
		);
		result.versions = countAndDelete(
			db,
			"DELETE FROM document_version WHERE document_id NOT IN (SELECT id FROM document)",
		);
		result.assets = countAndDelete(
			db,
			"DELETE FROM document_asset WHERE document_id NOT IN (SELECT id FROM document)",
		);
		// 清空已被删除文档的残留任务/错误，避免状态页长期显示失败。
		result.jobs = countAndDelete(
			db,
			"DELETE FROM index_job WHERE document_id IS NOT NULL AND document_id NOT IN (SELECT id FROM document)",
		);
		result.errors = countAndDelete(
			db,
			"DELETE FROM processing_error WHERE document_id IS NOT NULL AND document_id NOT IN (SELECT id FROM document)",
		);
		// 块删除后再次清理 FTS 与向量（防止上一轮删除产生的新孤立行）。
		result.ftsRows += countAndDelete(
			db,
			"DELETE FROM content_blocks_fts WHERE block_id NOT IN (SELECT id FROM content_block)",
		);
		for (const table of vectorTables(db)) {
			result.vectorRows += countAndDelete(
				db,
				`DELETE FROM ${table} WHERE block_id NOT IN (SELECT id FROM content_block)`,
			);
		}
	})();
	return result;
}

/** 标记失败任务为已重试（保留失败历史，不删除）。 */
export function markJobsRetried(db: Database.Database, documentId: string): void {
	db.prepare(`
		UPDATE index_job SET status = 'pending', error_code = NULL, error_message = NULL, finished_at = NULL
		WHERE document_id = ? AND status = 'failed'
	`).run(documentId);
}

/**
 * 进程异常退出后 running 任务会永远卡住；启动时把它们恢复为 pending 并记一次尝试。
 * 超过 maxAttempts 的任务直接判失败，避免无限重试。
 */
export function recoverStaleJobs(db: Database.Database, maxAttempts = 3): { recovered: number; failed: number } {
	const now = new Date().toISOString();
	return db.transaction(() => {
		const running = db.prepare("SELECT id, attempt FROM index_job WHERE status = 'running'").all() as Array<{
			id: string;
			attempt: number;
		}>;
		let recovered = 0;
		let failed = 0;
		for (const job of running) {
			if (job.attempt >= maxAttempts) {
				db.prepare(
					"UPDATE index_job SET status = 'failed', error_code = 'stale', error_message = ?, finished_at = ? WHERE id = ?",
				).run("进程异常退出，任务超时", now, job.id);
				failed += 1;
			} else {
				db.prepare("UPDATE index_job SET status = 'pending', attempt = attempt + 1 WHERE id = ?").run(job.id);
				recovered += 1;
			}
		}
		return { recovered, failed };
	})();
}

export { vectorTableName, exists };
