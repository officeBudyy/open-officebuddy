import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { KnowledgeIndexDatabase } from "../db/connection.js";
import type { PolicyMetadata } from "../domain/types.js";
import {
	DEFAULT_KNOWLEDGE_BASE_ID,
	type IndexSyncInput,
	type IndexSyncIssue,
	type IndexSyncResult,
} from "../domain/types.js";
import {
	contentHashOf,
	extractPolicyMetadata,
	refreshVersionStatuses,
	resolveVersion,
	upsertDocumentAsset,
	upsertDocumentRelation,
} from "../versioning/version-service.js";
import { writeVersionBlocks } from "./chunk-indexer.js";
import { chunkDocument } from "./chunker.js";
import { ensureEmbeddingModel, writeEmbeddings } from "./embedding-indexer.js";

interface PendingEmbedding {
	documentId: string;
	blockId: string;
	content: string;
	contentHash: string;
}

interface SyncOutcome {
	result: IndexSyncResult;
	pending: PendingEmbedding[];
}

function recordIssue(db: Database.Database, issue: IndexSyncIssue, now: string): void {
	db.prepare(`
		INSERT INTO processing_error (id, document_id, block_id, stage, error_message, retryable, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`).run(
		randomUUID(),
		issue.documentId ?? null,
		issue.blockId ?? null,
		issue.stage,
		issue.message,
		issue.retryable ? 1 : 0,
		now,
	);
}

const METADATA_COLUMNS: Record<keyof PolicyMetadata, string> = {
	revisionLabel: "revision_label",
	publishedAt: "published_at",
	effectiveFrom: "effective_from",
	effectiveTo: "effective_to",
	status: "status",
	approvalState: "approval_state",
	changeSummary: "change_summary",
	supersedesVersionId: "supersedes_version_id",
};

/** 内容未变但 sidecar 政策字段变化时原地更新版本元数据；返回是否发生更新。 */
function updateVersionMetadata(
	db: Database.Database,
	versionId: string,
	metadata: PolicyMetadata | undefined,
): boolean {
	if (!versionId || !metadata) return false;
	const current = db.prepare("SELECT * FROM document_version WHERE id = ?").get(versionId) as
		| Record<string, unknown>
		| undefined;
	if (!current) return false;
	const sets: string[] = [];
	const values: unknown[] = [];
	for (const [key, column] of Object.entries(METADATA_COLUMNS)) {
		const value = metadata[key as keyof PolicyMetadata];
		if (value === undefined) continue;
		if (current[column] !== value) {
			sets.push(`${column} = ?`);
			values.push(value);
		}
	}
	if (sets.length === 0) return false;
	values.push(versionId);
	db.prepare(`UPDATE document_version SET ${sets.join(", ")} WHERE id = ?`).run(...values);
	return true;
}

