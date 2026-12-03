import { describe, expect, it } from "vitest";
import type { ParsedChart } from "../workbook/chart-types";
import { buildGeometry, positionCharts } from "./ChartOverlay";
import { renderChartSvg } from "./render-chart";

function makeChart(overrides: Partial<ParsedChart> = {}): ParsedChart {
	return {
		id: "1",
		name: "Chart 1",
		type: "bar",
		title: "示例图表",
		sheetId: "sheet-1",
		anchor: { col: 2, row: 3, colOff: 0, rowOff: 0, width: 6_120_000, height: 3_628_620 },
		series: [
			{ name: "系列 A", categories: ["2020", "2021"], values: [10, 20], color: "2E5C8A" },
		],
		legend: "bottom",
		showDataLabels: false,
		barDirection: "col",
		...overrides,
	};
}

const geometry = buildGeometry({
	"sheet-1": {
		defaultColumnWidth: 88,
		defaultRowHeight: 24,
		columnData: { 0: { w: 131 } },
		rowData: {},
	},
});

describe("positionCharts", () => {
	it("锚点换算成像素并减去滚动偏移", () => {
		const positioned = positionCharts([makeChart()], {
			sheetId: "sheet-1",
			scroll: { sheetViewStartColumn: 0, sheetViewStartRow: 0, offsetX: 0, offsetY: 0 },
			header: { width: 46, height: 24 },
		}, geometry);
		expect(positioned).toHaveLength(1);
		// 前 2 列：131 + 88 = 219；前 3 行：24 * 3 = 72；再加标题栏 46/24。
		expect(positioned[0].left).toBe(219 + 46);
		expect(positioned[0].top).toBe(72 + 24);
		expect(positioned[0].width).toBeCloseTo(642.5, 0);
	});

	it("只显示当前 sheet 的图表", () => {
		const charts = [makeChart(), makeChart({ id: "2", sheetId: "sheet-2" })];
		const positioned = positionCharts(charts, {
			sheetId: "sheet-1",
			scroll: { sheetViewStartColumn: 0, sheetViewStartRow: 0, offsetX: 0, offsetY: 0 },
			header: { width: 0, height: 0 },
		}, geometry);
		expect(positioned).toHaveLength(1);
		expect(positioned[0].chart.id).toBe("1");
	});

	it("滚动后重新定位，移出视口左侧的图被过滤", () => {
		const positioned = positionCharts([makeChart()], {
			sheetId: "sheet-1",
			scroll: { sheetViewStartColumn: 2, sheetViewStartRow: 3, offsetX: 0, offsetY: 0 },
			header: { width: 0, height: 0 },
		}, geometry);
		expect(positioned[0].left).toBe(0);
		expect(positioned[0].top).toBe(0);

		const scrolledFar = positionCharts([makeChart()], {
			sheetId: "sheet-1",
			scroll: { sheetViewStartColumn: 20, sheetViewStartRow: 3, offsetX: 0, offsetY: 0 },
			header: { width: 0, height: 0 },
		}, geometry);
		expect(scrolledFar).toHaveLength(0);
	});
});

describe("renderChartSvg", () => {
	const options = { width: 300, height: 200, textColor: "#000", gridColor: "#EEE", background: "#FFF" };

	it("柱状图输出标题、图例与系列色", () => {
		const svg = renderChartSvg(makeChart(), options);
		expect(svg).toContain("<svg");
		expect(svg).toContain("示例图表");
		expect(svg).toContain("系列 A");
		expect(svg).toContain("#2E5C8A");
		expect(svg).toContain("<rect");
	});

	it("折线图与圆环图可渲染", () => {
		const line = renderChartSvg(makeChart({ type: "line" }), options);
		expect(line).toContain("<polyline");
		const doughnut = renderChartSvg(makeChart({ type: "doughnut" }), options);
		expect(doughnut).toContain("<path");
	});

	it("空系列返回占位提示，不抛异常", () => {
		const svg = renderChartSvg(makeChart({ series: [] }), options);
		expect(svg).toContain("暂无图表数据");
	});
});
