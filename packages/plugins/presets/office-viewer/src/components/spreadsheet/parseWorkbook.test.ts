import type { CellObject } from "xlsx";
import { describe, expect, it } from "vitest";
import { createCellTitle, formatCellValue } from "./parseWorkbook";

/**
 * 公式单元格的缓存值决定预览显示什么：
 * - 有缓存值（Excel/WPS 保存的文件）：显示缓存值；
 * - 无缓存值（openpyxl 等生成器写出的 <v/> 空值）：SheetJS 读成 t:"z" + v:0，
 *   旧实现会显示假数据 "0"，现在留空并把公式放进 tooltip。
 */
describe("formula cells without cached values", () => {
	const uncachedFormula: CellObject = { t: "z", f: "IF(E2=0,\"\",F2/E2)", v: 0 };

	it("render blank instead of a fake 0", () => {
		expect(formatCellValue(uncachedFormula)).toBe("");
	});

	it("keep the formula as the cell title", () => {
		expect(createCellTitle(uncachedFormula, "")).toBe('=IF(E2=0,"",F2/E2)');
	});
});

describe("formula cells with cached values", () => {
	const cachedFormula: CellObject = { t: "n", f: "SUM(A1:B1)", v: 5, w: "5" };

	it("show the cached value", () => {
		expect(formatCellValue(cachedFormula)).toBe("5");
	});

	it("append the formula under the value in the title", () => {
		expect(createCellTitle(cachedFormula, "5")).toBe("5\n=SUM(A1:B1)");
	});
});

describe("plain cells", () => {
	it("keep formatted text, dates and blanks intact", () => {
		expect(formatCellValue({ t: "n", v: 42, w: "42" })).toBe("42");
		expect(formatCellValue({ t: "d", v: new Date(2026, 10, 3) })).toContain("2026");
		expect(formatCellValue({ t: "z", v: 0 })).toBe("0");
	});

	it("leave titles of plain cells untouched", () => {
		expect(createCellTitle({ t: "n", v: 42, w: "42" }, "42")).toBe("42");
	});
});