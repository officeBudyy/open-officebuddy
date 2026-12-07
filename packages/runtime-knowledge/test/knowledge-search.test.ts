import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	buildKnowledgeAnswerContext,
	queryKnowledge,
	scanWikiPages,
	syncKnowledgeIndexes,
	writeKnowledgePage,
} from "../src/index.js";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-query-wrapper-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	delete process.env.ASTRAVIA_KB_INDEX_ENABLED;
});

const NOW = "2026-12-01T00:00:00.000Z";

async function writePolicy(): Promise<void> {
	await writeKnowledgePage(
		root,
		{
			path: "policies/travel.md",
			source: "default_kb",
			source_path: "default_kb/travel.pdf",
			source_hash: "travel-raw-v1",
			title: "差旅管理办法",
			summary: "差旅报销相关规定",
			tags: ["制度", "差旅"],
			body: "# 差旅管理办法\n\n## 住宿标准\n住宿费报销标准为 500 元。",
		},
		NOW,
	);
}

describe("统一知识查询入口", () => {
	it("索引未初始化时退回原有标签查询", async () => {
		await writePolicy();
		const result = await queryKnowledge(root, { query: "住宿费", filters: { tags: ["差旅"] } });
		expect(result.source).toBe("tags");
		expect(result.hits[0].title).toBe("差旅管理办法");
	});

	it("同步索引后返回带来源定位的块，并可组装引用上下文", async () => {
		await writePolicy();
		const sync = await syncKnowledgeIndexes(root);
		expect(sync.newVersions).toBe(1);
		const result = await queryKnowledge(root, { query: "住宿费报销标准", mode: "keyword" });
		expect(result.source).toBe("index");
		expect(result.hits.length).toBeGreaterThan(0);
		expect(result.hits[0].sourcePath).toBe("default_kb/travel.pdf");
		expect(result.hits[0].sourceLocator).toContain(":L");
		const context = await buildKnowledgeAnswerContext(result.hits);
		expect(context).toContain("差旅管理办法");
		expect(context).toContain("来源：");
	});

	it("自动读取 policy-metadata.json 并用于政策有效期过滤", async () => {
		await writePolicy();
		const { pages } = await scanWikiPages(root);
		const documentId = pages[0].frontmatter.id;
		writeFileSync(
			join(root, "policy-metadata.json"),
			JSON.stringify({
				[documentId]: { revisionLabel: "V1", effectiveFrom: "2024-01-01", effectiveTo: "2025-03-31" },
			}),
			"utf8",
		);
		await syncKnowledgeIndexes(root);

		// 默认当前时点：已过有效期，不应返回。
		const current = await queryKnowledge(root, {
			query: "住宿费报销标准",
			mode: "keyword",
			policyMode: "current",
			now: "2026-12-01T00:00:00.000Z",
		});
		expect(current.hits.length).toBe(0);

		// 指定历史日期：应命中 sidecar 标注的有效期内文档。
		const historical = await queryKnowledge(root, {
			query: "住宿费报销标准",
			mode: "keyword",
			policyMode: "as-of",
			asOf: "2024-06-30",
		});
		expect(historical.hits.length).toBeGreaterThan(0);
		expect(historical.hits[0].revisionLabel).toBe("V1");
	});

	it("semantic 模式没有 provider 时明确提示，不静默伪装为语义检索", async () => {
		await writePolicy();
		const result = await queryKnowledge(root, { query: "住宿费标准", mode: "semantic" });
		expect(result.hits).toHaveLength(0);
		expect(result.notice).toContain("未配置 embedding provider");
	});

	it("feature flag 关闭时仍然可用（退回标签查询）", async () => {
		await writePolicy();
		process.env.ASTRAVIA_KB_INDEX_ENABLED = "0";
		const result = await queryKnowledge(root, { query: "差旅", filters: { tags: ["制度"] } });
		expect(result.source).toBe("tags");
		expect(result.hits.length).toBe(1);
	});
});
