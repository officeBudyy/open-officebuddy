import type { KnowledgeIndexDatabase } from "../db/connection.js";
import type { EmbeddingProvider, KnowledgeSearchInput } from "../domain/types.js";
import { activeModelId, vectorTableName } from "../ingest/embedding-indexer.js";
import type { SearchCandidate } from "./lexical-search.js";
import { filterSql } from "./lexical-search.js";

export { filterSql };

/** sqlite-vec TopK 查询；模型不一致或扩展缺失时返回空结果，由混合检索退化为 FTS5。 */
export async function vectorSearch(
	index: KnowledgeIndexDatabase,
	input: KnowledgeSearchInput,
	provider: EmbeddingProvider,
	limit = 30,
): Promise<SearchCandidate[]> {
	if (!index.vector) return [];
	const active = activeModelId(index.db);
	if (!active || active !== provider.id) return [];
	const table = vectorTableName(provider.id);
	let vector: number[];
	try {
		vector = (await provider.embed([input.query]))[0];
	} catch {
		return [];
	}
	if (!vector || vector.length !== provider.dimension) return [];

	const { sql, params } = filterSql(input, "vec");
	try {
		return index.db
			.prepare(`
				SELECT vec.block_id AS blockId, 1.0 / (1.0 + vec.distance) AS score
				FROM ${table} vec
				JOIN content_block b ON b.id = vec.block_id
				JOIN document d ON d.id = b.document_id
				JOIN document_version v ON v.id = b.version_id
				WHERE vec.embedding MATCH ? AND k = ? ${sql}
				ORDER BY vec.distance
				LIMIT ?
			`)
			.all(new Float32Array(vector), limit, ...params, limit) as SearchCandidate[];
	} catch {
		return [];
	}
}
