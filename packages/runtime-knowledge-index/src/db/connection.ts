import { createRequire } from "node:module";
import type Database from "better-sqlite3";
import { classifyIndexError } from "./index-errors.js";
import { applyMigrations, backupIndexDatabase, ensureParentDir, indexDatabasePath } from "./migrations.js";
import { applyPragmas, supportsFts5 } from "./pragmas.js";

type DatabaseConstructor = new (path: string) => Database.Database;

let databaseCtorPromise: Promise<DatabaseConstructor> | undefined;
let vecModulePromise: Promise<{ load(db: Database.Database): void }> | undefined;

const nodeRequire = createRequire(import.meta.url);

/** Electron 与普通 Node 使用各自编译的 better-sqlite3。 */
function loadBetterSqlite3(): DatabaseConstructor {
	const modulePath = process.env.ASTRAVIA_KB_BETTER_SQLITE3_PATH ?? "better-sqlite3";
	const loaded = nodeRequire(modulePath) as DatabaseConstructor | { default?: DatabaseConstructor };
	const ctor = typeof loaded === "function" ? loaded : loaded.default;
	if (typeof ctor !== "function") throw new Error("better-sqlite3 不可用");
	return ctor;
}

/** 原生模块按需加载：缺失或 ABI 不匹配时由上层降级，不让知识库整体不可用。 */
async function loadDatabaseConstructor(): Promise<DatabaseConstructor> {
	if (!databaseCtorPromise) {
		databaseCtorPromise = Promise.resolve().then(loadBetterSqlite3);
	}
	return databaseCtorPromise;
}

async function loadVecModule(): Promise<{ load(db: Database.Database): void }> {
	if (!vecModulePromise) {
		vecModulePromise = import("sqlite-vec") as Promise<{ load(db: Database.Database): void }>;
	}
	return vecModulePromise;
}

export interface KnowledgeIndexDatabase {
	db: Database.Database;
	path: string;
	fts5: boolean;
	vector: boolean;
	schemaVersion: number;
	close(): void;
}

export interface OpenIndexOptions {
	/** 只读模式用于状态查询，避免查询路径创建数据库文件。 */
	readOnly?: boolean;
	/** false 时不尝试加载 sqlite-vec（轻量 FTS5 模式）。 */
	enableVector?: boolean;
	/** 测试可注入自定义路径。 */
	databasePath?: string;
}

export async function openKnowledgeIndex(
	root: string,
	options: OpenIndexOptions = {},
): Promise<KnowledgeIndexDatabase> {
	if (process.env.ASTRAVIA_KB_INDEX_ENABLED === "0") {
		throw new Error("知识库索引已通过 ASTRAVIA_KB_INDEX_ENABLED=0 关闭");
	}
	const path = options.databasePath ?? indexDatabasePath(root);
	const existed = path === ":memory:" ? true : await import("node:fs").then(({ existsSync }) => existsSync(path));
	if (!existed && options.readOnly) throw new Error("知识库索引尚未初始化");
	if (!existed) {
		ensureParentDir(path);
		if (path !== ":memory:") backupIndexDatabase(root);
	}
	const DatabaseCtor = await loadDatabaseConstructor();
	const db = new DatabaseCtor(path);
	try {
		if (options.readOnly) {
			db.pragma("busy_timeout = 5000");
		} else {
			applyPragmas(db);
		}
		const schemaVersion = options.readOnly
			? Number(db.pragma("user_version", { simple: true }))
			: applyMigrations(db);
		const fts5 = options.readOnly
			? Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='content_blocks_fts'").get())
			: supportsFts5(db);
		let vector = false;
		if (options.enableVector !== false && fts5 && schemaVersion > 0) {
			try {
				const vec = await loadVecModule();
				vec.load(db);
				vector = true;
			} catch {
				vector = false;
			}
		}
		return {
			db,
			path,
			fts5,
			vector,
			schemaVersion,
			close: () => db.close(),
		};
	} catch (error) {
		db.close();
		throw error;
	}
}

/** 只读探测：判断索引是否可用，失败时返回原因而不是抛错。 */
export async function probeKnowledgeIndex(
	root: string,
	options: OpenIndexOptions = {},
): Promise<{
	available: boolean;
	fts5: boolean;
	vector: boolean;
	reason?: string;
	reasonKind?: import("./index-errors.js").IndexErrorKind;
}> {
	try {
		const index = await openKnowledgeIndex(root, { ...options, readOnly: true });
		const result = { available: true, fts5: index.fts5, vector: index.vector };
		index.close();
		return result;
	} catch (error) {
		return {
			available: false,
			fts5: false,
			vector: false,
			reason: error instanceof Error ? error.message : String(error),
			reasonKind: classifyIndexError(error).kind,
		};
	}
}
