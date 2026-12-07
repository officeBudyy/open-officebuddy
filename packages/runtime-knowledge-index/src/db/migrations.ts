import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type Database from "better-sqlite3";
import { KB_SCHEMA_SQL, KB_SCHEMA_VERSION } from "../schema/schema.js";
import { toCjkSearchText } from "../search/cjk-tokens.js";

export const INDEX_DB_FILE = "knowledge.sqlite";
export { KB_SCHEMA_VERSION } from "../schema/schema.js";

export function indexDatabasePath(root: string): string {
	return join(root, "indexes", INDEX_DB_FILE);
}

/**
 * 迁移前备份旧库。数据库损坏时可以从 raws/wiki 重建，但迁移失败至少保留快照。
 */
export function backupIndexDatabase(root: string, now = new Date().toISOString()): string | undefined {
	const dbPath = indexDatabasePath(root);
	if (!existsSync(dbPath)) return undefined;
	const backupDir = join(root, "indexes", "backups");
	mkdirSync(backupDir, { recursive: true });
	const stamp = now.replace(/[:.]/g, "-");
	// 同一毫秒内多次备份（如自动恢复叠加手动操作）不能静默覆盖，加序号去重。
	let target = join(backupDir, `${INDEX_DB_FILE}.${stamp}`);
	for (let n = 1; existsSync(target); n += 1) {
		target = join(backupDir, `${INDEX_DB_FILE}.${stamp}-${n}`);
	}
	copyFileSync(dbPath, target);
	return target;
}

/** v1 → v2：FTS 增加中文辅助检索字段，必要时从旧表回填，不触碰文档与版本数据。 */
function upgradeFtsColumns(db: Database.Database): void {
	const columns = db.prepare("PRAGMA table_info(content_blocks_fts)").all() as Array<{ name: string }>;
	if (columns.length === 0 || columns.some((column) => column.name === "search_text")) return;
	const rows = db
		.prepare("SELECT block_id, title, heading_path, content, source_path, tags FROM content_blocks_fts")
		.all() as Array<{
		block_id: string;
		title: string;
		heading_path: string;
		content: string;
		source_path: string;
		tags: string;
	}>;
	db.exec("DROP TABLE content_blocks_fts");
	db.exec(KB_SCHEMA_SQL);
	const insert = db.prepare(`
		INSERT INTO content_blocks_fts (block_id, document_id, version_id, title, heading_path, content, source_path, tags, search_text)
		SELECT b.id, b.document_id, b.version_id, ?, ?, ?, ?, ?, ?
		FROM content_block b WHERE b.id = ?
	`);
	for (const row of rows) {
		insert.run(
			row.title,
			row.heading_path,
			row.content,
			row.source_path,
			row.tags,
			toCjkSearchText(`${row.title} ${row.heading_path} ${row.content} ${row.source_path} ${row.tags}`),
			row.block_id,
		);
	}
}

/** 幂等建表 + schema 版本检查。 */
export function applyMigrations(db: Database.Database): number {
	const current = Number(db.pragma("user_version", { simple: true }));
	if (current > KB_SCHEMA_VERSION) {
		throw new Error(`知识库索引 schema 版本 ${current} 高于当前程序支持的 ${KB_SCHEMA_VERSION}`);
	}
	if (current === KB_SCHEMA_VERSION) return current;
	db.transaction(() => {
		db.exec(KB_SCHEMA_SQL);
		upgradeFtsColumns(db);
		db.pragma(`user_version = ${KB_SCHEMA_VERSION}`);
	})();
	return KB_SCHEMA_VERSION;
}

export function databaseSize(path: string): number {
	try {
		return statSync(path).size;
	} catch {
		return 0;
	}
}

export function ensureParentDir(path: string): void {
	mkdirSync(dirname(path), { recursive: true });
}
