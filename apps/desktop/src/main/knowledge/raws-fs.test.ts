import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./raws-lock.js", () => ({
	privilegedWrite: async (_dirs: string[], fn: () => Promise<unknown>) => fn(),
}));

import { addFilesToKnowledgeBase, listKnowledgeDir } from "./raws-fs.js";

describe("knowledge raw file imports", () => {
	let root: string;

	afterEach(async () => {
		if (root) await rm(root, { recursive: true, force: true });
		vi.unstubAllEnvs();
	});

	it("replaces a same-name file so re-import becomes an incremental update", async () => {
		root = await mkdtemp(join(tmpdir(), "knowledge-raws-fs-"));
		vi.stubEnv("ASTRAVIA_HOME", root);
		const source = join(root, "edited-policy.md");

		await writeFile(source, "住宿费报销标准为六百元。", "utf8");
		await addFilesToKnowledgeBase("default_kb", [source], false);
		await writeFile(source, "住宿费报销标准为四百元。", "utf8");
		await addFilesToKnowledgeBase("default_kb", [source], false);

		const imported = join(root, "knowledges", "raws", "default_kb", "edited-policy.md");
		expect(await readdir(join(root, "knowledges", "raws", "default_kb"))).toEqual(["edited-policy.md"]);
		expect(await readFile(imported, "utf8")).toBe("住宿费报销标准为四百元。");
	});

	it("hides OCR sidecars from the knowledge file list", async () => {
		root = await mkdtemp(join(tmpdir(), "knowledge-raws-fs-"));
		vi.stubEnv("ASTRAVIA_HOME", root);
		const dir = join(root, "knowledges", "raws", "default_kb");
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, "report.pdf"), "pdf", "utf8");
		await writeFile(join(dir, "report.pdf.ocr.json"), "ocr result", "utf8");

		const entries = await listKnowledgeDir("default_kb", "");

		expect(entries.map((entry) => entry.name)).toEqual(["report.pdf"]);
	});
});
