import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import * as XLSX from "xlsx";
import { LocaleType, type ICellData, type IStyleData, type IWorkbookData, type IWorksheetData } from "@univerjs/core";
import { readWorkbookModel } from "./read-workbook";
import { writeWorkbookModel } from "./write-workbook";
import type { WorkbookSnapshot } from "./types";

/**
 * 离线往返验证：构造快照 → 写 xlsx → 读回快照，逐项核对
 * 值/公式/数字格式/样式/合并/冻结/行列尺寸/隐藏与工作表属性。
 * 另用 SheetJS 做一次独立复核，避免「自己写的 reader 和 writer 互相将错就错」。
 */

const SAMPLE_PATH = "/Users/liuweipeng/Desktop/workspace/openbuddy/outputs/office-edit-verify/客户拜访台账-原始.xlsx";

function makeSnapshot(): WorkbookSnapshot {
	const styles: Record<string, Partial<IStyleData>> = {
		s0: { ff: "等线", fs: 14, bl: 1, cl: { rgb: "#FFFFFF" }, bg: { rgb: "#2E5C8A" }, ht: 2, vt: 2 },
		s1: { bl: 1, bg: { rgb: "#DDEBF7" }, bd: { b: { s: 2, cl: { rgb: "#2E5C8A" } } }, ht: 2 },
		s2: { n: { pattern: "#,##0" } },
		s3: { n: { pattern: "0.0%" } },
		s4: { bg: { rgb: "#FFF2CC" }, bd: { t: { s: 1, cl: { rgb: "#BFBFBF" } }, l: { s: 1, cl: { rgb: "#BFBFBF" } } } },
	};
	const sheet: Partial<IWorksheetData> = {
		id: "sheet-1",
		name: "拜访台账",
		freeze: { xSplit: 0, ySplit: 2, startRow: 2, startColumn: 0 },
		rowCount: 120,
		columnCount: 40,
		defaultRowHeight: 24,
		defaultColumnWidth: 88,
		showGridlines: 1,
		mergeData: [{ startRow: 0, startColumn: 0, endRow: 0, endColumn: 6 }],
		rowData: { 0: { h: 40 } },
		columnData: { 0: { w: 131 }, 3: { w: 98 }, 4: { hd: 1 } },
		cellData: {
			0: {
				0: { v: "2026 年第四季度 客户拜访台账", t: 1, s: "s0" },
			},
			1: {
				0: { v: "客户名称", t: 1, s: "s1" },
				1: { v: "拜访日期", t: 1, s: "s1" },
				6: { v: "转化率", t: 1, s: "s1" },
			},
			2: {
				0: { v: "华信科技", t: 1 },
				1: { v: 46264, t: 2, s: "s4" },
				3: { v: "现场拜访", t: 1 },
				4: { v: 120, t: 2, s: "s2" },
				6: { v: 0.375, t: 2, f: "=IF(E3=0,\"\",F3/E3)", s: "s3" },
			},
			7: {
				0: { v: "合计", t: 1, s: "s1" },
				4: { v: 585, t: 2, f: "=SUM(E3:E7)", s: "s2" },
			},
		},
	};
	const hiddenSheet: Partial<IWorksheetData> = {
		id: "sheet-2",
		name: "配置",
		hidden: 2,
		tabColor: "#C00000",
		rowCount: 100,
		columnCount: 26,
		cellData: { 0: { 0: { v: "internal", t: 1 } } },
	};
	return {
		id: "workbook",
		name: "客户拜访台账",
		locale: LocaleType.ZH_CN,
		styles,
		sheetOrder: ["sheet-1", "sheet-2"],
		sheets: { "sheet-1": sheet, "sheet-2": hiddenSheet },
	};
}

