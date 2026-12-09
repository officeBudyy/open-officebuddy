import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { PARSER_VERSION, type PolicyMetadata } from "../domain/types.js";

export interface VersionResolution {
	id: string;
	versionNo: number;
	created: boolean;
	previousVersionId?: string;
}

export function contentHashOf(parts: readonly string[]): string {
	return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

function deterministicId(prefix: string, hash: string): string {
	return `${prefix}-${createHash("sha256").update(`${prefix}:${hash}`).digest("hex").slice(0, 32)}`;
}

/** ISO / 中文日期 → yyyy-mm-dd，抽不到时返回 undefined。 */
function normalizeDate(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const match = raw.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/);
	if (!match) return undefined;
	const [, y, m, d] = match;
	return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/**
 * 从政策正文抽取候选元数据。规则只做候选：人工确认字段可由调用方覆盖，
 * 无法确认的字段保持为空，避免把猜测当作事实返回给问答层。
 */
export function extractPolicyMetadata(body: string): PolicyMetadata {
	const result: PolicyMetadata = {};
	const revision = body.match(/(?:版本号|修订版本|版本)\s*[:：]?\s*([Vv]?\d+(?:\.\d+)*)/);
	if (revision) result.revisionLabel = revision[1];
	const published = body.match(/(?:发布日期|发布时间|签发日期|发布于)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})/);
	if (published) result.publishedAt = normalizeDate(published[1]);
	const effective = body.match(
		/(?:生效日期|施行日期|自)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})(?:\s*日起?(?:施行|生效|执行)?)?/,
	);
	if (effective) result.effectiveFrom = normalizeDate(effective[1]);
	const until = body.match(/(?:有效期至|失效日期|截止日期)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})/);
	if (until) result.effectiveTo = normalizeDate(until[1]);
	if (/\b(?:废止|撤销|失效)\b/.test(body)) result.changeSummary = "文档中提及废止/撤销/失效";
	return result;
}

/**
 * 内容哈希相同 → 复用原版本；不同 → 新建版本并把旧 active 版本标记为 superseded。
 * 所有写入都在调用方事务中完成，重复运行不会生成重复版本。
 */
export function resolveVersion(
	db: Database.Database,
	params: {
		documentId: string;
		contentHash: string;
		sourceHash: string;
		now: string;
		metadata?: PolicyMetadata;
		previousActiveVersionId?: string;
	},
): VersionResolution {
	const { documentId, contentHash, sourceHash, now, metadata } = params;
	const existing = db
		.prepare("SELECT id, version_no FROM document_version WHERE document_id = ? AND content_hash = ?")
		.get(documentId, contentHash) as { id: string; version_no: number } | undefined;
	if (existing) {
		return {
			id: existing.id,
			versionNo: existing.version_no,
			created: false,
			previousVersionId: params.previousActiveVersionId,
		};
	}

	const row = db
		.prepare("SELECT COALESCE(MAX(version_no), 0) AS max_no FROM document_version WHERE document_id = ?")
		.get(documentId) as { max_no: number };
	const versionNo = row.max_no + 1;
	const id = deterministicId("ver", `${documentId}:${versionNo}:${contentHash}`);
	const previous = params.previousActiveVersionId;
	db.prepare(`
		INSERT INTO document_version (
			id, document_id, version_no, source_hash, content_hash, parser_version, embedding_model,
			revision_label, published_at, effective_from, effective_to, status,
			supersedes_version_id, change_summary, approval_state, created_at
		) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
	`).run(
		id,
		documentId,
		versionNo,
		sourceHash,
		contentHash,
		PARSER_VERSION,
		metadata?.revisionLabel ?? null,
		metadata?.publishedAt ?? null,
		metadata?.effectiveFrom ?? null,
		metadata?.effectiveTo ?? null,
		previous ?? metadata?.supersedesVersionId ?? null,
		metadata?.changeSummary ?? null,
		metadata?.approvalState ?? "confirmed",
		now,
	);
	if (previous) {
		db.prepare("UPDATE document_version SET status = 'superseded' WHERE id = ?").run(previous);
	}
	return { id, versionNo, created: true, previousVersionId: previous };
}

/** 有效期与撤销状态同步；updated_at 不代表政策生效时间，不能混用。 */
export function refreshVersionStatuses(db: Database.Database, now: string): number {
	const expired = db
		.prepare(
			"UPDATE document_version SET status = 'expired' WHERE status = 'active' AND effective_to IS NOT NULL AND effective_to < ?",
		)
		.run(now.slice(0, 10));
	const revoked = db
		.prepare(
			"UPDATE document_version SET status = 'revoked' WHERE approval_state = 'revoked' AND status <> 'revoked'",
		)
		.run();
	return expired.changes + revoked.changes;
}

/** 记录物理文件来源；同一逻辑文档可有多个来源，只有一个权威来源。 */
export function upsertDocumentAsset(
	db: Database.Database,
	params: {
		documentId: string;
		sourcePath: string;
		sourceHash: string;
		sourceType: string;
		authoritative: boolean;
		now: string;
	},
): void {
	const id = deterministicId("asset", `${params.documentId}:${params.sourcePath}`);
	db.prepare(`
		INSERT INTO document_asset (id, document_id, source_path, source_hash, source_type, authoritative, first_seen_at, last_seen_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(document_id, source_path) DO UPDATE SET
			source_hash = excluded.source_hash,
			source_type = excluded.source_type,
			authoritative = excluded.authoritative,
			last_seen_at = excluded.last_seen_at
	`).run(
		id,
		params.documentId,
		params.sourcePath,
		params.sourceHash,
		params.sourceType,
		params.authoritative ? 1 : 0,
		params.now,
		params.now,
	);
}

/** 记录版本关系（supersedes / amends / supplements / interprets / revokes / references / duplicate_candidate）。 */
export function upsertDocumentRelation(
	db: Database.Database,
	params: { fromVersionId: string; toVersionId: string; relationType: string; note?: string; now: string },
): void {
	if (params.fromVersionId === params.toVersionId) return;
	db.prepare(`
		INSERT INTO document_relation (id, from_version_id, to_version_id, relation_type, note, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(from_version_id, to_version_id, relation_type) DO NOTHING
	`).run(randomUUID(), params.fromVersionId, params.toVersionId, params.relationType, params.note ?? null, params.now);
}
