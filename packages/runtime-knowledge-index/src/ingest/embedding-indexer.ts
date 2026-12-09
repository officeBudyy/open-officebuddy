import type Database from "better-sqlite3";
import type { KnowledgeIndexDatabase } from "../db/connection.js";
import type { EmbeddingProvider } from "../domain/types.js";

/** 向量表按模型隔离：不同维度/距离度量的数据永不混用。 */
export function vectorTableName(modelId: string): string {
	const safe = modelId.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 64);
	return `content_vectors_${safe}`;
}

export function ensureEmbeddingModel(
	db: Database.Database,
	provider: EmbeddingProvider,
	now: string,
): { dimensionChanged: boolean } {
	// 同一模型 id 但维度变化（用户改了配置）：旧维度向量与新维度不兼容，直接丢弃旧表与缓存，
	// 由随后的同步/回填按新维度重建；active_model_id 切换即向 UI 标记需要回填。
	const existing = db.prepare("SELECT dimension FROM embedding_model WHERE id = ?").get(provider.id) as
		| { dimension: number }
		| undefined;
	const dimensionChanged = existing !== undefined && existing.dimension !== provider.dimension;
	if (dimensionChanged) {
		db.exec(`DROP TABLE IF EXISTS ${vectorTableName(provider.id)}`);
		db.prepare("DELETE FROM embedding_cache WHERE model_id = ?").run(provider.id);
	}
	db.prepare(`
		INSERT INTO embedding_model (id, provider, model_name, dimension, metric, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET model_name = excluded.model_name, dimension = excluded.dimension
	`).run(provider.id, "configured", provider.modelName, provider.dimension, provider.metric ?? "cosine", now);
	db.prepare(`
		INSERT INTO index_setting (key, value) VALUES ('active_model_id', ?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value
	`).run(provider.id);
	return { dimensionChanged };
}

export function ensureVectorTable(index: KnowledgeIndexDatabase, provider: EmbeddingProvider): string {
	if (!index.vector) throw new Error("sqlite-vec 未加载，无法写入向量");
	if (!Number.isInteger(provider.dimension) || provider.dimension < 1 || provider.dimension > 16384) {
		throw new Error(`非法的向量维度: ${provider.dimension}`);
	}
	const table = vectorTableName(provider.id);
	index.db.exec(
		`CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(block_id TEXT PRIMARY KEY, embedding float[${provider.dimension}])`,
	);
	return table;
}

export function activeModelId(db: Database.Database): string | undefined {
	const row = db.prepare("SELECT value FROM index_setting WHERE key = 'active_model_id'").get() as
		| { value: string }
		| undefined;
	return row?.value;
}

/** 当前模型下的向量覆盖情况：缺多少块、覆盖率多少。 */
export interface VectorCoverage {
	/** 需要向量的内容块总数（含历史版本，as-of 检索同样依赖向量）。 */
	blocks: number;
	/** 当前模型向量表中实际命中的块数。 */
	vectors: number;
	/** 仍缺向量的块数。 */
	missing: number;
	/** 覆盖率 0..1；没有内容块时视为 1。 */
	ratio: number;
}

/** 读取向量表中已有的 block_id 集合；表不存在（该模型从未写入向量）时返回 undefined。 */
function existingVectorBlockIds(db: Database.Database, modelId: string): Set<string> | undefined {
	const table = vectorTableName(modelId);
	try {
		const rows = db.prepare(`SELECT block_id FROM ${table}`).all() as Array<{ block_id: string }>;
		return new Set(rows.map((row) => row.block_id));
	} catch {
		return undefined;
	}
}

/** 计算指定模型（默认 active model）的向量覆盖率；无模型或向量表缺失时覆盖率为 0。 */
export function vectorCoverage(db: Database.Database, modelId?: string): VectorCoverage {
	const blocks = Number((db.prepare("SELECT COUNT(*) AS n FROM content_block").get() as { n: number }).n);
	if (blocks === 0) return { blocks: 0, vectors: 0, missing: 0, ratio: 1 };
	const id = modelId ?? activeModelId(db);
	if (!id) return { blocks, vectors: 0, missing: blocks, ratio: 0 };
	const vectorIds = existingVectorBlockIds(db, id);
	if (!vectorIds) return { blocks, vectors: 0, missing: blocks, ratio: 0 };
	let vectors = 0;
	for (const row of db.prepare("SELECT id FROM content_block").iterate() as IterableIterator<{ id: string }>) {
		if (vectorIds.has(row.id)) vectors += 1;
	}
	return { blocks, vectors, missing: blocks - vectors, ratio: vectors / blocks };
}

export interface VectorModelStat {
	modelId: string;
	modelName: string;
	dimension: number;
	metric: string;
	vectors: number;
	active: boolean;
}

/** 列出历史上出现过的 embedding 模型及其向量数；active 为当前检索使用的模型。 */
export function listVectorModels(db: Database.Database): VectorModelStat[] {
	const rows = db
		.prepare("SELECT id, model_name, dimension, metric FROM embedding_model ORDER BY created_at, id")
		.all() as Array<{ id: string; model_name: string; dimension: number; metric: string }>;
	const active = activeModelId(db);
	return rows.map((row) => ({
		modelId: row.id,
		modelName: row.model_name,
		dimension: row.dimension,
		metric: row.metric,
		vectors: countVectors(db, row.id),
		active: row.id === active,
	}));
}

