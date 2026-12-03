import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import type { IWorksheetData } from "@univerjs/core";
import { LocaleType } from "@univerjs/core";
import { patchWorkbook } from "./patch-workbook";
import { parseOoxmlCharts } from "./ooxml-charts";
import { readWorkbookModel } from "./read-workbook";
import type { WorkbookSnapshot } from "./types";

const SAMPLE_PATH = "/Users/liuweipeng/.officeBuddy-dev/workspace/数据分析报表/浪潮软件2026H1财报分析.xlsx";

function readBytes(path: string): Uint8Array | null {
	try {
		return new Uint8Array(readFileSync(path));
	} catch {
		return null;
	}
}

describe("patchWorkbook", () => {
	it("真实样例：保存后 8 张图表与 drawing 部件完整保留", () => {
		const original = readBytes(SAMPLE_PATH);
		if (!original) return;

		const before = parseOoxmlCharts(unzipSync(original));

		const snapshot: WorkbookSnapshot = {
			id: "workbook",
			name: "测试",
			locale: LocaleType.ZH_CN,
			sheetOrder: ["sheet-1"],
			sheets: {
				"sheet-1": {
					id: "sheet-1",
					name: "核心指标",
					cellData: { 0: { 0: { v: "补丁测试值", t: 1 } } },
				} as Partial<IWorksheetData>,
			},
		};

		const result = patchWorkbook(original, snapshot);
		const entries = unzipSync(result.bytes);
		const after = parseOoxmlCharts(entries);

		expect(after.summary.count).toBe(before.summary.count);
		expect(after.summary.count).toBe(8);
		expect(entries["xl/charts/chart1.xml"]).toBeDefined();
		expect(entries["xl/drawings/drawing1.xml"]).toBeDefined();
		expect(entries["xl/styles.xml"]).toBeDefined();

		const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]);
		expect(sheetXml).toContain("补丁测试值");
	});

	it("保留原有样式索引，写入新单元格使用默认样式", () => {
		const original = readBytes(SAMPLE_PATH);
		if (!original) return;

		// A1 在原文件里是 s="1" 的共享字符串。
		const snapshot: WorkbookSnapshot = {
			id: "workbook",
			name: "测试",
			locale: LocaleType.ZH_CN,
			sheetOrder: ["sheet-1"],
			sheets: {
				"sheet-1": {
					id: "sheet-1",
					name: "核心指标",
					cellData: { 0: { 0: { v: 123, t: 2 } } },
				} as Partial<IWorksheetData>,
			},
		};

		const result = patchWorkbook(original, snapshot);
		const sheetXml = strFromU8(unzipSync(result.bytes)["xl/worksheets/sheet1.xml"]);
		expect(sheetXml).toMatch(/<c s="1" r="A1"[^>]*><v>123<\/v><\/c>/);
	});

	it("写入的公式与缓存值能被重新读出，且不破坏原图表", async () => {
		const original = readBytes(SAMPLE_PATH);
		if (!original) return;

		const base = await readWorkbookModel(original);
		const snapshot = base.snapshot as WorkbookSnapshot;
		const sheets = snapshot.sheets as Record<string, Partial<IWorksheetData>>;
		const target = sheets["sheet-4"];
		if (!target) return;
		const cellData = (target.cellData ?? {}) as Record<number, Record<number, { v?: number; t?: number; f?: string }>>;
		cellData[5] ??= {};
		cellData[5][1] = { v: 999, t: 2, f: "=SUM(B6:B10)" };

		const result = patchWorkbook(original, snapshot);
		const reread = await readWorkbookModel(result.bytes);
		const rereadSheets = reread.snapshot.sheets as Record<string, Partial<IWorksheetData>>;
		const rereadCell = (rereadSheets["sheet-4"]?.cellData as Record<number, Record<number, { f?: string; v?: number }>>)?.[5]?.[1];
		expect(rereadCell?.f).toBe("=SUM(B6:B10)");
		expect(rereadCell?.v).toBe(999);
		expect(parseOoxmlCharts(unzipSync(result.bytes)).summary.count).toBe(8);
	});

	it("新增行与新增列不会破坏原有 sheetData 结构", () => {
		const original = readBytes(SAMPLE_PATH);
		if (!original) return;

		const snapshot: WorkbookSnapshot = {
			id: "workbook",
			name: "测试",
			locale: LocaleType.ZH_CN,
			sheetOrder: ["sheet-1"],
			sheets: {
				"sheet-1": {
					id: "sheet-1",
					name: "核心指标",
					cellData: { 500: { 20: { v: "新单元格", t: 1 } } },
				} as Partial<IWorksheetData>,
			},
		};

		const result = patchWorkbook(original, snapshot);
		const sheetXml = strFromU8(unzipSync(result.bytes)["xl/worksheets/sheet1.xml"]);
		expect(sheetXml).toContain('<row r="501"><c r="U501"');
		expect(sheetXml).toContain("新单元格");
	});
});
