import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readWikiDocumentId, serializeWikiPage, type WikiFrontmatter } from "../src/index.js";

const fm = (over: Partial<WikiFrontmatter> = {}): WikiFrontmatter => ({
	id: "doc-42",
	source: "wiki",
	source_path: "政策/报销手册.md",
	source_hash: "h1",
	tags: ["政策"],
	title: "报销手册",
	summary: "",
	created_at: "2026-01-01T00:00:00.000Z",
	updated_at: "2026-01-01T00:00:00.000Z",
	orphaned_at: null,
	...over,
});

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "kb-doc-id-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("readWikiDocumentId", () => {
	it("从合法 wiki 页读出 frontmatter.id", async () => {
		const dir = await makeTempDir();
		const page = join(dir, "page.md");
		await writeFile(page, serializeWikiPage(fm(), "正文"), "utf-8");
		expect(await readWikiDocumentId(page)).toBe("doc-42");
	});

	it("文件不存在返回 undefined，不抛错", async () => {
		const dir = await makeTempDir();
		expect(await readWikiDocumentId(join(dir, "missing.md"))).toBeUndefined();
	});

	it("frontmatter 损坏返回 undefined，不抛错", async () => {
		const dir = await makeTempDir();
		const page = join(dir, "broken.md");
		await writeFile(page, "---\nnot: valid frontmatter\n---\n正文", "utf-8");
		expect(await readWikiDocumentId(page)).toBeUndefined();
	});
});