export interface VectorBackfillOptions {
	/** 每批送入 embedding 服务的块数，默认 32。 */
	batchSize?: number;
	/** 单次回填最多处理的块数；0/未给表示全部。 */
	maxBlocks?: number;
	/** 进度回调：done 为已写入向量的块数，total 为开始时缺向量的块数。 */
	onProgress?: (done: number, total: number) => void;
}

export interface VectorBackfillResult {
	/** 开始时缺向量的块数。 */
	missing: number;
	/** 本次成功写入向量的块数。 */
	embedded: number;
	/** 回填结束后仍缺向量的块数。 */
	remaining: number;
	/** 某批失败时的错误摘要；已完成的部分保留，剩余块可再次回填。 */
	error?: string;
}

/**
 * 为历史内容块补齐当前模型的向量：只处理缺向量的块，命中 embedding 缓存的部分
 * 不再请求远程服务。模型/维度切换后调用即可把旧数据补齐到新模型，无需重建索引。
 */
export async function backfillMissingVectors(
	index: KnowledgeIndexDatabase,
	provider: EmbeddingProvider,
	options: VectorBackfillOptions = {},
): Promise<VectorBackfillResult> {
	if (!index.vector) throw new Error("sqlite-vec 未加载，无法回填向量");
	// 回填即视为启用该模型：切换模型/维度后由这里切换 active_model_id。
	ensureEmbeddingModel(index.db, provider, new Date().toISOString());
	const coverage = vectorCoverage(index.db, provider.id);
	if (coverage.missing === 0) return { missing: 0, embedded: 0, remaining: 0 };
	const vectorIds = existingVectorBlockIds(index.db, provider.id) ?? new Set<string>();
	const batchSize = Math.max(1, options.batchSize ?? 32);
	const budget =
		options.maxBlocks && options.maxBlocks > 0 ? Math.min(coverage.missing, options.maxBlocks) : coverage.missing;
	const targets: Array<{ id: string; content: string; contentHash: string }> = [];
	for (const row of index.db
		.prepare("SELECT id, content, content_hash FROM content_block ORDER BY created_at, id")
		.iterate() as IterableIterator<{
		id: string;
		content: string;
		content_hash: string;
	}>) {
		if (vectorIds.has(row.id)) continue;
		if (targets.length >= budget) break;
		targets.push({ id: row.id, content: row.content, contentHash: row.content_hash });
	}
	let embedded = 0;
	let error: string | undefined;
	for (let start = 0; start < targets.length; start += batchSize) {
		const batch = targets.slice(start, start + batchSize);
		try {
			await writeEmbeddings(index, provider, batch);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
			break;
		}
		embedded += batch.length;
		options.onProgress?.(embedded, coverage.missing);
	}
	return { missing: coverage.missing, embedded, remaining: coverage.missing - embedded, error };
}

/**
 * 只嵌入新增/变化的块
 * 只嵌入新增/变化的块；同一内容哈希在 active model 下已有向量时直接复用，
 * 不重复调用远程服务。失败由调用方记录为 embedding_pending，不阻塞 FTS5 索引。
 */
export async function writeEmbeddings(
	index: KnowledgeIndexDatabase,
	provider: EmbeddingProvider,
	blocks: ReadonlyArray<{ id: string; content: string; contentHash?: string }>,
): Promise<number> {
	if (blocks.length === 0) return 0;
	const table = ensureVectorTable(index, provider);
	const findCached = index.db.prepare("SELECT embedding FROM embedding_cache WHERE model_id = ? AND content_hash = ?");
	const cache = index.db.prepare(
		"INSERT INTO embedding_cache (model_id, content_hash, embedding, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
	);
	const insertVector = index.db.prepare(`INSERT OR REPLACE INTO ${table} (block_id, embedding) VALUES (?, ?)`);
	const now = new Date().toISOString();
	const cached = new Map<string, Float32Array>();
	const missing: Array<{ id: string; content: string; contentHash?: string }> = [];
	for (const block of blocks) {
		const row = block.contentHash
			? (findCached.get(provider.id, block.contentHash) as { embedding: Buffer } | undefined)
			: undefined;
		if (row) cached.set(block.id, new Float32Array(row.embedding.buffer.slice(0, row.embedding.byteLength)));
		else missing.push(block);
	}
	const vectors = missing.length > 0 ? await provider.embed(missing.map((block) => block.content)) : [];
	if (vectors.length !== missing.length) {
		throw new Error(`embedding 返回数量 ${vectors.length} 与块数量 ${missing.length} 不一致`);
	}
	missing.forEach((block, i) => {
		const vector = vectors[i];
		if (vector.length !== provider.dimension) {
			throw new Error(`embedding 维度 ${vector.length} 与声明的 ${provider.dimension} 不一致`);
		}
		cached.set(block.id, new Float32Array(vector));
	});
	const transaction = index.db.transaction(() => {
		for (const block of blocks) {
			const vector = cached.get(block.id);
			if (!vector) continue;
			insertVector.run(block.id, vector);
			if (block.contentHash) cache.run(provider.id, block.contentHash, Buffer.from(vector.buffer), now);
		}
	});
	transaction();
	return blocks.length;
}

export function countVectors(db: Database.Database, modelId?: string): number {
	const id =
		modelId ??
		(
			db.prepare("SELECT value FROM index_setting WHERE key = 'active_model_id'").get() as
				| { value: string }
				| undefined
		)?.value;
	if (!id) return 0;
	const table = vectorTableName(id);
	try {
		return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
	} catch {
		return 0;
	}
}
