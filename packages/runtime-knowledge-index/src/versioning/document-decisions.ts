/**
 * 文档去重与政策版本生命周期的人工决策。
 *
 * 自动检测只产生候选，不擅自合并；所有状态变更都在事务内写入 document_decision，
 * 让 UI 能列出待确认项、处理状态与版本关系链。
 */
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { upsertDocumentRelation } from "./version-service.js";

export type DecisionKind = "duplicate" | "version";
export type DuplicateResolution = "merge" | "independent" | "copy";
export type VersionStatus = "draft" | "pending_review" | "active" | "superseded" | "expired" | "revoked";

export interface DuplicateCandidate {
	documentId: string;
	relatedDocumentId: string;
	title: string;
	relatedTitle: string;
	sourcePath: string;
	relatedSourcePath: string;
	decision: string;
	note?: string;
}

export interface VersionRelation {
	versionId: string;
	relatedVersionId: string;
	relationType: string;
	note?: string;
	createdAt: string;
}

export interface VersionDiff {
	added: string[];
	removed: string[];
	modified: Array<{ heading: string; before: string; after: string }>;
}

const DECIDED = new Set(["merge", "independent", "copy", "confirmed"]);

function recordDecision(
	db: Database.Database,
	kind: DecisionKind,
	subjectId: string,
	relatedId: string | null,
	decision: string,
	note: string | undefined,
	now: string,
): void {
	db.prepare(`
		INSERT INTO document_decision (id, kind, subject_id, related_id, decision, note, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(kind, subject_id, related_id) DO UPDATE SET
			decision = excluded.decision, note = excluded.note, updated_at = excluded.updated_at
	`).run(randomUUID(), kind, subjectId, relatedId, decision, note ?? null, now, now);
}

/** duplicate_candidate 关系 + 未决 processing_error → 可处理的重复候选列表。 */
export function listDuplicateCandidates(db: Database.Database): DuplicateCandidate[] {
	const rows = db
		.prepare(`
			SELECT d.document_id AS documentId, d.related_document_id AS relatedDocumentId,
			       a.title, b.title AS relatedTitle,
			       a.source_path AS sourcePath, b.source_path AS relatedSourcePath,
			       COALESCE(dec.decision, 'pending') AS decision, dec.note
			FROM (
				SELECT r.from_version_id, r.to_version_id,
				       v1.document_id AS document_id, v2.document_id AS related_document_id
				FROM document_relation r
				JOIN document_version v1 ON v1.id = r.from_version_id
				JOIN document_version v2 ON v2.id = r.to_version_id
				WHERE r.relation_type = 'duplicate_candidate'
			) d
			JOIN document a ON a.id = d.document_id
			JOIN document b ON b.id = d.related_document_id
			LEFT JOIN document_decision dec ON dec.kind = 'duplicate'
			  AND dec.subject_id = d.document_id AND dec.related_id = d.related_document_id
		`)
		.all() as DuplicateCandidate[];
	return rows;
}

/** 用户确认重复关系：merge 建立 supersedes 关系并保留一个权威来源；其余只记状态。 */
export function resolveDuplicateCandidate(
	db: Database.Database,
	params: {
		documentId: string;
		relatedDocumentId: string;
		resolution: DuplicateResolution;
		note?: string;
		now: string;
	},
): void {
	const { documentId, relatedDocumentId, resolution, note, now } = params;
	if (!DECIDED.has(resolution)) throw new Error(`未知的重复处理方式: ${resolution}`);
	db.transaction(() => {
		recordDecision(db, "duplicate", documentId, relatedDocumentId, resolution, note, now);
		if (resolution === "merge") {
			const from = db
				.prepare("SELECT id FROM document_version WHERE document_id = ? ORDER BY version_no DESC LIMIT 1")
				.get(relatedDocumentId) as { id: string } | undefined;
			const to = db
				.prepare("SELECT id FROM document_version WHERE document_id = ? ORDER BY version_no DESC LIMIT 1")
				.get(documentId) as { id: string } | undefined;
			if (from && to) {
				upsertDocumentRelation(db, {
					fromVersionId: from.id,
					toVersionId: to.id,
					relationType: "supersedes",
					note: note ?? "重复候选合并：保留当前文档为权威来源",
					now,
				});
				db.prepare("UPDATE document SET status = 'deleted' WHERE id = ?").run(relatedDocumentId);
				db.prepare("UPDATE document_asset SET authoritative = 1 WHERE document_id = ?").run(documentId);
			}
		}
		if (resolution === "copy") {
			db.prepare("UPDATE document_asset SET authoritative = 0 WHERE document_id = ?").run(relatedDocumentId);
		}
	})();
}

