/** P1-2：跨版本块与向量复用，只重新生成真正变化的块。 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	checkBlockConsistency,
	type EmbeddingProvider,
	type IndexablePage,
	openKnowledgeIndex,
	syncKnowledgeIndex,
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

function countingProvider(dimension = 4): EmbeddingProvider & { calls: string[] } {
	return {
		id: "test-model",
		modelName: "test-model",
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

const BODY_V1 = "# 住宿费报销手册\n\n## 标准\n住宿费为每个工作日六百元。\n\n## 流程\n提交发票后由经理审批。";
const BODY_V2 = "# 住宿费报销手册\n\n## 标准\n住宿费为每个工作日四百元。\n\n## 流程\n提交发票后由经理审批。";

describe("跨版本块与向量复用", () => {
	it("只改一段时未变块复用旧块身份，embedding 只生成变化块", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-block-reuse-"));
		const provider = countingProvider();
		const first = await syncKnowledgeIndex({
			root,
			pages: [page(BODY_V1, "hash-v1")],
			embeddingProvider: provider,
			now: "2026-01-01T00:00:00.000Z",
		});
		expect(first.newVersions).toBe(1);
		expect(provider.calls.length).toBeGreaterThan(0);
		const callsAfterFirst = provider.calls.length;

		const second = await syncKnowledgeIndex({
			root,
			pages: [page(BODY_V2, "hash-v2")],
			embeddingProvider: provider,
			now: "2026-06-01T00:00:00.000Z",
		});
		expect(second.newVersions).toBe(1);
		expect(second.crossVersionReusedBlocks).toBeGreaterThan(0);

		const handle = await openKnowledgeIndex(root);
		try {
			const reused = handle.db
				.prepare("SELECT COUNT(*) AS n FROM content_block WHERE parent_block_id IS NOT NULL")
				.get() as { n: number };
			expect(reused.n).toBeGreaterThan(0);
			const consistency = checkBlockConsistency(handle.db);
			expect(consistency.consistent).toBe(true);
			expect(consistency.reusedAcrossVersions).toBeGreaterThan(0);
		} finally {
			handle.close();
		}
		// 未变块命中 embedding_cache，不应再次调用远程服务；只重算变化块。
		expect(provider.calls.length - callsAfterFirst).toBeLessThan(callsAfterFirst);
	});

	it("重复同步同一版本不新增块、不重复向量", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-block-reuse-idem-"));
		const provider = countingProvider();
		const input = { root, pages: [page(BODY_V1, "hash-v1")], embeddingProvider: provider };
		await syncKnowledgeIndex({ ...input, now: "2026-01-01T00:00:00.000Z" });
		const again = await syncKnowledgeIndex({ ...input, now: "2026-01-01T00:00:00.000Z" });
		expect(again.unchanged).toBe(1);
		expect(again.newVersions).toBe(0);
		const handle = await openKnowledgeIndex(root);
		try {
			const consistency = checkBlockConsistency(handle.db);
			expect(consistency.blocks).toBe(consistency.ftsRows);
			expect(consistency.consistent).toBe(true);
		} finally {
			handle.close();
		}
	});
});
