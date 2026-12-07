import type Database from "better-sqlite3";

/** 桌面端索引库：WAL + 事务，允许多个读进程与索引写入并存。 */
export function applyPragmas(db: Database.Database): void {
	db.pragma("journal_mode = WAL");
	db.pragma("synchronous = NORMAL");
	db.pragma("foreign_keys = ON");
	db.pragma("busy_timeout = 5000");
	db.pragma("temp_store = MEMORY");
}

/** FTS5 自检：某些 SQLite 构建没有启用 FTS5，此时必须降级到标签查询。 */
export function supportsFts5(db: Database.Database): boolean {
	try {
		db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS __kb_fts_probe USING fts5(probe)");
		db.exec("DROP TABLE IF EXISTS __kb_fts_probe");
		return true;
	} catch {
		return false;
	}
}