/** 确认版本状态；不允许直接把 draft/pending_review 用于当前检索。 */
export function confirmVersionStatus(
	db: Database.Database,
	params: { versionId: string; status: VersionStatus; note?: string; now: string },
): void {
	if (!["draft", "pending_review", "active", "superseded", "expired", "revoked"].includes(params.status)) {
		throw new Error(`未知的版本状态: ${params.status}`);
	}
	db.transaction(() => {
		db.prepare("UPDATE document_version SET status = ? WHERE id = ?").run(params.status, params.versionId);
		recordDecision(db, "version", params.versionId, null, `confirmed:${params.status}`, params.note, params.now);
	})();
}

/** 恢复历史版本为当前：旧 active 变 superseded，目标版本变 active。 */
export function restoreVersion(db: Database.Database, params: { versionId: string; note?: string; now: string }): void {
	db.transaction(() => {
		const target = db.prepare("SELECT document_id FROM document_version WHERE id = ?").get(params.versionId) as
			| { document_id: string }
			| undefined;
		if (!target) throw new Error(`版本 ${params.versionId} 不存在`);
		db.prepare("UPDATE document_version SET status = 'superseded' WHERE document_id = ? AND status = 'active'").run(
			target.document_id,
		);
		db.prepare("UPDATE document_version SET status = 'active' WHERE id = ?").run(params.versionId);
		recordDecision(db, "version", params.versionId, null, "restored", params.note, params.now);
	})();
}

export function listVersionRelations(db: Database.Database, documentId: string): VersionRelation[] {
	return db
		.prepare(`
			SELECT r.from_version_id AS versionId, r.to_version_id AS relatedVersionId,
			       r.relation_type AS relationType, r.note, r.created_at AS createdAt
			FROM document_relation r
			JOIN document_version v ON v.id = r.from_version_id OR v.id = r.to_version_id
			WHERE v.document_id = ?
			ORDER BY r.created_at DESC
		`)
		.all(documentId) as VersionRelation[];
}

function clauseMap(db: Database.Database, versionId: string): Map<string, string> {
	const rows = db
		.prepare("SELECT heading_path, content FROM content_block WHERE version_id = ? ORDER BY ordinal")
		.all(versionId) as Array<{ heading_path: string | null; content: string }>;
	const map = new Map<string, string[]>();
	for (const row of rows) {
		const heading = row.heading_path || "正文";
		map.set(heading, [...(map.get(heading) ?? []), row.content]);
	}
	return new Map([...map].map(([heading, parts]) => [heading, parts.join("\n")]));
}

/** 条款级 compare：按标题路径匹配新增、删除与修改条款。 */
export function compareVersions(db: Database.Database, fromVersionId: string, toVersionId: string): VersionDiff {
	const before = clauseMap(db, fromVersionId);
	const after = clauseMap(db, toVersionId);
	const added: string[] = [];
	const removed: string[] = [];
	const modified: VersionDiff["modified"] = [];
	for (const [heading, text] of after) {
		const previous = before.get(heading);
		if (previous == null) added.push(heading);
		else if (previous !== text) modified.push({ heading, before: previous, after: text });
	}
	for (const heading of before.keys()) if (!after.has(heading)) removed.push(heading);
	return { added, removed, modified };
}

/** 列出文档的版本与确认状态，供 UI 浏览历史。 */
export function listDocumentVersions(
	db: Database.Database,
	documentId: string,
): Array<{
	id: string;
	versionNo: number;
	status: string;
	revisionLabel?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
}> {
	return db
		.prepare(`
			SELECT id, version_no AS versionNo, status, revision_label AS revisionLabel,
			       effective_from AS effectiveFrom, effective_to AS effectiveTo
			FROM document_version WHERE document_id = ? ORDER BY version_no DESC
		`)
		.all(documentId) as Array<{
		id: string;
		versionNo: number;
		status: string;
		revisionLabel?: string;
		effectiveFrom?: string;
		effectiveTo?: string;
	}>;
}

export function pendingDecisionCount(db: Database.Database): number {
	return Number(
		(db.prepare("SELECT COUNT(*) AS n FROM document_decision WHERE decision = 'pending'").get() as { n: number }).n,
	);
}
