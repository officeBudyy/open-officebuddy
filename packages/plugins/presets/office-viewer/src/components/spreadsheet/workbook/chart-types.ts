/**
 * 从 OOXML 解析出的图表中性模型。
 *
 * 不依赖 Univer 的 Pro 图表包：Univer 1.6.2 开源版没有图表模型，
 * 这里用独立模型承载图表，再由 SVG 浮层渲染；保存时原始 xlsx 的
 * chart/drawing 部件原样保留，因此不依赖 Univer 的图表序列化。
 */

export type ChartType = "bar" | "line" | "pie" | "doughnut" | "area" | "scatter" | "unknown";

export interface ChartAnchor {
	/** 0-based 起始列。 */
	col: number;
	/** 0-based 起始行。 */
	row: number;
	/** 列内偏移（EMU）。 */
	colOff: number;
	/** 行内偏移（EMU）。 */
	rowOff: number;
	/** 宽高（EMU）。 */
	width: number;
	height: number;
}

export interface ChartSeries {
	/** 系列名（来自 strRef 缓存或字面量）。 */
	name: string;
	/** 系列名引用，如 "Sheet1!$B$5"。 */
	nameRef?: string;
	/** 分类标签（来自 numRef/strRef 缓存）。 */
	categories: string[];
	/** 数值（来自 numRef 缓存）。 */
	values: number[];
	/** 数值引用，如 "Sheet1!$B$6:$B$11"。 */
	valueRef?: string;
	/** 系列颜色，如 "2E5C8A"。 */
	color?: string;
}

export interface ParsedChart {
	/** 稳定 ID：drawing 内 cNvPr id。 */
	id: string;
	/** drawing 内名称，如 "Chart 1"。 */
	name: string;
	type: ChartType;
	title: string;
	/** 所在工作表的 Univer sheet ID（sheet-1、sheet-2…）。 */
	sheetId: string;
	anchor: ChartAnchor;
	series: ChartSeries[];
	legend: "top" | "bottom" | "left" | "right" | "none";
	showDataLabels: boolean;
	/** 柱状图方向：col=竖直柱，bar=水平条。 */
	barDirection?: "col" | "bar";
	/** 组合方式。 */
	grouping?: "clustered" | "stacked" | "percentStacked";
}

/** 图表解析结果摘要，用于诊断日志：只含数量/类型/错误码，不含单元格值。 */
export interface ChartParseSummary {
	count: number;
	byType: Record<string, number>;
	errors: string[];
}
