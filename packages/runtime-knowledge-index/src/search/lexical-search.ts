import type Database from "better-sqlite3";
import type { KnowledgeSearchInput } from "../domain/types.js";
import { escapeFtsTerm } from "../ingest/chunk-indexer.js";

const CJK = /\p{Script=Han}/u;

function bigrams(run: string): string[] {
	const chars = [...run];
	const result: string[] = [];
	for (let i = 0; i < chars.length - 1 && result.length < 24; i += 1) {
		const pair = chars[i] + chars[i + 1];
		if (!result.includes(pair)) result.push(pair);
	}
	if (result.length === 0) result.push(run);
	return result;
}

/**
 * FTS5 MATCH 表达式。中文用 bigram OR 补强 unicode61 的分词缺口，
 * 所有用户输入都经过引号转义，查询串不会注入 FTS 语法。
 */
export function buildFtsQuery(query: string): string {
	const cleaned = query.replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
	if (!cleaned) return "";
	const clauses: string[] = [];
	for (const token of cleaned.split(/\s+/).filter(Boolean)) {
		const runs = token.match(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu) ?? [];
		const parts: string[] = [];
		for (const run of runs) {
			if (CJK.test(run)) {
				if ([...run].length <= 2) {
					parts.push(escapeFtsTerm(run));
				} else {
					parts.push(`(${bigrams(run).map(escapeFtsTerm).join(" OR ")})`);
				}
			} else {
				parts.push(escapeFtsTerm(run));
			}
		}
		if (parts.length) clauses.push(parts.length === 1 ? parts[0] : `(${parts.join(" AND ")})`);
	}
	return clauses.join(" AND ");
}

export interface SearchCandidate {
	blockId: string;
	score: number;
}

export function filterSql(
	input: Pick<KnowledgeSearchInput, "filters" | "policyMode" | "asOf" | "now">,
	side: "fts" | "vec",
): { sql: string; params: unknown[] } {
	const allowedVersions =
		input.policyMode === "as-of"
			? "v.status IN ('active', 'superseded', 'expired')"
			: input.policyMode === "compare" || input.policyMode === "all"
				? "1 = 1"
				: "v.status IN ('active', 'superseded')";
	const parts: string[] = ["d.status = 'active'", allowedVersions];
	const params: unknown[] = [];
	if (input.filters?.documentIds?.length) {
		parts.push(`b.document_id IN (${input.filters.documentIds.map(() => "?").join(",")})`);
		params.push(...input.filters.documentIds);
	}
	if (input.filters?.sourceTypes?.length) {
		parts.push(`d.source_type IN (${input.filters.sourceTypes.map(() => "?").join(",")})`);
		params.push(...input.filters.sourceTypes);
	}
	if (input.filters?.tags?.length) {
		if (side === "fts") {
			parts.push(`fts.tags LIKE '%' || ? || '%'`);
		} else {
			parts.push(
				`EXISTS (SELECT 1 FROM content_blocks_fts fts WHERE fts.block_id = b.id AND fts.tags LIKE '%' || ? || '%')`,
			);
		}
		params.push(...input.filters.tags);
	}
	if (input.filters?.updatedAfter) {
		parts.push("d.updated_at >= ?");
		params.push(input.filters.updatedAfter);
	}
	if (input.policyMode === "current" || input.policyMode === undefined) {
		const today = (input.now ?? new Date().toISOString()).slice(0, 10);
		parts.push("v.status = 'active'");
		parts.push("(v.effective_from IS NULL OR v.effective_from <= ?)");
		parts.push("(v.effective_to IS NULL OR v.effective_to >= ?)");
		params.push(today, today);
	}
	if (input.policyMode === "as-of") {
		const asOf = (input.asOf ?? input.now ?? new Date().toISOString()).slice(0, 10);
		parts.push("(v.effective_from IS NULL OR v.effective_from <= ?)");
		parts.push("(v.effective_to IS NULL OR v.effective_to >= ?)");
		params.push(asOf, asOf);
	}
	return { sql: parts.map((part) => `AND ${part}`).join(" "), params };
}

/** FTS5 关键词召回，返回 bm25 转正分数（越大越相关）。 */
export function lexicalSearch(db: Database.Database, input: KnowledgeSearchInput, limit = 30): SearchCandidate[] {
	const match = buildFtsQuery(input.query);
	if (!match) return [];
	const { sql, params } = filterSql(input, "fts");
	const statement = db.prepare(`
		SELECT fts.block_id AS blockId, -bm25(
			content_blocks_fts, 0.0, 0.0, 0.0, 3.0, 1.5, 1.0, 0.5, 0.8, 0.6
		) AS score
		FROM content_blocks_fts fts
		JOIN content_block b ON b.id = fts.block_id
		JOIN document d ON d.id = b.document_id
		JOIN document_version v ON v.id = b.version_id
		WHERE content_blocks_fts MATCH ? ${sql}
		ORDER BY score DESC
		LIMIT ?
	`);
	return statement.all(match, ...params, limit) as SearchCandidate[];
}