function indexPagesSync(db: Database.Database, input: IndexSyncInput, now: string): SyncOutcome {
	const knowledgeBaseId = input.knowledgeBaseId ?? DEFAULT_KNOWLEDGE_BASE_ID;
	const result: IndexSyncResult = {
		knowledgeBaseId,
		documents: 0,
		newVersions: 0,
		blocks: 0,
		reusedBlocks: 0,
		crossVersionReusedBlocks: 0,
		embeddings: 0,
		moved: 0,
		deleted: 0,
		unchanged: 0,
		metadataUpdated: 0,
		issues: [],
		degraded: [],
	};
	const pending: PendingEmbedding[] = [];

	db.prepare(`
		INSERT INTO knowledge_base (id, name, root_path, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET root_path = excluded.root_path, updated_at = excluded.updated_at
	`).run(knowledgeBaseId, knowledgeBaseId, input.root, now, now);

	const existing = new Map(
		(
			db.prepare("SELECT id, source_path, source_hash, status, current_version_id FROM document").all() as Array<{
				id: string;
				source_path: string;
				source_hash: string;
				status: string;
				current_version_id: string;
			}>
		).map((row) => [row.id, row]),
	);
	const currentHashes = new Map(
		(
			db.prepare("SELECT id, content_hash FROM document_version").all() as Array<{
				id: string;
				content_hash: string;
			}>
		).map((row) => [row.id, row.content_hash]),
	);
	const rawByPath = new Map((input.raws ?? []).map((raw) => [raw.source_path, raw]));
	const hashToDocument = new Map<string, string>();
	const versionByDocument = new Map<string, string>();
	const seen = new Set<string>();

	const upsertDocument = db.prepare(`
		INSERT INTO document (
			id, knowledge_base_id, source_uri, source_path, source_type, title,
			current_version_id, source_hash, status, created_at, updated_at, deleted_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL)
		ON CONFLICT(id) DO UPDATE SET
			source_uri = excluded.source_uri,
			source_path = excluded.source_path,
			source_type = excluded.source_type,
			title = excluded.title,
			current_version_id = excluded.current_version_id,
			source_hash = excluded.source_hash,
			status = 'active',
			updated_at = excluded.updated_at,
			deleted_at = NULL
	`);
	const startJob = db.prepare(`
		INSERT INTO index_job (id, document_id, version_id, job_type, status, attempt, started_at, created_at)
		VALUES (?, ?, ?, 'index_document', 'running', 1, ?, ?)
	`);
	const finishJob = db.prepare(`
		UPDATE index_job SET status = ?, finished_at = ?, error_code = ?, error_message = ? WHERE id = ?
	`);

	for (const page of input.pages) {
		const fm = page.frontmatter;
		if (!fm?.id || !fm.source_path) {
			const issue: IndexSyncIssue = { stage: "failed", message: "wiki 页缺少 id 或 source_path", retryable: false };
			result.issues.push(issue);
			recordIssue(db, issue, now);
			continue;
		}
		seen.add(fm.id);
		const jobId = randomUUID();
		startJob.run(jobId, fm.id, null, now, now);
		try {
			const contentHash = contentHashOf([fm.title, fm.summary, fm.tags.join(","), page.body]);
			const previous = existing.get(fm.id);
			const previousHash = previous?.current_version_id ? currentHashes.get(previous.current_version_id) : undefined;
			const pathChanged = Boolean(previous && previous.source_path !== fm.source_path);

			const metadata = input.policyMetadata?.[fm.id] ?? extractPolicyMetadata(page.body);

			if (previous && previousHash === contentHash && previous.source_hash === fm.source_hash) {
				if (pathChanged) {
					db.prepare("UPDATE document SET source_path = ?, updated_at = ? WHERE id = ?").run(
						fm.source_path,
						now,
						fm.id,
					);
					result.moved += 1;
				} else {
					result.unchanged += 1;
				}
				// sidecar 元数据变化不产生新版本，只原地更新当前版本的政策字段。
				const updated = updateVersionMetadata(db, previous.current_version_id, metadata);
				if (updated) result.metadataUpdated = (result.metadataUpdated ?? 0) + 1;
				versionByDocument.set(fm.id, previous.current_version_id);
				finishJob.run("skipped", now, null, null, jobId);
				continue;
			}

			const version = resolveVersion(db, {
				documentId: fm.id,
				contentHash,
				sourceHash: fm.source_hash,
				now,
				metadata,
				previousActiveVersionId: previous?.current_version_id ?? undefined,
			});
			if (version.created) {
				const chunks = chunkDocument(page.body, {
					maxChars: 1200,
					sourcePath: fm.source_path,
					title: fm.title,
				});
				const written = writeVersionBlocks(db, {
					documentId: fm.id,
					versionId: version.id,
					title: fm.title,
					tags: fm.tags,
					sourcePath: fm.source_path,
					chunks,
					now,
				});
				result.blocks += written.blocks;
				result.reusedBlocks += written.reused;
				result.crossVersionReusedBlocks = (result.crossVersionReusedBlocks ?? 0) + written.crossVersionReused;
				if (chunks.length === 0) {
					const issue: IndexSyncIssue = {
						stage: "chunked",
						documentId: fm.id,
						message: "文档正文为空，没有可索引内容块",
						retryable: false,
					};
					result.issues.push(issue);
				}
				if (!input.ftsOnly) {
					for (const { id } of written.newChunks) {
						const block = db
							.prepare("SELECT id, content, content_hash FROM content_block WHERE id = ?")
							.get(id) as { id: string; content: string; content_hash: string };
						pending.push({
							documentId: fm.id,
							blockId: block.id,
							content: block.content,
							contentHash: block.content_hash,
						});
					}
				}
				result.newVersions += 1;
			}
			upsertDocument.run(
				fm.id,
				knowledgeBaseId,
				`kb://${knowledgeBaseId}/${fm.source_path}`,
				fm.source_path,
				fm.source || "unknown",
				fm.title,
				version.id,
				fm.source_hash,
				now,
				now,
			);
			versionByDocument.set(fm.id, version.id);
			result.documents += 1;

			const raw = rawByPath.get(fm.source_path);
			upsertDocumentAsset(db, {
				documentId: fm.id,
				sourcePath: raw?.source_path ?? fm.source_path,
				sourceHash: raw?.source_hash ?? fm.source_hash,
				sourceType: raw?.source ? "raw" : fm.source || "wiki",
				authoritative: true,
				now,
			});
			if (raw) {
				const duplicateOf = hashToDocument.get(raw.source_hash);
				if (duplicateOf && duplicateOf !== fm.id) {
					const from = versionByDocument.get(duplicateOf);
					const to = version.id;
					if (from && to) {
						upsertDocumentRelation(db, {
							fromVersionId: from,
							toVersionId: to,
							relationType: "duplicate_candidate",
							note: "内容哈希相同但属于不同逻辑文档，需人工确认",
							now,
						});
					}
					const issue: IndexSyncIssue = {
						stage: "duplicate_candidate",
						documentId: fm.id,
						message: `与文档 ${duplicateOf} 内容完全相同，需人工确认是否同一逻辑文档`,
						retryable: false,
					};
					result.issues.push(issue);
					recordIssue(db, issue, now);
				} else {
					hashToDocument.set(raw.source_hash, fm.id);
				}
			}
			finishJob.run("completed", now, null, null, jobId);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const issue: IndexSyncIssue = { stage: "failed", documentId: fm.id, message, retryable: true };
			result.issues.push(issue);
			recordIssue(db, issue, now);
			finishJob.run("failed", now, "INDEX_DOCUMENT_FAILED", message, jobId);
		}
	}

	for (const [id, doc] of existing) {
		if (seen.has(id) || doc.status === "deleted") continue;
		db.prepare("UPDATE document SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?").run(
			now,
			now,
			id,
		);
		result.deleted += 1;
	}
	refreshVersionStatuses(db, now);
	return { result, pending };
}

