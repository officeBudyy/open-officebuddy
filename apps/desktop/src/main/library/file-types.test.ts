import { describe, expect, it } from "vitest";
import {
	classifyFile,
	IGNORED_DIR_NAMES,
	isBackupOnlyWorkbenchDirectory,
	isLibraryBackupPath,
	isVisibleLibraryFile,
	linkTablesForHtml,
	parseWorkbenchBinding,
} from "./file-types.js";

describe("文件类型识别", () => {
	it("隐藏备份目录与旧版同级 CSV 备份", () => {
		expect(IGNORED_DIR_NAMES.has(".back")).toBe(true);
		expect(isVisibleLibraryFile("工作台-日程.csv.bak")).toBe(false);
		expect(isVisibleLibraryFile("工作台-日程.csv")).toBe(true);
		expect(isLibraryBackupPath("/资料/打工人工作台/.back/a.csv.123.bak")).toBe(true);
		expect(isLibraryBackupPath("/资料/打工人工作台-日程.csv.bak")).toBe(true);
		expect(isBackupOnlyWorkbenchDirectory("打工人工作台", [".back"], new Set(["打工人工作台"]))).toBe(true);
		expect(isBackupOnlyWorkbenchDirectory("打工人工作台", [".back", "说明.md"], new Set(["打工人工作台"]))).toBe(
			false,
		);
	});
	it("覆盖工作台常见格式", () => {
		expect(classifyFile("工作台.HTML")).toBe("html");
		expect(classifyFile("流水.CSV")).toBe("csv");
		expect(classifyFile("说明.md")).toBe("md");
		expect(classifyFile("合同.docx")).toBe("word");
		expect(classifyFile("报表.xlsx")).toBe("excel");
		expect(classifyFile("海报.png")).toBe("image");
		expect(classifyFile("未知.bin")).toBe("other");
	});
});

describe("HTML + CSV 关联规则", () => {
	const htmlPath = "/资料/工作台/打工人工作台.html";

	it("按文件名前缀关联同目录 CSV", () => {
		const tables = linkTablesForHtml(htmlPath, "", [
			"打工人工作台-今日日程.csv",
			"打工人工作台-工作日志.csv",
			"别的工作台-流水.csv",
		]);
		expect(tables.map((table) => table.name)).toEqual(["打工人工作台-今日日程.csv", "打工人工作台-工作日志.csv"]);
		expect(tables[0].path).toBe("/资料/工作台/打工人工作台-今日日程.csv");
	});

	it("HTML 内部声明优先，且能标记丢失的数据表", () => {
		const text = '<!-- officebuddy-workbench tables="设置.csv,缺失.csv" -->';
		const tables = linkTablesForHtml(htmlPath, text, ["设置.csv", "打工人工作台-今日日程.csv"]);
		expect(tables).toEqual([
			{ name: "设置.csv", path: "/资料/工作台/设置.csv" },
			{ name: "缺失.csv", path: "/资料/工作台/缺失.csv", missing: true },
		]);
	});

	it("大小写不敏感地读取绑定声明", () => {
		expect(parseWorkbenchBinding('<!-- OfficeBuddy:Workbench tables="a.csv,b.csv" -->')).toEqual(["a.csv", "b.csv"]);
	});
});
