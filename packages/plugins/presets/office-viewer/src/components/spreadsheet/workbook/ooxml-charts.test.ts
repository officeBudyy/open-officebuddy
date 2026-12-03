import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { parseOoxmlCharts } from "./ooxml-charts";

const SAMPLE_PATH = "/Users/liuweipeng/.officeBuddy-dev/workspace/数据分析报表/浪潮软件2026H1财报分析.xlsx";

function readEntries(path: string): Record<string, Uint8Array> | null {
	try {
		return unzipSync(new Uint8Array(readFileSync(path)));
	} catch {
		return null;
	}
}

describe("parseOoxmlCharts", () => {
	it("真实样例：解析出 8 张图表，类型/锚点/系列/引用正确", () => {
		const entries = readEntries(SAMPLE_PATH);
		if (!entries) return; // 本机样例不存在时跳过

		const { charts, summary } = parseOoxmlCharts(entries);
		expect(summary.count).toBe(8);
		expect(summary.byType.bar).toBe(6);
		expect(summary.byType.line).toBe(1);
		expect(summary.byType.doughnut).toBe(1);
		expect(summary.errors).toEqual([]);

		// 全部在「图表」工作表（第 6 张）
		expect(charts.every((chart) => chart.sheetId === "sheet-6")).toBe(true);

		const first = charts[0];
		expect(first.title).toContain("年度营业收入");
		expect(first.type).toBe("bar");
		expect(first.barDirection).toBe("col");
		expect(first.series).toHaveLength(2);
		expect(first.series[0].name).toBe("营业收入");
		expect(first.series[0].valueRef).toBe("历史趋势!$B$6:$B$11");
		expect(first.series[0].values).toHaveLength(6);
		expect(first.series[0].categories).toEqual(["2020", "2021", "2022", "2023", "2024", "2025"]);

		// 首两张图锚定在靠前区域：第 4 行，列 0 与列 9
		expect(first.anchor.row).toBe(3);
		expect(first.anchor.col).toBe(0);
		expect(charts[1].anchor.col).toBe(9);

		const line = charts.find((chart) => chart.type === "line");
		expect(line?.title).toContain("毛利率");
		const doughnut = charts.find((chart) => chart.type === "doughnut");
		expect(doughnut?.series).toHaveLength(1);
	});

	it("缺部件时返回空列表和错误码，不抛异常", () => {
		const { charts, summary } = parseOoxmlCharts({});
		expect(charts).toEqual([]);
		expect(summary.errors).toContain("workbook-missing");
	});

	it("无 drawing 的工作簿返回空图表列表", () => {
		const { charts, summary } = parseOoxmlCharts({
			"xl/workbook.xml": new TextEncoder().encode(
				'<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
			),
			"xl/_rels/workbook.xml.rels": new TextEncoder().encode(
				'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>',
			),
			"xl/worksheets/sheet1.xml": new TextEncoder().encode("<worksheet><sheetData/></worksheet>"),
		});
		expect(charts).toEqual([]);
		expect(summary.errors).toEqual([]);
	});
});
