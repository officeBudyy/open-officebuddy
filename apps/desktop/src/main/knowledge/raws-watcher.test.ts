import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	root: "",
	processing: false,
	maintenanceCalls: 0,
	syncCalls: 0,
}));

vi.mock("./poller.js", () => ({
	isKnowledgeProcessing: () => state.processing,
	runKnowledgeMaintenance: async <T>(fn: (root: string) => Promise<T>): Promise<T> => {
		state.maintenanceCalls += 1;
		return fn(join(state.root, "knowledges"));
	},
}));

vi.mock("./embedding-provider.js", () => ({
	getKnowledgeEmbeddingProvider: async () => undefined,
}));

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("@astravia/runtime-knowledge", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@astravia/runtime-knowledge")>();
	return {
		...actual,
		syncKnowledgeIndexes: async () => {
			state.syncCalls += 1;
			return { indexed: 0, deleted: 0, failed: [] };
		},
	};
});

import { reconcileDeletedSources, requestRawsReconcile, stopRawsWatcher } from "./raws-watcher.js";

const FRONTMATTER = (sourcePath: string) => `---
id: page-${sourcePath.replace(/[^\w]/g, "-")}
source: default_kb
source_path: ${sourcePath}
source_hash: abc123
tags:
  - 报销
title: 住宿费标准
summary: 住宿费报销上限说明。
created_at: 2026-01-01T00:00:00.000Z
updated_at: 2026-01-01T00:00:00.000Z
orphaned_at: null
---

住宿费报销上限为六百元。
`;

async function seed(root: string, sourcePath: string, pagePath: string): Promise<void> {
	await mkdir(join(root, "knowledges", "raws", "default_kb"), { recursive: true });
	await writeFile(join(root, "knowledges", "raws", sourcePath), "住宿费报销上限为六百元。", "utf8");
	await mkdir(join(root, "knowledges", "wiki", "default_kb"), { recursive: true });
	await writeFile(join(root, "knowledges", "wiki", pagePath), FRONTMATTER(sourcePath), "utf8");
}

async function wikiPages(root: string): Promise<string[]> {
	try {
		return await readdir(join(root, "knowledges", "wiki", "default_kb"));
	} catch {
		return [];
	}
}

describe("knowledge raws watcher", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "knowledge-raws-watcher-"));
		state.root = root;
		state.processing = false;
		state.maintenanceCalls = 0;
		state.syncCalls = 0;
	});

	afterEach(async () => {
		await stopRawsWatcher();
		vi.useRealTimers();
		await rm(root, { recursive: true, force: true });
	});

	it("removes the derived wiki page once its source file disappears", async () => {
		await seed(root, "default_kb/住宿标准.md", "default_kb/住宿标准.md");
		// 源文件被 Finder 删除（wiki 页仍在）。
		await rm(join(root, "knowledges", "raws", "default_kb", "住宿标准.md"), { force: true });

		await expect(reconcileDeletedSources()).resolves.toEqual({ deleted: 1 });

		expect(await wikiPages(root)).toEqual([]);
		expect(state.syncCalls).toBe(1);
	});

	it("keeps the wiki page while its source file still exists", async () => {
		await seed(root, "default_kb/住宿标准.md", "default_kb/住宿标准.md");

		await expect(reconcileDeletedSources()).resolves.toEqual({ deleted: 0 });

		expect(await wikiPages(root)).toEqual(["住宿标准.md"]);
		expect(state.syncCalls).toBe(0);
	});

	it("defers reconciliation until an in-flight processing round finishes", async () => {
		vi.useFakeTimers();
		await seed(root, "default_kb/住宿标准.md", "default_kb/住宿标准.md");
		await rm(join(root, "knowledges", "raws", "default_kb", "住宿标准.md"), { force: true });
		state.processing = true;

		requestRawsReconcile();
		await vi.advanceTimersByTimeAsync(800);
		expect(state.maintenanceCalls).toBe(0);

		await vi.advanceTimersByTimeAsync(3000);
		expect(state.maintenanceCalls).toBe(0);
		expect(await wikiPages(root)).toEqual(["住宿标准.md"]);

		state.processing = false;
		await vi.advanceTimersByTimeAsync(3000);
		expect(state.maintenanceCalls).toBe(1);
		// 对账内部是真实文件 I/O，假计时器不会替我们等它完成，改用真实时间轮询。
		vi.useRealTimers();
		for (let i = 0; i < 100 && (await wikiPages(root)).length > 0; i += 1) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		expect(await wikiPages(root)).toEqual([]);
	});
});
