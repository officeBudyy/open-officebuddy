import type Database from "better-sqlite3";
import type { KnowledgeIndexDatabase } from "../db/connection.js";
import { openKnowledgeIndex } from "../db/connection.js";
import type { KnowledgeSearchHit, KnowledgeSearchInput } from "../domain/types.js";
import { lexicalSearch } from "./lexical-search.js";
import { reciprocalRankFusion } from "./ranking.js";
import { vectorSearch } from "./vector-search.js";

/** 问题里出现年份/“当时”时自动切到历史时点检索，避免用现行政策回答历史问题。 */
export function resolvePolicyWindow(input: KnowledgeSearchInput): KnowledgeSearchInput {
	if (input.policyMode) return input;
	if (!/(?:当时|当时规定|那年|之前|历史)/.test(input.query)) return input;
	const year = input.query.match(/((?:19|20)\d{2})\s*年?/);
	if (!year) return input;
	return { ...input, policyMode: "as-of", asOf: `${year[1]}-12-31` };
}

interface HydratedRow {
	id: string;
	documentId: string;
	versionId: string;
	title: string;
	content: string;
	headingPath: string;
	sourcePath: string;
	sourceLocator: string;
	ordinal: number;
	tags: string;
	revisionLabel: string;
	versionStatus: string;
	effectiveFrom: string;
	effectiveTo: string;
	updatedAt: string;
}

function hydrate(db: Database.Database, blockIds: readonly string[]): Map<string, HydratedRow> {
	if (blockIds.length === 0) return new Map();
	const placeholders = blockIds.map(() => "?").join(",");
	const rows = db
		.prepare(`
			SELECT b.id, b.document_id AS documentId, b.version_id AS versionId,
				d.title, b.content, COALESCE(b.heading_path, '') AS headingPath,
				d.source_path AS sourcePath, COALESCE(b.source_locator, '') AS sourceLocator,
				b.ordinal, COALESCE(fts.tags, '') AS tags,
				COALESCE(v.revision_label, '') AS revisionLabel, v.status AS versionStatus,
				COALESCE(v.effective_from, '') AS effectiveFrom, COALESCE(v.effective_to, '') AS effectiveTo,
				d.updated_at AS updatedAt
			FROM content_block b
			JOIN document d ON d.id = b.document_id
			JOIN document_version v ON v.id = b.version_id
			LEFT JOIN content_blocks_fts fts ON fts.block_id = b.id
			WHERE b.id IN (${placeholders})
		`)
		.all(...blockIds) as HydratedRow[];
	return new Map(rows.map((row) => [row.id, row]));
}

/** 相邻块合并：同一文档/版本的连续块合并为一个上下文，避免回答被切成碎片。 */
function mergeAdjacent(hits: KnowledgeSearchHit[]): KnowledgeSearchHit[] {
	const sorted = [...hits].sort(
		(a, b) =>
			a.documentId.localeCompare(b.documentId) ||
			a.versionId.localeCompare(b.versionId) ||
			b.finalScore - a.finalScore,
	);
	const merged: KnowledgeSearchHit[] = [];
	const ordinals = new Map(hits.map((hit) => [hit.blockId, hitOrOrdinal(hit)]));
	for (const hit of sorted) {
		const previous = merged[merged.length - 1];
		if (
			previous &&
			previous.documentId === hit.documentId &&
			previous.versionId === hit.versionId &&
			ordinals.get(hit.blockId) === (ordinals.get(previous.blockId) ?? -2) + 1
		) {
			previous.content = `${previous.content}\n\n${hit.content}`;
			previous.finalScore = Math.max(previous.finalScore, hit.finalScore);
			continue;
		}
		merged.push({ ...hit });
	}
	return merged.sort((a, b) => b.finalScore - a.finalScore);
}

// chunker 写入的 block id 含序号，用于相邻判断；这里直接从 id 解析。
function hitOrOrdinal(hit: KnowledgeSearchHit): number {
	const match = hit.blockId.match(/-b(\d{4})-/);
	return match ? Number(match[1]) : -1;
}

/**
 * 统一检索入口：FTS5 + sqlite-vec 双路召回，RRF 融合，返回带引用定位的内容块。
 * 任一数据源不可用时自动退化为其余路径；全部不可用时返回空数组。
 */
export async function searchKnowledge(input: KnowledgeSearchInput): Promise<KnowledgeSearchHit[]> {
	const resolved = resolvePolicyWindow(input);
	let index: KnowledgeIndexDatabase;
	try {
		index = await openKnowledgeIndex(input.root, { readOnly: true, enableVector: !input.ftsOnly });
	} catch {
		return [];
	}
	try {
		const mode = resolved.mode ?? "hybrid";
		const limit = Math.max(1, resolved.topK ?? 8);
		const lexical = mode === "semantic" ? [] : lexicalSearch(index.db, resolved, Math.max(30, limit * 3));
		const vector =
			mode === "keyword" || !resolved.embeddingProvider
				? []
				: await vectorSearch(index, resolved, resolved.embeddingProvider, Math.max(30, limit * 3));
		if (lexical.length === 0 && vector.length === 0) return [];

		const fused = reciprocalRankFusion(lexical, vector);
		const rows = hydrate(index.db, [...fused.keys()]);
		const versionFilter = resolved.versionIds ? new Set(resolved.versionIds) : undefined;
		const hits: KnowledgeSearchHit[] = [];
		for (const [blockId, score] of fused) {
			const row = rows.get(blockId);
			if (!row) continue;
			if (versionFilter && !versionFilter.has(row.versionId)) continue;
			hits.push({
				blockId,
				documentId: row.documentId,
				versionId: row.versionId,
				title: row.title,
				content: row.content,
				headingPath: row.headingPath || undefined,
				sourcePath: row.sourcePath,
				sourceLocator: row.sourceLocator || undefined,
				tags: row.tags ? row.tags.split(" ").filter(Boolean) : [],
				revisionLabel: row.revisionLabel || undefined,
				versionStatus: row.versionStatus,
				effectiveFrom: row.effectiveFrom || undefined,
				effectiveTo: row.effectiveTo || undefined,
				updatedAt: row.updatedAt,
				lexicalScore: score.lexicalScore,
				vectorScore: score.vectorScore,
				finalScore: mode === "keyword" ? (score.lexicalScore ?? 0) : score.finalScore,
			});
		}
		return mergeAdjacent(hits).slice(0, limit);
	} finally {
		index.close();
	}
}
