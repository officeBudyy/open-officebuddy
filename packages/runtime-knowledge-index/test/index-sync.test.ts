import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	getIndexStats,
	type IndexablePage,
	type IndexSyncResult,
	openKnowledgeIndex,
	resetKnowledgeIndex,
	searchKnowledge,
	syncKnowledgeIndex,
} from "../src/index.js";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-index-sync-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function page(
	id: string,
	body: string,
	options: { sourceHash?: string; sourcePath?: string; title?: string } = {},
): IndexablePage {
	const sourcePath = options.sourcePath ?? `default_kb/${id}.md`;
	return {
		frontmatter: {
			id,
			source: "default_kb",
			source_path: sourcePath,
			source_hash: options.sourceHash ?? `raw-${id}-v1`,
			title: options.title ?? id,
			summary: "",
			tags: ["政策"],
			created_at: "2026-01-01T00:00:00.000Z",
			updated_at: "2026-01-01T00:00:00.000Z",
		},
		body,
		path: `${id}.md`,
	};
}

async function sync(
	pages: IndexablePage[],
	raws?: Array<{ source_path: string; source_hash: string }>,
): Promise<IndexSyncResult> {
	return syncKnowledgeIndex({ root, pages, raws });
}

describe("知识库索引同步", () => {
	it("首次导入后可用 FTS5 检索中文并获得引用定位", async () => {
		const result = await sync([
			page("travel", "# 差旅管理办法\n\n## 第二章 报销\n住宿费报销标准为每个工作日 500 元。"),
		]);
		expect(result.newVersions).toBe(1);
		expect(result.blocks).toBeGreaterThan(0);
		const hits = await searchKnowledge({ root, query: "住宿费报销标准", mode: "keyword" });
		expect(hits.length).toBeGreaterThan(0);
		expect(hits[0].title).toBe("travel");
		expect(hits[0].sourcePath).toContain("travel.md");
		expect(hits[0].sourceLocator).toContain(":L");
	});

	it("重复同步不生成重复版本，内容变化才建新版本并替代旧版本", async () => {
		const first = page("policy", "# 政策\n\n报销标准为 100 元。");
		await sync([first]);
		const second = await sync([first]);
		expect(second.newVersions).toBe(0);
		expect(second.unchanged).toBe(1);
		const changed = page("policy", "# 政策\n\n报销标准为 200 元。", { sourceHash: "raw-policy-v2" });
		const third = await sync([changed]);
		expect(third.newVersions).toBe(1);
		const index = await openKnowledgeIndex(root);
		const versions = index.db
			.prepare("SELECT version_no, status FROM document_version ORDER BY version_no")
			.all() as Array<{
			version_no: number;
			status: string;
		}>;
		expect(versions).toEqual([
			{ version_no: 1, status: "superseded" },
			{ version_no: 2, status: "active" },
		]);
		index.close();
	});

	it("文件只移动路径时不重新解析，也不产生新版本", async () => {
		const moved = page("doc", "# 说明\n\n内容保持不动。", {
			sourceHash: "raw-doc-v1",
			sourcePath: "default_kb/new/path.md",
		});
		await sync([page("doc", "# 说明\n\n内容保持不动。", { sourceHash: "raw-doc-v1" })]);
		const result = await sync([moved]);
		expect(result.moved).toBe(1);
		expect(result.newVersions).toBe(0);
		const index = await openKnowledgeIndex(root);
		const row = index.db.prepare("SELECT source_path FROM document WHERE id = 'doc'").get() as {
			source_path: string;
		};
		expect(row.source_path).toBe("default_kb/new/path.md");
		index.close();
	});

	it("删除文件后默认不出现在检索结果，但保留历史版本", async () => {
		await sync([page("removed", "# 废弃说明\n\n这是一份会被删除的资料。")]);
		expect((await searchKnowledge({ root, query: "废弃说明", mode: "keyword" })).length).toBeGreaterThan(0);
		const result = await sync([]);
		expect(result.deleted).toBe(1);
		expect(await searchKnowledge({ root, query: "废弃说明", mode: "keyword" })).toEqual([]);
		const index = await openKnowledgeIndex(root);
		const row = index.db.prepare("SELECT status, deleted_at FROM document WHERE id = 'removed'").get() as {
			status: string;
			deleted_at: string;
		};
		expect(row.status).toBe("deleted");
		expect(row.deleted_at).not.toBeNull();
		index.close();
	});

	it("相同内容但不同逻辑文档登记为候选重复，需人工确认", async () => {
		const raws = [
			{ source_path: "default_kb/a.md", source_hash: "same-raw" },
			{ source_path: "default_kb/b.md", source_hash: "same-raw" },
		];
		const result = await sync(
			[
				page("a", "# 相同资料\n\n内容一致。", { sourceHash: "same-raw" }),
				page("b", "# 相同资料\n\n内容一致。", { sourceHash: "same-raw" }),
			],
			raws,
		);
		expect(result.issues.some((issue) => issue.stage === "duplicate_candidate")).toBe(true);
		const index = await openKnowledgeIndex(root);
		const relation = index.db.prepare("SELECT relation_type FROM document_relation").get() as {
			relation_type: string;
		};
		expect(relation.relation_type).toBe("duplicate_candidate");
		index.close();
	});

	it("sidecar 政策元数据变化时原地更新版本字段，不产生新版本", async () => {
		const doc = page("policy", "# 住宿费报销手册\n\n住宿费报销标准为每个工作日五百元。");
		await syncKnowledgeIndex({
			root,
			pages: [doc],
			policyMetadata: { policy: { revisionLabel: "V1", effectiveFrom: "2024-01-01" } },
		});
		const updated = await syncKnowledgeIndex({
			root,
			pages: [doc],
			policyMetadata: { policy: { revisionLabel: "V1", effectiveFrom: "2024-01-01", effectiveTo: "2025-03-31" } },
		});
		expect(updated.newVersions).toBe(0);
		expect(updated.metadataUpdated).toBe(1);
		const index = await openKnowledgeIndex(root);
		const versions = index.db.prepare("SELECT COUNT(*) AS n FROM document_version").get() as { n: number };
		const row = index.db
			.prepare("SELECT revision_label, effective_from, effective_to FROM document_version")
			.get() as { revision_label: string; effective_from: string; effective_to: string };
		expect(versions.n).toBe(1);
		expect(row).toEqual({ revision_label: "V1", effective_from: "2024-01-01", effective_to: "2025-03-31" });
		index.close();
	});

	it("索引统计与数据库重建可用", async () => {
		await sync([page("doc", "# 文档\n\n内容。")]);
		const stats = await getIndexStats(root);
		expect(stats.available).toBe(true);
		expect(stats.documents).toBe(1);
		expect(stats.ftsBlocks).toBeGreaterThan(0);
		expect(stats.fts5).toBe(true);
		expect(stats.databaseBytes).toBeGreaterThan(0);
		const backup = resetKnowledgeIndex(root);
		expect(backup).toContain("backups");
		const after = await getIndexStats(root);
		expect(after.available).toBe(false);
	});
});
