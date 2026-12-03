import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import * as XLSX from "xlsx";
import type { IWorksheetData } from "@univerjs/core";
import { readWorkbookModel } from "./read-workbook";
import { patchWorkbook } from "./patch-workbook";
import { parseOoxmlCharts } from "./ooxml-charts";
import type { WorkbookSnapshot } from "./types";

const SAMPLE = "/Users/liuweipeng/.officeBuddy-dev/workspace/数据分析报表/浪潮软件2026H1财报分析.xlsx";

describe("端到端：8 张图表导入 → 编辑源数据 → 保真保存 → 再打开", () => {
	it("全流程不改变图表数量/类型/引用，且源数据更新被写回", async () => {
		let original: Uint8Array;
		try { original = new Uint8Array(readFileSync(SAMPLE)); } catch { return; }

		// 1. 导入
		const model = await readWorkbookModel(original);
		expect(model.charts).toHaveLength(8);
		expect(model.features).not.toContain("charts");
		expect(model.originalBytes).toBeDefined();

		// 2. 编辑历史趋势 sheet (sheet-4) B6 单元格（图表数据源）
		const snapshot = model.snapshot as WorkbookSnapshot;
		const sheets = snapshot.sheets as Record<string, Partial<IWorksheetData>>;
		const target = sheets["sheet-4"]!;
		const cellData = target.cellData as Record<number, Record<number, { v?: number; t?: number; f?: string }>>;
		cellData[5] ??= {};
		cellData[5][1] = { v: 999.99, t: 2 };

		// 3. 补丁保存
		const saved = patchWorkbook(original, snapshot);
		const chartsAfter = parseOoxmlCharts(unzipSync(saved.bytes));
		expect(chartsAfter.summary.count).toBe(8);
		expect(chartsAfter.summary.byType).toEqual({ bar: 6, line: 1, doughnut: 1 });

		// 4. 用独立读取器复核：工作簿可打开，数据已更新，图表部件仍在
		const wb = XLSX.read(saved.bytes, { type: "array" });
		expect(wb.SheetNames).toHaveLength(7);
		expect(wb.Sheets["历史趋势"]?.B6?.v).toBe(999.99);
		const entries = unzipSync(saved.bytes);
		expect(entries["xl/charts/chart1.xml"]).toBeDefined();
		expect(entries["xl/drawings/drawing1.xml"]).toBeDefined();
		expect(strContains(entries["xl/charts/chart1.xml"], "历史趋势!$B$6:$B$11")).toBe(true);

		// 5. 再读回模型，图表仍在
		const reread = await readWorkbookModel(saved.bytes);
		expect(reread.charts).toHaveLength(8);
	});
});

function strContains(bytes: Uint8Array, text: string): boolean {
	return new TextDecoder().decode(bytes).includes(text);
}