describe("xlsx 往返（writeWorkbookModel → readWorkbookModel）", () => {
	it("值、公式与数字格式保真", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const model = await readWorkbookModel(bytes);
		expect(model.format).toBe("xlsx");
		expect(model.features).toEqual([]);

		const sheet = model.snapshot.sheets?.["sheet-1"] as IWorksheetData | undefined;
		const read = (row: number, column: number): ICellData | undefined =>
			(sheet?.cellData as Record<number, Record<number, ICellData>> | undefined)?.[row]?.[column];

		expect(read(0, 0)?.v).toBe("2026 年第四季度 客户拜访台账");
		expect(read(2, 4)?.v).toBe(120);
		expect(read(2, 6)?.f).toBe('=IF(E3=0,"",F3/E3)');
		expect(read(2, 6)?.v).toBe(0.375);
		expect(read(7, 4)?.f).toBe("=SUM(E3:E7)");
		expect(read(7, 4)?.v).toBe(585);
	});

	it("样式、合并、冻结、行列尺寸与隐藏保真", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const model = await readWorkbookModel(bytes);
		const sheet = model.snapshot.sheets?.["sheet-1"] as IWorksheetData | undefined;

		expect(sheet?.mergeData).toEqual([{ startRow: 0, startColumn: 0, endRow: 0, endColumn: 6 }]);
		expect(sheet?.freeze).toEqual({ xSplit: 0, ySplit: 2, startRow: 2, startColumn: 0 });
		expect(sheet?.columnData?.[0]?.w).toBe(131);
		expect(sheet?.columnData?.[3]?.w).toBe(98);
		expect(sheet?.columnData?.[4]?.hd).toBe(1);
		expect(sheet?.rowData?.[0]?.h).toBe(40);

		const styles = (model.snapshot.styles ?? {}) as Record<string, Partial<IStyleData>>;
		const read = (row: number, column: number): ICellData | undefined =>
			(sheet?.cellData as Record<number, Record<number, ICellData>> | undefined)?.[row]?.[column];
		const styleOf = (row: number, column: number): Partial<IStyleData> | undefined => {
			const id = read(row, column)?.s;
			return typeof id === "string" ? styles[id] : undefined;
		};
		const titleStyle = styleOf(0, 0);
		expect(titleStyle?.bl).toBe(1);
		expect(titleStyle?.fs).toBe(14);
		expect(titleStyle?.cl?.rgb?.toUpperCase()).toBe("#FFFFFF");
		expect(titleStyle?.bg?.rgb?.toUpperCase()).toBe("#2E5C8A");
		expect(titleStyle?.ht).toBe(2);
		expect(titleStyle?.vt).toBe(2);
		expect(styleOf(1, 0)?.bd?.b?.s).toBe(2);
		expect(styleOf(2, 4)?.n?.pattern).toBe("#,##0");
		expect(styleOf(2, 6)?.n?.pattern).toBe("0.0%");
	});

	it("第二个工作表的隐藏状态与标签色保真", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const model = await readWorkbookModel(bytes);
		const hidden = model.snapshot.sheets?.["sheet-2"] as IWorksheetData | undefined;
		expect(hidden?.hidden).toBe(2);
		expect(hidden?.tabColor?.toUpperCase()).toBe("#C00000");
		expect(model.snapshot.sheetOrder).toEqual(["sheet-1", "sheet-2"]);
	});

	it("SheetJS 独立复核读数", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const workbook = XLSX.read(bytes, { type: "array", cellNF: true });
		expect(workbook.SheetNames).toEqual(["拜访台账", "配置"]);
		const sheet = workbook.Sheets["拜访台账"];
		expect(sheet.A1?.v).toBe("2026 年第四季度 客户拜访台账");
		expect(sheet.E3?.v).toBe(120);
		expect(sheet.G3?.f).toBe('IF(E3=0,"",F3/E3)');
		expect(workbook.Sheets["配置"]["!merges"]).toBeUndefined();
	});

	it("检出图表/批注/宏等不支持特性并禁止覆盖保存", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const entries = unzipSync(bytes);
		entries["xl/charts/chart1.xml"] = strToU8("<c:chartSpace/>");
		entries["xl/comments1.xml"] = strToU8("<comments/>");
		entries["xl/vbaProject.bin"] = strToU8("fake-vba");
		const model = await readWorkbookModel(zipSync(entries));
		expect(model.features).toEqual(expect.arrayContaining(["charts", "comments", "macros"]));
	});

	it("ExcelJS 解析失败时退回纯值读取并标记 stylesDropped", async () => {
		const bytes = await writeWorkbookModel(makeSnapshot());
		const entries = unzipSync(bytes);
		// 破坏 docProps/app.xml：ExcelJS 会解析它并崩，SheetJS 忽略 docProps 仍可读 → 走降级路径。
		entries["docProps/app.xml"] = strToU8("<Properties");
		const model = await readWorkbookModel(zipSync(entries));
		expect(model.features).toContain("stylesDropped");
	});

	it("真实样例：合并标题/百分比/公式缓存值都能往返", async () => {
		let bytes: Uint8Array;
		try {
			bytes = new Uint8Array(readFileSync(SAMPLE_PATH));
		} catch {
			// 样例文件只在本机存在，CI 跳过。
			return;
		}
		const model = await readWorkbookModel(bytes);
		expect(model.format).toBe("xlsx");
		// 图表已由独立解析器处理（走保真补丁保存），不再列为"不支持覆盖"；其余特性仍需声明。
		expect(model.features).not.toContain("charts");
		expect(model.features).toEqual(expect.arrayContaining(["images", "comments"]));
		expect(model.charts).toHaveLength(1);
		expect(model.originalBytes).toBeDefined();
		const written = await writeWorkbookModel(model.snapshot);
		const reread = await readWorkbookModel(written);
		const sheet = reread.snapshot.sheets?.["sheet-1"] as IWorksheetData | undefined;
		const a1 = (sheet?.cellData as Record<number, Record<number, ICellData>> | undefined)?.[0]?.[0];
		expect(a1?.v).toBe("2026 年第四季度 客户拜访台账");
		expect(sheet?.mergeData).toEqual([{ startRow: 0, startColumn: 0, endRow: 0, endColumn: 6 }]);
		const g3 = (sheet?.cellData as Record<number, Record<number, ICellData>> | undefined)?.[2]?.[6];
		expect(g3?.f).toBe('=IF(E3=0,"",F3/E3)');
		expect(g3?.v).toBeCloseTo(0.375, 6);
	});
});
