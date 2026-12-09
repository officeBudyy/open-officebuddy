import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	buildKnowledgeContext,
	type EmbeddingProvider,
	type IndexablePage,
	resolvePolicyWindow,
	searchKnowledge,
	syncKnowledgeIndex,
} from "../src/index.js";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "kb-index-search-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	delete process.env.ASTRAVIA_KB_INDEX_ENABLED;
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
			tags: ["制度"],
		},
		body,
		path: `${id}.md`,
	};
}

/** character-bag 向量：相同字词得到相近向量，便于测试混合召回路。 */
const fakeEmbedding: EmbeddingProvider = {
	id: "test-char-bag",
	modelName: "char-bag",
	dimension: 8,
	async embed(texts: readonly string[]): Promise<number[][]> {
		return texts.map((text) => {
			const vector = new Array<number>(8).fill(0);
			for (const char of text) vector[char.codePointAt(0)! % 8] += 1;
			const norm = Math.hypot(...vector) || 1;
			return vector.map((value) => value / norm);
		});
	},
};

describe("混合检索与问答上下文", () => {
	it("语义模式可用时返回向量命中，关闭向量后退化为 FTS5", async () => {
		await syncKnowledgeIndex({
			root,
			pages: [page("reimburse", "# 报销制度\n\n住宿费报销标准为每个工作日五百元。\n交通费需要凭票据报销。")],
			embeddingProvider: fakeEmbedding,
		});
		const semantic = await searchKnowledge({
			root,
			query: "出差住宿费报销标准",
			mode: "semantic",
			embeddingProvider: fakeEmbedding,
		});
		expect(semantic.length).toBeGreaterThan(0);
		expect(semantic[0].vectorScore).toBeGreaterThan(0);
		const ftsOnly = await searchKnowledge({
			root,
			query: "住宿费报销标准",
			mode: "hybrid",
			ftsOnly: true,
		});
		expect(ftsOnly.length).toBeGreaterThan(0);
		expect(ftsOnly[0].lexicalScore).toBeGreaterThan(0);
	});

	it("混合模式同时给出两路分数并生成带引用编号的上下文", async () => {
		await syncKnowledgeIndex({
			root,
			pages: [page("policy", "# 费用管理办法\n\n## 住宿\n住宿费报销标准为 500 元。")],
			embeddingProvider: fakeEmbedding,
		});
		const hits = await searchKnowledge({
			root,
			query: "住宿费报销标准",
			mode: "hybrid",
			embeddingProvider: fakeEmbedding,
		});
		expect(hits.length).toBeGreaterThan(0);
		expect(hits[0].lexicalScore).toBeDefined();
		expect(hits[0].vectorScore).toBeDefined();
		const context = buildKnowledgeContext(hits);
		expect(context).toContain("[1] 依据：");
		expect(context).toContain("来源：");
		expect(context).toContain("当前有效");
	});

	it("同一 source_path 的内容变更只保留新版本在默认检索中", async () => {
		await syncKnowledgeIndex({
			root,
			pages: [page("reimburse", "# 报销制度\n\n住宿费报销标准为六百元。")],
		});
		await syncKnowledgeIndex({
			root,
			pages: [page("reimburse", "# 报销制度\n\n住宿费报销标准为四百元。")],
		});

		const current = await searchKnowledge({ root, query: "住宿费报销标准", mode: "keyword" });
		expect(current).toHaveLength(1);
		expect(current[0]?.content).toContain("四百元");
		expect(current[0]?.content).not.toContain("六百元");
	});

	it("政策有效期过滤：默认只返回当前有效版本，历史时点可查到旧版本", async () => {
		await syncKnowledgeIndex({
			root,
			pages: [page("travel", "# 差旅管理办法\n\n旧版住宿标准为 300 元。")],
			policyMetadata: {
				travel: { revisionLabel: "v1", effectiveFrom: "2024-01-01", effectiveTo: "2024-12-31" },
			},
		});
		const current = await searchKnowledge({ root, query: "住宿标准", mode: "keyword" });
		expect(current).toEqual([]);
		const historical = await searchKnowledge({
			root,
			query: "住宿标准",
			mode: "keyword",
			policyMode: "as-of",
			asOf: "2024-06-01",
		});
		expect(historical.length).toBeGreaterThan(0);
		expect(historical[0].versionStatus).toBe("expired");
	});

	it("问题含年份与‘当时’时自动切换历史时点", () => {
		const resolved = resolvePolicyWindow({ root, query: "2024年当时的住宿标准是多少" });
		expect(resolved.policyMode).toBe("as-of");
		expect(resolved.asOf).toBe("2024-12-31");
	});

	it("feature flag 关闭时检索返回空、同步抛出明确错误", async () => {
		await syncKnowledgeIndex({ root, pages: [page("doc", "# 文档\n\n内容。")] });
		process.env.ASTRAVIA_KB_INDEX_ENABLED = "0";
		expect(await searchKnowledge({ root, query: "内容" })).toEqual([]);
		await expect(syncKnowledgeIndex({ root, pages: [] })).rejects.toThrow("ASTRAVIA_KB_INDEX_ENABLED=0");
	});
});
