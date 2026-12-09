/**
 * 索引数据库错误分类。
 *
 * 索引是 wiki/raws 的派生层：数据库损坏可以「备份 + 从事实源重建」自愈，
 * 而原生模块缺失、schema 版本超前、库被占用等问题重建也解决不了，需要按类别
 * 给用户不同提示，不要一律显示成「知识库索引不可用」。
 */

export type IndexErrorKind =
	/** 数据库文件损坏/不是数据库/malformed schema：可备份后重建。 */
	| "corrupt"
	/** 数据库 schema 版本高于当前程序（降级安装）：重建会丢失新版本数据，需用户确认。 */
	| "schema_ahead"
	/** better-sqlite3 原生模块缺失或 ABI 不匹配。 */
	| "native_module"
	/** 其它进程占用或事务冲突。 */
	| "locked"
	/** SQLite 构建未启用 FTS5。 */
	| "fts5_missing"
	/** 磁盘/权限/未知原因。 */
	| "unknown";

export interface ClassifiedIndexError {
	kind: IndexErrorKind;
	/** 原始错误信息（已压缩空白，便于展示与写日志）。 */
	message: string;
	/** 是否可自动「备份 + 重建」恢复。 */
	recoverable: boolean;
	/** 给用户看的一句话原因（中文，桌面端会按 kind 覆盖为本地化文案）。 */
	summary: string;
}

const CORRUPT_PATTERNS = [
	/SQLITE_CORRUPT/i,
	/SQLITE_NOTADB/i,
	/database disk image is malformed/i,
	/file is not a database/i,
	/malformed database schema/i,
	/database corruption/i,
	/unsupported file format/i,
];

const SUMMARY: Record<IndexErrorKind, string> = {
	corrupt: "索引数据库文件已损坏，已保留备份并从知识库原文重建",
	schema_ahead: "索引数据库由更新版本的程序创建，请升级应用或手动重建索引",
	native_module: "SQLite 原生模块不可用，知识库暂时退化为标签检索",
	locked: "索引数据库正被占用，稍后重试即可",
	fts5_missing: "当前 SQLite 构建未启用 FTS5 全文检索",
	unknown: "索引暂时不可用",
};

function flatten(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	return raw.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** 把底层错误归类，供自动恢复与 UI 提示使用。 */
export function classifyIndexError(error: unknown): ClassifiedIndexError {
	const message = flatten(error);
	const kind = detectKind(message);
	return { kind, message, recoverable: kind === "corrupt", summary: SUMMARY[kind] };
}

function detectKind(message: string): IndexErrorKind {
	if (CORRUPT_PATTERNS.some((pattern) => pattern.test(message))) return "corrupt";
	if (/schema 版本 .* 高于当前程序支持的/.test(message)) return "schema_ahead";
	if (
		/better-sqlite3 不可用/.test(message) ||
		/NODE_MODULE_VERSION/.test(message) ||
		/ERR_DLOPEN_FAILED/.test(message) ||
		/Cannot find module 'better-sqlite3'/.test(message) ||
		/\.node: incompatible architecture/.test(message)
	) {
		return "native_module";
	}
	if (/SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(message)) return "locked";
	if (/未启用 FTS5/.test(message)) return "fts5_missing";
	return "unknown";
}