/**
 * 知识库索引同步入口：wiki 页是事实来源，文件系统只在同步前扫描；
 * 同步本身事务化、幂等，失败文档单独记账，不影响其他文档。
 */
export async function syncKnowledgeIndex(
	input: IndexSyncInput,
	openIndex: () => Promise<KnowledgeIndexDatabase>,
): Promise<IndexSyncResult> {
	const index = await openIndex();
	const now = input.now ?? new Date().toISOString();
	const jobId = randomUUID();
	try {
		if (!index.fts5) {
			throw new Error("当前 SQLite 构建未启用 FTS5，知识库索引不可用");
		}
		index.db
			.prepare(`
			INSERT INTO index_job (id, job_type, status, attempt, started_at, created_at)
			VALUES (?, 'index_round', 'running', 1, ?, ?)
		`)
			.run(jobId, now, now);
		const { result, pending } = index.db.transaction(() => indexPagesSync(index.db, input, now))();
		// 有 provider 就立即登记/切换 active model：模型或维度切换后，即使本轮没有新增块，
		// active_model_id 也会指向新模型，让向量覆盖率立刻反映「历史块待回填」。
		let dimensionChanged = false;
		if (input.embeddingProvider && !input.ftsOnly) {
			dimensionChanged = ensureEmbeddingModel(index.db, input.embeddingProvider, now).dimensionChanged;
		}
		if (input.embeddingProvider && pending.length > 0 && !input.ftsOnly) {
			try {
				result.embeddings = await writeEmbeddings(
					index,
					input.embeddingProvider,
					pending.map((item) => ({ id: item.blockId, content: item.content, contentHash: item.contentHash })),
				);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const issue: IndexSyncIssue = {
					stage: "embedding_pending",
					message: `embedding 失败，FTS5 索引已保留: ${message}`,
					retryable: true,
				};
				result.issues.push(issue);
				result.degraded.push("vector");
				recordIssue(index.db, issue, now);
			}
		}
		if (!index.vector && input.embeddingProvider && !input.ftsOnly) {
			result.degraded.push("sqlite-vec 不可用，已退化为 FTS5 关键词检索");
		}
		if (dimensionChanged) {
			result.degraded.push("embedding 模型维度已变化，历史块向量已清空，可通过「回填向量」重建");
		}
		const failed = result.issues.filter((i) => i.stage === "failed").length;
		index.db
			.prepare("UPDATE index_job SET status = ?, finished_at = ?, error_message = ? WHERE id = ?")
			.run(
				failed > 0 ? "partial" : "completed",
				new Date().toISOString(),
				failed ? `${failed} 个文档索引失败` : null,
				jobId,
			);
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		index.db
			.prepare("UPDATE index_job SET status = 'failed', finished_at = ?, error_message = ? WHERE id = ?")
			.run(new Date().toISOString(), message, jobId);
		throw error;
	} finally {
		index.close();
	}
}
