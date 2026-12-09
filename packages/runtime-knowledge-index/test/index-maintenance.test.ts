import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	cleanOrphanedIndex,
	deleteDocumentIndex,
	type IndexablePage,
	listFailedIndexJobs,
	markJobsRetried,
	openKnowledgeIndex,
	syncKnowledgeIndex,
} from "../src/index.js";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-index-maint-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function page(id: string, body: string): IndexablePage {
	return {
		frontmatter: {
			id,
			source: "default_kb",
			source_path: `default_kb/${id}.md`,
			source_hash: `raw-${id}`,
			title: id,
			summary: "",
			tags: ["政策"],
		},
		body,
		path: `${id}.md`,
	};
}

async function seed() {
	return syncKnowledgeIndex({
		root,
		pages: [page("keep", "# 保留\n\n保留内容。"), page("remove", "# 删除\n\n待删内容。")],
	});
}

describe("索引维护", () => {
	it("单文档删除只影响目标文档，其他文档与内容块保留", async () => {
		await seed();
		const handle = await openKnowledgeIndex(root);
		deleteDocumentIndex(handle.db, "remove");
		expect(
			(handle.db.prepare("SELECT id FROM document ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id),
		).toEqual(["keep"]);
		expect(
			(handle.db.prepare("SELECT document_id FROM content_block").all() as Array<{ document_id: string }>).every(
				(r) => r.document_id === "keep",
			),
		).toBe(true);
		expect(
			(
				handle.db.prepare("SELECT document_id FROM content_blocks_fts").all() as Array<{ document_id: string }>
			).every((r) => r.document_id === "keep"),
		).toBe(true);
		handle.close();
		const handle2 = await openKnowledgeIndex(root);
		await syncKnowledgeIndex({ root, pages: [page("remove", "# 删除\n\n待删内容。")] });
		const docs = handle2.db.prepare("SELECT id FROM document ORDER BY id").all() as Array<{ id: string }>;
		expect(docs.map((d) => d.id)).toEqual(["keep", "remove"]);
		handle2.close();
	});

	it("列出失败任务并重置为可重试状态", async () => {
		await seed();
		const handle = await openKnowledgeIndex(root);
		handle.db
			.prepare(
				"INSERT INTO index_job (id, document_id, job_type, status, attempt, error_code, error_message, created_at) VALUES (?, ?, 'index_document', 'failed', 1, ?, ?, ?)",
			)
			.run("job-1", "remove", "INDEX_DOCUMENT_FAILED", "磁盘读取失败", "2026-01-01T00:00:00.000Z");
		handle.db
			.prepare(
				"INSERT INTO index_job (id, document_id, job_type, status, attempt, created_at) VALUES (?, ?, 'index_document', 'failed', 2, ?)",
			)
			.run("job-2", "remove", "2026-01-02T00:00:00.000Z");
		const failures = listFailedIndexJobs(handle.db);
		expect(failures.length).toBe(1);
		expect(failures[0].documentId).toBe("remove");
		markJobsRetried(handle.db, "remove");
		const statuses = handle.db
			.prepare(
				"SELECT status FROM index_job WHERE document_id = 'remove' AND job_type = 'index_document' AND id IN ('job-1', 'job-2') ORDER BY id",
			)
			.all() as Array<{ status: string }>;
		expect(statuses.map((s) => s.status)).toEqual(["pending", "pending"]);
		handle.close();
	});

	it("清理孤立记录后统计归零且有效文档不受影响", async () => {
		await seed();
		const handle = await openKnowledgeIndex(root);
		// 制造孤立 FTS 行与块
		handle.db
			.prepare(
				"INSERT INTO content_blocks_fts (block_id, document_id, version_id, title, heading_path, content, source_path, tags, search_text) VALUES (?, ?, ?, ?, '', ?, '', '', ?)",
			)
			.run("orphan-fts", "ghost", "ghost-v", "孤立", "孤立", "孤立");
		handle.db
			.prepare(
				"INSERT INTO content_block (id, document_id, version_id, ordinal, content, content_hash, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
			)
			.run("orphan-block", "ghost", "ghost-v", "孤立", "hash", "2026-01-01T00:00:00.000Z");
		const result = cleanOrphanedIndex(handle.db);
		expect(result.ftsRows).toBeGreaterThan(0);
		expect(result.blocks).toBe(1);
		const leftFts = handle.db
			.prepare("SELECT COUNT(*) AS n FROM content_blocks_fts WHERE block_id = 'orphan-fts'")
			.get() as { n: number };
		const leftBlocks = handle.db
			.prepare("SELECT COUNT(*) AS n FROM content_block WHERE id = 'orphan-block'")
			.get() as { n: number };
		const kept = handle.db.prepare("SELECT COUNT(*) AS n FROM document").get() as { n: number };
		expect(leftFts.n).toBe(0);
		expect(leftBlocks.n).toBe(0);
		expect(kept.n).toBe(2);
		handle.close();
	});
});
