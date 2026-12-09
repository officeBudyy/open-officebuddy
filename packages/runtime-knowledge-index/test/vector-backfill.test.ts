/** P1-1：embedding 历史回填、模型切换检测与向量覆盖率。 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	backfillIndexVectors,
	type EmbeddingProvider,
	getIndexStats,
	type IndexablePage,
	openKnowledgeIndex,
	syncKnowledgeIndex,
	vectorCoverage,
} from "../src/index.js";

function page(body: string, hash: string, id = "doc-1"): IndexablePage {
	return {
		frontmatter: {
			id,
			source: "default_kb",
			source_path: "default_kb/manual.pdf",
			source_hash: hash,
			title: "住宿费报销手册",
			summary: "住宿费标准",
			tags: ["财务"],
		},
		body,
		path: "manual.md",
	};
}

function countingProvider(id = "test-model", dimension = 4): EmbeddingProvider & { calls: string[] } {
	return {
		id,
		modelName: id,
		dimension,
		calls: [],
		async embed(texts) {
			this.calls.push(...texts);
			return texts.map((text) => {
				const vector = new Array(dimension).fill(0);
				for (const char of text) vector[char.codePointAt(0)! % dimension] += 1;
				const norm = Math.hypot(...vector) || 1;
				return vector.map((value) => value / norm);
			});
		},
	};
}

const BODY = "# 住宿费报销手册\n\n## 标准\n住宿费为每个工作日六百元。\n\n## 流程\n提交发票后由经理审批。";

describe("向量覆盖率与历史回填", () => {
	it("纯 FTS5 建库后覆盖率应在切换 embedding 时显示缺口，回填后补齐", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-vector-backfill-"));
		// 先按关键词模式建立索引：没有 embedding provider，内容块都没有向量。
		await syncKnowledgeIndex({ root, pages: [page(BODY, "hash-v1")], now: "2026-01-01T00:00:00.000Z" });

		const before = await getIndexStats(root);
		expect(before.available).toBe(true);
		expect(before.blocks).toBeGreaterThan(0);
		expect(before.missingVectors).toBe(before.blocks);

		const provider = countingProvider();
		const result = await backfillIndexVectors(root, provider);
		expect(result.missing).toBe(before.blocks);
		expect(result.embedded).toBe(before.blocks);
		expect(result.remaining).toBe(0);
		expect(result.error).toBeUndefined();

		const after = await getIndexStats(root);
		expect(after.missingVectors).toBe(0);
		expect(after.vectorCoverage).toBe(1);
		expect(after.vectors).toBe(before.blocks);
		expect(after.activeModelId).toBe(provider.id);
	});

	it("回填命中 embedding 缓存时不重复请求远程服务", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-vector-cache-"));
		await syncKnowledgeIndex({ root, pages: [page(BODY, "hash-v1")], now: "2026-01-01T00:00:00.000Z" });

		const first = countingProvider();
		await backfillIndexVectors(root, first);
		const requestsAfterFirst = first.calls.length;
		expect(requestsAfterFirst).toBeGreaterThan(0);

		// 再次回填：已没有缺向量的块，不做任何远程调用。
		const second = countingProvider();
		const repeat = await backfillIndexVectors(root, second);
		expect(repeat.missing).toBe(0);
		expect(repeat.embedded).toBe(0);
		expect(second.calls).toHaveLength(0);
	});

	it("切换到不同维度的模型：旧向量清空，覆盖率归零并可重新回填", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-vector-switch-"));
		const small = countingProvider("model-a", 4);
		await syncKnowledgeIndex({
			root,
			pages: [page(BODY, "hash-v1")],
			embeddingProvider: small,
			now: "2026-01-01T00:00:00.000Z",
		});
		const before = await getIndexStats(root);
		expect(before.missingVectors).toBe(0);
		expect(before.vectorModels?.some((model) => model.modelId === "model-a" && model.active)).toBe(true);

		// 同 id 改变维度：旧维度向量与新维度不兼容，必须清空并在覆盖率上暴露。
		const bigger = countingProvider("model-a", 8);
		const backfilled = await backfillIndexVectors(root, bigger);
		expect(backfilled.embedded).toBe(before.blocks);
		const after = await getIndexStats(root);
		expect(after.missingVectors).toBe(0);
		expect(after.vectorModels?.find((model) => model.modelId === "model-a")?.dimension).toBe(8);
	});

	it("切换模型后同步即使没有新块，也会把 active model 指向新模型并标出待回填", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-vector-model-change-"));
		await syncKnowledgeIndex({
			root,
			pages: [page(BODY, "hash-v1")],
			embeddingProvider: countingProvider("model-a", 4),
			now: "2026-01-01T00:00:00.000Z",
		});

		// 同一个文档内容不变，只把 provider 换成另一个模型。
		const result = await syncKnowledgeIndex({
			root,
			pages: [page(BODY, "hash-v1")],
			embeddingProvider: countingProvider("model-b", 4),
			now: "2026-01-02T00:00:00.000Z",
		});
		expect(result.newVersions).toBe(0);

		const handle = await openKnowledgeIndex(root, { readOnly: true });
		try {
			const coverage = vectorCoverage(handle.db, "model-b");
			expect(coverage.missing).toBeGreaterThan(0);
			expect(coverage.ratio).toBe(0);
		} finally {
			handle.close();
		}

		const stats = await getIndexStats(root);
		expect(stats.activeModelId).toBe("model-b");
		expect(stats.missingVectors).toBeGreaterThan(0);
		expect(stats.vectorCoverage).toBe(0);
	});
});
