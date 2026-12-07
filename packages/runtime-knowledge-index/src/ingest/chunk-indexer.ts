import type Database from "better-sqlite3";
import { toCjkSearchText } from "../search/cjk-tokens.js";
import type { ContentChunk } from "./chunker.js";

export interface WriteBlocksInput {
	documentId: string;
	versionId: string;
	title: string;
	tags: readonly string[];
	sourcePath: string;
	chunks: readonly ContentChunk[];
	now: string;
}

export interface WriteBlocksResult {
	blocks: number;
	/** 同版本重复同步时跳过的块数。 */
	reused: number;
	/** 新版本里内容未变、复用旧版本块身份的块数。 */
	crossVersionReused: number;
	newBlockIds: string[];
	/** 新写入块的哈希，供向量缓存复用。 */
	newChunks: Array<{ id: string; contentHash: string }>;
}

function blockId(versionId: string, chunk: ContentChunk): string {
	return `${versionId}-b${String(chunk.ordinal).padStart(4, "0")}-${chunk.contentHash.slice(0, 12)}`;
}

/** FTS5 查询串转义：包双引号并转义内部引号，避免用户输入变成 FTS 语法。 */
export function escapeFtsTerm(term: string): string {
	return `"${term.replace(/"/g, '""')}"`;
}

/** 块写入 + FTS5 同步。已存在的同哈希块直接复用，不重复写索引。 */
export function writeVersionBlocks(db: Database.Database, input: WriteBlocksInput): WriteBlocksResult {
	const result: WriteBlocksResult = {
		blocks: input.chunks.length,
		reused: 0,
		crossVersionReused: 0,
		newBlockIds: [],
		newChunks: [],
	};
	const find = db.prepare("SELECT id, content_hash FROM content_block WHERE version_id = ? AND ordinal = ?");
	// 跨版本复用：按 document_id + content_hash + heading_path 找到上一版本的同内容块。
	const findReusable = db.prepare(`
		SELECT id FROM content_block
		WHERE document_id = ? AND content_hash = ? AND COALESCE(heading_path, '') = COALESCE(?, '')
		ORDER BY created_at DESC LIMIT 1
	`);
	const insertBlock = db.prepare(`
		INSERT INTO content_block (
			id, document_id, version_id, parent_block_id, ordinal, heading_path,
			content, content_hash, source_locator, token_count, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`);
	const insertFts = db.prepare(`
		INSERT INTO content_blocks_fts (block_id, document_id, version_id, title, heading_path, content, source_path, tags, search_text)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`);
	const deleteFts = db.prepare("DELETE FROM content_blocks_fts WHERE block_id = ?");

	for (const chunk of input.chunks) {
		const id = blockId(input.versionId, chunk);
		const existing = find.get(input.versionId, chunk.ordinal) as { id: string; content_hash: string } | undefined;
		if (existing && existing.content_hash === chunk.contentHash) {
			result.reused += 1;
			continue;
		}
		if (existing) {
			deleteFts.run(existing.id);
			db.prepare("DELETE FROM content_block WHERE id = ?").run(existing.id);
		}
		const reused = findReusable.get(input.documentId, chunk.contentHash, chunk.headingPath ?? "") as
			| { id: string }
			| undefined;
		if (reused) result.crossVersionReused += 1;
		insertBlock.run(
			id,
			input.documentId,
			input.versionId,
			reused?.id ?? null,
			chunk.ordinal,
			chunk.headingPath,
			chunk.content,
			chunk.contentHash,
			chunk.sourceLocator,
			chunk.tokenCount,
			input.now,
		);
		insertFts.run(
			id,
			input.documentId,
			input.versionId,
			input.title,
			chunk.headingPath ?? "",
			chunk.content,
			input.sourcePath,
			input.tags.join(" "),
			toCjkSearchText(
				`${input.title} ${chunk.headingPath ?? ""} ${chunk.content} ${input.sourcePath} ${input.tags.join(" ")}`,
			),
		);
		result.newBlockIds.push(id);
		result.newChunks.push({ id, contentHash: chunk.contentHash });
	}
	return result;
}

/** 当前版本块的 FTS 一致性检查：每个块都应能被全文索引找到。 */
export function countFtsBlocks(db: Database.Database): number {
	return Number((db.prepare("SELECT COUNT(*) AS n FROM content_blocks_fts").get() as { n: number }).n);
}

export interface BlockConsistency {
	blocks: number;
	ftsRows: number;
	missingFts: number;
	orphanFts: number;
	reusedAcrossVersions: number;
	consistent: boolean;
}

/** 防止 FTS、content_block 与跨版本复用关系互相缺行。 */
export function checkBlockConsistency(db: Database.Database): BlockConsistency {
	const blocks = Number((db.prepare("SELECT COUNT(*) AS n FROM content_block").get() as { n: number }).n);
	const ftsRows = countFtsBlocks(db);
	const missingFts = Number(
		(
			db
				.prepare(
					"SELECT COUNT(*) AS n FROM content_block b WHERE NOT EXISTS (SELECT 1 FROM content_blocks_fts f WHERE f.block_id = b.id)",
				)
				.get() as { n: number }
		).n,
	);
	const orphanFts = Number(
		(
			db
				.prepare(
					"SELECT COUNT(*) AS n FROM content_blocks_fts f WHERE NOT EXISTS (SELECT 1 FROM content_block b WHERE b.id = f.block_id)",
				)
				.get() as { n: number }
		).n,
	);
	const reusedAcrossVersions = Number(
		(db.prepare("SELECT COUNT(*) AS n FROM content_block WHERE parent_block_id IS NOT NULL").get() as { n: number })
			.n,
	);
	return {
		blocks,
		ftsRows,
		missingFts,
		orphanFts,
		reusedAcrossVersions,
		consistent: missingFts === 0 && orphanFts === 0,
	};
}
