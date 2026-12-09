/** P1-6~7：崩溃任务恢复、索引备份与恢复、统计中的一致性信息。 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	backupIndexDatabase,
	classifyIndexError,
	getIndexStats,
	indexDatabasePath,
	listKnowledgeIndexBackups,
	openKnowledgeIndex,
	recoverStaleJobs,
	resetKnowledgeIndex,
	restoreKnowledgeIndexBackup,
	syncKnowledgeIndex,
} from "../src/index.js";

let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-index-recovery-"));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

const PAGE = {
	frontmatter: {
		id: "doc-1",
		source: "default_kb",
		source_path: "default_kb/policy.md",
		source_hash: "hash-1",
		title: "政策",
		summary: "",
		tags: ["政策"],
	},
	body: "# 政策\n\n## 标准\n住宿费四百元。",
	path: "policy.md",
};

describe("索引恢复与运维", () => {
	it("崩溃残留的 running 任务重新排队，超过次数判失败", async () => {
		await syncKnowledgeIndex({ root, pages: [PAGE] });
		const handle = await openKnowledgeIndex(root);
		try {
			handle.db
				.prepare(
					"INSERT INTO index_job (id, job_type, status, attempt, created_at) VALUES ('j1','index_document','running',1,?)",
				)
				.run(new Date().toISOString());
			handle.db
				.prepare(
					"INSERT INTO index_job (id, job_type, status, attempt, created_at) VALUES ('j2','index_document','running',3,?)",
				)
				.run(new Date().toISOString());
			const result = recoverStaleJobs(handle.db);
			expect(result).toEqual({ recovered: 1, failed: 1 });
			const statuses = handle.db
				.prepare("SELECT id, status FROM index_job WHERE id IN ('j1','j2') ORDER BY id")
				.all() as Array<{ id: string; status: string }>;
			expect(statuses.find((s) => s.id === "j1")?.status).toBe("pending");
			expect(statuses.find((s) => s.id === "j2")?.status).toBe("failed");
		} finally {
			handle.close();
		}
	});

	it("备份列表可恢复，恢复前为当前库保留快照", async () => {
		await syncKnowledgeIndex({ root, pages: [PAGE] });
		const backup = backupIndexDatabase(root);
		expect(backup).toBeTruthy();
		const backups = listKnowledgeIndexBackups(root);
		expect(backups).toHaveLength(1);

		// 制造一次重建，再用备份恢复。
		resetKnowledgeIndex(root);
		expect(listKnowledgeIndexBackups(root).length).toBeGreaterThanOrEqual(2);
		// 当前库已被 reset 删除，恢复前没有可再备份的库；返回空串是正常路径。
		const safety = restoreKnowledgeIndexBackup(root, backups[0].name);
		expect(typeof safety).toBe("string");

		const handle = await openKnowledgeIndex(root);
		try {
			const docs = handle.db.prepare("SELECT COUNT(*) AS n FROM document").get() as { n: number };
			expect(docs.n).toBe(1);
		} finally {
			handle.close();
		}
	});

	it("统计暴露历史版本、待确认决策与块一致性", async () => {
		await syncKnowledgeIndex({ root, pages: [PAGE] });
		const stats = await getIndexStats(root);
		expect(stats.available).toBe(true);
		expect(stats.historicalVersions).toBe(0);
		expect(stats.pendingDecisions).toBe(0);
		expect(stats.consistency?.consistent).toBe(true);
		expect(stats.databaseBytes).toBeGreaterThan(0);
	});

	it("损坏库打开时统计返回分类原因", async () => {
		await syncKnowledgeIndex({ root, pages: [PAGE] });
		writeFileSync(indexDatabasePath(root), "this is definitely not a sqlite database");
		const stats = await getIndexStats(root);
		expect(stats.available).toBe(false);
		expect(stats.reasonKind).toBe("corrupt");
	});

	it("同步时发现库损坏则自动备份并从事实源重建", async () => {
		await syncKnowledgeIndex({ root, pages: [PAGE] });
		writeFileSync(indexDatabasePath(root), "this is definitely not a sqlite database");

		const result = await syncKnowledgeIndex({ root, pages: [PAGE] });
		expect(result.recovered?.kind).toBe("corrupt");
		expect(result.recovered?.backupPath).toBeTruthy();
		expect(listKnowledgeIndexBackups(root).length).toBeGreaterThanOrEqual(1);

		// 重建后数据完整可用，再次同步不再触发恢复。
		const stats = await getIndexStats(root);
		expect(stats.available).toBe(true);
		expect(stats.documents).toBe(1);
		const again = await syncKnowledgeIndex({ root, pages: [PAGE] });
		expect(again.recovered).toBeUndefined();
	});

	it("错误分类区分可恢复与不可恢复故障", () => {
		expect(classifyIndexError(new Error("SQLITE_CORRUPT: database disk image is malformed"))).toMatchObject({
			kind: "corrupt",
			recoverable: true,
		});
		expect(classifyIndexError(new Error("file is not a database")).recoverable).toBe(true);
		expect(classifyIndexError(new Error("知识库索引 schema 版本 9 高于当前程序支持的 3")).kind).toBe("schema_ahead");
		expect(classifyIndexError(new Error("NODE_MODULE_VERSION 147")).kind).toBe("native_module");
		expect(classifyIndexError(new Error("SQLITE_BUSY: database is locked")).kind).toBe("locked");
		expect(classifyIndexError(new Error("当前 SQLite 构建未启用 FTS5")).kind).toBe("fts5_missing");
		expect(classifyIndexError(new Error("boom")).kind).toBe("unknown");
	});
});
