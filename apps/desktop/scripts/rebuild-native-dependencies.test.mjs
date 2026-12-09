/** 用 Electron 自身 runtime 验证原生模块链路；普通 Node 通过不代表 Electron 通过。 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import test from "node:test";
import {
	buildProbeSource,
	checkPlatformExtension,
	sqliteVecPlatformPackage,
} from "./rebuild-native-dependencies.mjs";

const require = createRequire(import.meta.url);
const desktopRoot = join(import.meta.dirname, "..");

function runInElectron(source, extraEnv = {}) {
	return spawnSync(require("electron"), ["-e", source], {
		cwd: desktopRoot,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ...extraEnv },
		encoding: "utf8",
	});
}

test("maps sqlite-vec platform package names to npm's real names", () => {
	assert.equal(sqliteVecPlatformPackage("darwin", "arm64"), "sqlite-vec-darwin-arm64");
	assert.equal(sqliteVecPlatformPackage("darwin", "x64"), "sqlite-vec-darwin-x64");
	assert.equal(sqliteVecPlatformPackage("win32", "x64"), "sqlite-vec-windows-x64");
	assert.equal(sqliteVecPlatformPackage("linux", "x64"), "sqlite-vec-linux-x64");
	assert.equal(sqliteVecPlatformPackage("linux", "arm64"), "sqlite-vec-linux-arm64");
});

test("checks the matching platform extension is installed", () => {
	const result = checkPlatformExtension();
	assert.equal(result.package, sqliteVecPlatformPackage());
	assert.equal(result.platform, process.platform);
	assert.equal(result.arch, process.arch);
	assert.equal(result.present, true, `当前平台缺少 ${result.package}，请执行 bun install`);
});

test("Electron loads better-sqlite3 + sqlite-vec and runs FTS5 + vec0 queries", () => {
	const result = runInElectron(buildProbeSource());
	const line = (result.stdout ?? "")
		.split("\n")
		.reverse()
		.find((value) => value.startsWith("KB_NATIVE_PROBE="));
	assert.ok(line, `探测无输出：${result.stderr ?? ""}`);
	const probe = JSON.parse(line.slice("KB_NATIVE_PROBE=".length));
	assert.equal(probe.ok, true, `探测失败：${probe.error}`);
	for (const stage of ["better-sqlite3:loaded", "fts5:queried", "sqlite-vec:loaded-extension"]) {
		assert.ok(probe.stages.includes(stage), `缺少阶段 ${stage}`);
	}
});

test("Electron creates and queries a real on-disk knowledge.sqlite", () => {
	const dir = mkdtempSync(join(tmpdir(), "kb-native-sqlite-"));
	const dbPath = join(dir, "knowledge.sqlite");
	const source = `
const Database = require('better-sqlite3');
const db = new Database(${JSON.stringify(dbPath)});
db.pragma('journal_mode = WAL');
db.prepare('create table document (id text primary key, title text)').run();
db.prepare('insert into document values (?, ?)').run('doc-1', '住宿费报销手册');
db.prepare('create virtual table fts using fts5(title)').run();
db.prepare('insert into fts(rowid, title) values (1, ?)').run('住宿费报销手册');
process.stdout.write('ROWS=' + db.prepare('select count(*) n from document').get().n);
db.close();
`;
	try {
		const result = runInElectron(source);
		assert.equal(result.status, 0, result.stderr ?? "");
		assert.match(result.stdout ?? "", /ROWS=1/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
