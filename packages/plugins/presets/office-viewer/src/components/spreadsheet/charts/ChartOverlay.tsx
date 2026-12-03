import { useEffect, useMemo, useState, type JSX } from "react";
import type { ParsedChart } from "../workbook/chart-types";
import type { ViewportInfo } from "../univer/editor";
import { renderChartSvg } from "./render-chart";

/**
 * 图表浮层：在 Univer 画布之上按 OOXML 锚点显示 SVG 图表。
 *
 * pointer-events: none —— 不拦截单元格编辑；图表首版只读展示，
 * 选择/移动/缩放需在 M2 后续用 drawing 模型实现，未支持前不伪装成可操作。
 */

export interface ChartOverlayProps {
	readonly charts: readonly ParsedChart[];
	readonly viewport: ViewportInfo;
	/** 各 sheet 的尺寸信息，用于把行列索引换算成像素。 */
	readonly geometry: Record<string, SheetGeometry>;
	readonly dark: boolean;
}

export interface SheetGeometry {
	defaultColumnWidth: number;
	defaultRowHeight: number;
	columnData: Record<number, { w?: number }>;
	rowData: Record<number, { h?: number }>;
}

interface PositionedChart {
	chart: ParsedChart;
	left: number;
	top: number;
	width: number;
	height: number;
}

const EMU_PER_PIXEL = 9525;

export function ChartOverlay({ charts, viewport, geometry, dark }: ChartOverlayProps): JSX.Element | null {
	const positioned = useMemo(() => positionCharts(charts, viewport, geometry), [charts, viewport, geometry]);
	if (positioned.length === 0) return null;

	const textColor = dark ? "#E6E6E6" : "#2B2B2B";
	const gridColor = dark ? "#3A3A3A" : "#E3E6EA";
	const background = dark ? "#1E1E1E" : "#FFFFFF";

	return (
		<div
			className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
			data-testid="chart-overlay"
			aria-hidden="true"
		>
			{positioned.map(({ chart, left, top, width, height }) => (
				<div
					key={chart.id}
					className="absolute rounded-md border shadow-sm"
					style={{
						left,
						top,
						width,
						height,
						borderColor: dark ? "#3A3A3A" : "#DDE1E6",
						background,
					}}
					dangerouslySetInnerHTML={{ __html: renderChartSvg(chart, { width, height, textColor, gridColor, background }) }}
				/>
			))}
		</div>
	);
}

/** 把图表锚点（列/行 + EMU 偏移）换算成视口像素坐标。 */
export function positionCharts(
	charts: readonly ParsedChart[],
	viewport: ViewportInfo,
	geometry: Record<string, SheetGeometry>,
): PositionedChart[] {
	const geo = geometry[viewport.sheetId];
	if (!geo) return [];
	const { sheetViewStartColumn, sheetViewStartRow, offsetX, offsetY } = viewport.scroll;
	const header = viewport.header ?? { width: 46, height: 24 };

	// 视口左上角在工作表坐标系中的像素位置（含起始单元格内的滚动偏移）。
	const scrollLeft = cumulativeSize(geo.columnData, geo.defaultColumnWidth, sheetViewStartColumn) + offsetX;
	const scrollTop = cumulativeSize(geo.rowData, geo.defaultRowHeight, sheetViewStartRow) + offsetY;

	return charts
		.filter((chart) => chart.sheetId === viewport.sheetId)
		.map((chart) => {
			const { col, row, colOff, rowOff, width, height } = chart.anchor;
			// 工作表坐标 → 容器坐标：加上标题栏偏移（Univer 画布原点在标题栏右下）。
			const left = cumulativeSize(geo.columnData, geo.defaultColumnWidth, col) + colOff / EMU_PER_PIXEL - scrollLeft + header.width;
			const top = cumulativeSize(geo.rowData, geo.defaultRowHeight, row) + rowOff / EMU_PER_PIXEL - scrollTop + header.height;
			return {
				chart,
				left,
				top,
				width: Math.max(1, width / EMU_PER_PIXEL),
				height: Math.max(1, height / EMU_PER_PIXEL),
			};
		})
		.filter(({ left, top, width, height }) => left + width > 0 && top + height > 0); // 只渲染视口右/下方可见的图
}

/** 累加前 count 个行/列的像素尺寸。 */
function cumulativeSize(data: Record<number, { w?: number } | { h?: number }>, fallback: number, count: number): number {
	let total = 0;
	for (let index = 0; index < count; index += 1) {
		const item = data[index];
		const size = item && "w" in item ? item.w : item && "h" in item ? item.h : undefined;
		total += typeof size === "number" ? size : fallback;
	}
	return total;
}

/** 从快照构建各 sheet 的几何信息。 */
export function buildGeometry(snapshotSheets: Record<string, { defaultColumnWidth?: number; defaultRowHeight?: number; columnData?: Record<number, { w?: number }>; rowData?: Record<number, { h?: number }> }>): Record<string, SheetGeometry> {
	const result: Record<string, SheetGeometry> = {};
	for (const [sheetId, sheet] of Object.entries(snapshotSheets)) {
		result[sheetId] = {
			defaultColumnWidth: sheet.defaultColumnWidth ?? 88,
			defaultRowHeight: sheet.defaultRowHeight ?? 24,
			columnData: (sheet.columnData ?? {}) as Record<number, { w?: number }>,
			rowData: (sheet.rowData ?? {}) as Record<number, { h?: number }>,
		};
	}
	return result;
}

/** 订阅视口的 React hook，避免把 editor 细节泄漏到组件。ready 变化时重新订阅（editor 是异步挂载的）。 */
export function useViewport(
	editorRef: { current: { getViewport(): ViewportInfo; onViewportChanged(listener: (v: ViewportInfo) => void): () => void } | null },
	ready: boolean,
): ViewportInfo {
	const [viewport, setViewport] = useState<ViewportInfo>({
		sheetId: "",
		scroll: { sheetViewStartRow: 0, sheetViewStartColumn: 0, offsetX: 0, offsetY: 0 },
		header: { width: 46, height: 24 },
	});
	useEffect(() => {
		if (!ready) return;
		const editor = editorRef.current;
		if (!editor) return;
		return editor.onViewportChanged(setViewport);
	}, [editorRef, ready]);
	return viewport;
}
