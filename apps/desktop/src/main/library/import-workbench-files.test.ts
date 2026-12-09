import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importWorkbenchFiles } from "./import-workbench-files.js";

const created: string[] = [];

afterEach(async () => {
	await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture(): Promise<{ source: string; destination: string; htmlPath: string }> {
	const root = await mkdtemp(join(tmpdir(), "officebuddy-workbench-"));
	created.push(root);
	const source = join(root, "generated");
	const destination = join(root, "materials");
	await Promise.all([mkdir(source), mkdir(destination)]);
	const htmlPath = join(source, "工作台.html");
	await writeFile(htmlPath, "<html><body>workbench</body></html>");
	for (const name of ["工作台-日志.csv", "工作台-日程.csv", "工作台-时效.csv"]) {
		await writeFile(join(source, name), "日期,内容\n2026-12-08,示例\n");
	}
	return { source, destination, htmlPath };
}

describe("importWorkbenchFiles", () => {
	it("把 HTML 和三张关联 CSV 一起加入资料目录", async () => {
		const { destination, htmlPath } = await fixture();
		expect(await importWorkbenchFiles(htmlPath, destination)).toBe(join(destination, "工作台.html"));
		expect((await readdir(destination)).sort()).toEqual(
			["工作台-日志.csv", "工作台-日程.csv", "工作台-时效.csv", "工作台.html"].sort(),
		);
		expect(await readFile(join(destination, "工作台-日志.csv"), "utf8")).toContain("示例");
	});

	it("遇到同名文件时不覆盖也不复制一部分", async () => {
		const { destination, htmlPath } = await fixture();
		await writeFile(join(destination, "工作台-日程.csv"), "原有数据");
		await expect(importWorkbenchFiles(htmlPath, destination)).rejects.toThrow("同名文件");
		expect(await readdir(destination)).toEqual(["工作台-日程.csv"]);
		expect(await readFile(join(destination, "工作台-日程.csv"), "utf8")).toBe("原有数据");
	});

	it("拒绝绑定到 HTML 目录外的数据表", async () => {
		const { destination, htmlPath } = await fixture();
		await writeFile(htmlPath, '<!-- officebuddy-workbench tables="../secret.csv" -->');
		await expect(importWorkbenchFiles(htmlPath, destination)).rejects.toThrow("同一目录");
		expect(await readdir(destination)).toEqual([]);
	});
});
