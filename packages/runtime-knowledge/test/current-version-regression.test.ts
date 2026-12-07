/**
 * 计划 P0-3：当前版本回归。
 *
 * 覆盖金额从 600 改为 400 后默认检索只命中 400、旧版本保留但被替代、
 * 索引不可用时回退同样过滤旧版、删除与同名覆盖不产生重复文档。
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { queryKnowledge, scanWikiPages, syncKnowledgeIndexes, writeKnowledgePage } from "../src/index.js";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-current-regression-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	delete process.env.ASTRAVIA_KB_INDEX_ENABLED;
});

const V1 = "2026-01-01T00:00:00.000Z";
const V2 = "2026-06-01T00:00:00.000Z";

async function writeManual(body: string, sourceHash: string, path = "manuals/lodging.md", now = V1, id?: string) {
	return writeKnowledgePage(
		root,
		{
			id,
			path,
			source: "default_kb",
			source_path: "default_kb/lodging.pdf",
			source_hash: sourceHash,
			title: "住宿费报销手册",
			summary: "住宿费报销标准",
			tags: ["财务", "差旅"],
			body,
		},
		now,
	);
}

async function openIndexDb() {
	const index = await import("@astravia/runtime-knowledge-index");
	const handle = await index.openKnowledgeIndex(root);
	return handle;
}

describe("当前版本回归", () => {
	it("600 元改为 400 元后索引默认只命中 400 元，旧版本保留为 superseded", async () => {
		const first = await writeManual("# 住宿费报销手册\n\n住宿费报销标准为每个工作日六百元。", "hash-v1");
		await syncKnowledgeIndexes(root, { now: V1 });
		// 同一物理文件被修改：保留文档 id，只更新内容与 source_hash。
		await writeManual(
			"# 住宿费报销手册\n\n住宿费报销标准为每个工作日四百元。",
			"hash-v2",
			"manuals/lodging.md",
			V2,
			first.id,
		);
		const sync = await syncKnowledgeIndexes(root, { now: V2 });
		expect(sync.newVersions).toBe(1);

		const result = await queryKnowledge(root, {
			query: "住宿费报销标准",
			mode: "keyword",
			policyMode: "current",
			now: V2,
		});
		expect(result.source).toBe("index");
		expect(result.hits.length).toBeGreaterThan(0);
		for (const hit of result.hits) {
			expect(hit.content).toContain("四百元");
			expect(hit.content).not.toContain("六百元");
			expect(hit.versionStatus).toBe("active");
		}

		const handle = await openIndexDb();
		try {
			const versions = handle.db
				.prepare("SELECT version_no, status FROM document_version ORDER BY version_no")
				.all() as Array<{ version_no: number; status: string }>;
			expect(versions).toHaveLength(2);
			expect(versions[0].status).toBe("superseded");
			expect(versions[1].status).toBe("active");
		} finally {
			handle.close();
		}
	});

	it("索引不可用时回退检索也只返回当前有效版本", async () => {
		await writeManual("# 住宿费报销手册\n\n住宿费报销标准为每个工作日四百元。", "hash-v2");
		writeFileSync(
			join(root, "policy-metadata.json"),
			JSON.stringify({
				"*": {},
				"doc-current": { revisionLabel: "V2", effectiveFrom: "2026-01-01" },
			}),
			"utf8",
		);
		process.env.ASTRAVIA_KB_INDEX_ENABLED = "0";
		const result = await queryKnowledge(root, { query: "住宿费报销标准", now: V2 });
		expect(result.source).toBe("tags");
		expect(result.hits[0].content).toContain("四百元");
		expect(result.hits[0].versionStatus).toBe("active");
		expect(result.hits[0].sourceLocator).toContain(":L");
	});

	it("删除原始文件后索引与回退都不再返回该文档", async () => {
		await writeManual("# 住宿费报销手册\n\n住宿费报销标准为每个工作日四百元。", "hash-v2");
		await syncKnowledgeIndexes(root, { now: V2 });
		const handle = await openIndexDb();
		try {
			handle.db.prepare("UPDATE document SET status = 'deleted'").run();
		} finally {
			handle.close();
		}
		const indexed = await queryKnowledge(root, { query: "住宿费报销标准", now: V2 });
		expect(indexed.hits).toHaveLength(0);

		// 回退路径的删除语义由 wiki 页的 orphaned_at 表达：直接改 frontmatter。
		const { pages } = await scanWikiPages(root);
		const { readFileSync, writeFileSync } = await import("node:fs");
		const { wikiDir } = await import("../src/index.js");
		for (const page of pages) {
			const full = join(wikiDir(root), page.path);
			const raw = readFileSync(full, "utf8");
			writeFileSync(full, raw.replace(/orphaned_at: null/, `orphaned_at: ${V2}`), "utf8");
		}
		process.env.ASTRAVIA_KB_INDEX_ENABLED = "0";
		const fallback = await queryKnowledge(root, { query: "住宿费报销标准", now: V2 });
		expect(fallback.hits).toHaveLength(0);
	});

	it("同名文件覆盖不新增重复文档", async () => {
		await writeManual("# 住宿费报销手册\n\n住宿费报销标准为每个工作日六百元。", "same-hash");
		const first = await writeKnowledgePage(
			root,
			{
				path: "manuals/lodging.md",
				source: "default_kb",
				source_path: "default_kb/lodging.pdf",
				source_hash: "same-hash",
				title: "住宿费报销手册",
				summary: "住宿费报销标准",
				tags: ["财务"],
				body: "# 住宿费报销手册\n\n住宿费报销标准为每个工作日四百元。",
			},
			V2,
		);
		expect(first.action).toBe("update");
		const { pages } = await scanWikiPages(root);
		expect(pages).toHaveLength(1);
		await syncKnowledgeIndexes(root, { now: V2 });
		const handle = await openIndexDb();
		try {
			const count = handle.db.prepare("SELECT COUNT(*) n FROM document").get() as { n: number };
			expect(count.n).toBe(1);
		} finally {
			handle.close();
		}
	});

	it("compare 在回退路径明确提示不可用，不静默返回全量历史", async () => {
		await writeManual("# 住宿费报销手册\n\n住宿费报销标准为每个工作日四百元。", "hash-v2");
		process.env.ASTRAVIA_KB_INDEX_ENABLED = "0";
		const result = await queryKnowledge(root, {
			query: "住宿费报销标准",
			policyMode: "compare",
			now: V2,
		});
		expect(result.hits).toHaveLength(0);
		expect(result.notice).toContain("compare 未启用");
	});
});
