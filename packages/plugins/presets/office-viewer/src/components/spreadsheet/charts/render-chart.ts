import type { ChartSeries, ParsedChart } from "../workbook/chart-types";

/**
 * 图表 → SVG 字符串。
 *
 * 纯函数、不依赖 DOM：柱状/条形、折线、饼/圆环。坐标用视图坐标，
 * 外层按锚点换算成像素后直接置入浮层。只用于展示，不承载编辑交互。
 */

const PALETTE = ["#2E5C8A", "#C00000", "#4E8A5C", "#B8860B", "#7B5296", "#2A9D8F", "#D64B8A", "#6C757D"];

export interface ChartSvgOptions {
	width: number;
	height: number;
	/** 亮/暗主题：文字颜色。 */
	textColor: string;
	gridColor: string;
	background: string;
}

export function renderChartSvg(chart: ParsedChart, options: ChartSvgOptions): string {
	const { width, height } = options;
	if (width <= 0 || height <= 0) return "";
	const series = chart.series.filter((item) => item.values.length > 0);
	if (series.length === 0) {
		return svgShell(width, height, options, `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="${options.textColor}" font-size="13">暂无图表数据</text>`);
	}

	const titleHeight = chart.title ? 30 : 8;
	const legendHeight = chart.legend === "bottom" ? 26 : 0;
	const plot = { x: 46, y: titleHeight + 12, w: Math.max(10, width - 62), h: Math.max(10, height - titleHeight - legendHeight - 34) };
	const colors = series.map((item, index) => normalizeColor(item.color) ?? PALETTE[index % PALETTE.length]);

	let body: string;
	switch (chart.type) {
		case "pie":
		case "doughnut":
			body = renderPie(series, colors, plot, chart.type === "doughnut", options);
			break;
		case "line":
			body = renderLine(series, colors, plot, options);
			break;
		case "bar":
			body = renderBar(series, colors, plot, chart.barDirection === "bar", options);
			break;
		default:
			body = renderBar(series, colors, plot, false, options);
	}

	const title = chart.title
		? `<text x="${width / 2}" y="${titleHeight - 4}" text-anchor="middle" fill="${options.textColor}" font-size="14" font-weight="600">${escapeXml(chart.title)}</text>`
		: "";
	const legend = chart.legend === "bottom" ? renderLegend(series, colors, width, height - 10, options.textColor) : "";
	return svgShell(width, height, options, title + body + legend);
}

function svgShell(width: number, height: number, options: ChartSvgOptions, body: string): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${options.background}"/>${body}</svg>`;
}

function renderBar(
	series: ChartSeries[],
	colors: string[],
	plot: { x: number; y: number; w: number; h: number },
	horizontal: boolean,
	options: ChartSvgOptions,
): string {
	const categories = series[0]?.categories ?? [];
	const count = Math.max(categories.length, 1);
	const max = niceMax(Math.max(0, ...series.flatMap((item) => item.values.map(Math.abs))));
	const parts: string[] = [];

	// 网格 + 轴标签
	for (let step = 0; step <= 4; step += 1) {
		const ratio = step / 4;
		const value = max * ratio;
		if (horizontal) {
			const x = plot.x + plot.w * ratio;
			parts.push(`<line x1="${x}" y1="${plot.y}" x2="${x}" y2="${plot.y + plot.h}" stroke="${options.gridColor}" stroke-width="1"/>`);
			parts.push(`<text x="${x}" y="${plot.y - 4}" text-anchor="middle" fill="${options.textColor}" font-size="10">${formatNumber(value)}</text>`);
		} else {
			const y = plot.y + plot.h - plot.h * ratio;
			parts.push(`<line x1="${plot.x}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${options.gridColor}" stroke-width="1"/>`);
			parts.push(`<text x="${plot.x - 6}" y="${y + 3}" text-anchor="end" fill="${options.textColor}" font-size="10">${formatNumber(value)}</text>`);
		}
	}

	const slot = (horizontal ? plot.h : plot.w) / count;
	const barSlot = slot / series.length;
	series.forEach((item, seriesIndex) => {
		item.values.forEach((raw, categoryIndex) => {
			const value = Math.max(0, raw);
			const length = max === 0 ? 0 : (value / max) * (horizontal ? plot.w : plot.h);
			if (horizontal) {
				const y = plot.y + categoryIndex * slot + seriesIndex * barSlot + barSlot * 0.12;
				parts.push(`<rect x="${plot.x}" y="${y}" width="${length}" height="${Math.max(1, barSlot * 0.76)}" fill="${colors[seriesIndex]}" rx="1"/>`);
			} else {
				const x = plot.x + categoryIndex * slot + seriesIndex * barSlot + barSlot * 0.12;
				const height = Math.max(1, length);
				parts.push(`<rect x="${x}" y="${plot.y + plot.h - height}" width="${Math.max(1, barSlot * 0.76)}" height="${height}" fill="${colors[seriesIndex]}" rx="1"/>`);
			}
		});
	});

	categories.forEach((label, index) => {
		if (horizontal) {
			parts.push(`<text x="${plot.x - 6}" y="${plot.y + index * slot + slot / 2 + 3}" text-anchor="end" fill="${options.textColor}" font-size="10">${escapeXml(label)}</text>`);
		} else {
			parts.push(`<text x="${plot.x + index * slot + slot / 2}" y="${plot.y + plot.h + 15}" text-anchor="middle" fill="${options.textColor}" font-size="10">${escapeXml(label)}</text>`);
		}
	});
	return parts.join("");
}

function renderLine(
	series: ChartSeries[],
	colors: string[],
	plot: { x: number; y: number; w: number; h: number },
	options: ChartSvgOptions,
): string {
	const categories = series[0]?.categories ?? [];
	const count = Math.max(categories.length, 1);
	const max = niceMax(Math.max(0, ...series.flatMap((item) => item.values)));
	const parts: string[] = [];

	for (let step = 0; step <= 4; step += 1) {
		const ratio = step / 4;
		const y = plot.y + plot.h - plot.h * ratio;
		parts.push(`<line x1="${plot.x}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${options.gridColor}" stroke-width="1"/>`);
		parts.push(`<text x="${plot.x - 6}" y="${y + 3}" text-anchor="end" fill="${options.textColor}" font-size="10">${formatNumber(max * ratio)}</text>`);
	}

	series.forEach((item, seriesIndex) => {
		const points = item.values.map((value, index) => {
			const x = count === 1 ? plot.x + plot.w / 2 : plot.x + (index / (count - 1)) * plot.w;
			const y = plot.y + plot.h - (max === 0 ? 0 : (value / max) * plot.h);
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		});
		if (points.length === 0) return;
		parts.push(`<polyline points="${points.join(" ")}" fill="none" stroke="${colors[seriesIndex]}" stroke-width="2" stroke-linejoin="round"/>`);
		for (const point of points) {
			const [x, y] = point.split(",");
			parts.push(`<circle cx="${x}" cy="${y}" r="2.6" fill="${colors[seriesIndex]}"/>`);
		}
	});

	categories.forEach((label, index) => {
		const x = count === 1 ? plot.x + plot.w / 2 : plot.x + (index / (count - 1)) * plot.w;
		parts.push(`<text x="${x}" y="${plot.y + plot.h + 15}" text-anchor="middle" fill="${options.textColor}" font-size="10">${escapeXml(label)}</text>`);
	});
	return parts.join("");
}

function renderPie(
	series: ChartSeries[],
	colors: string[],
	plot: { x: number; y: number; w: number; h: number },
	doughnut: boolean,
	options: ChartSvgOptions,
): string {
	const item = series[0];
	const values = item?.values ?? [];
	const labels = item?.categories ?? [];
	const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
	if (total <= 0) return "";

	const cx = plot.x + plot.w / 2;
	const cy = plot.y + plot.h / 2;
	const radius = Math.max(10, Math.min(plot.w, plot.h) / 2 - 4);
	const inner = doughnut ? radius * 0.55 : 0;
	const parts: string[] = [];
	let angle = -Math.PI / 2;

	values.forEach((raw, index) => {
		const value = Math.max(0, raw);
		const sweep = (value / total) * Math.PI * 2;
		const end = angle + sweep;
		const x1 = cx + radius * Math.cos(angle);
		const y1 = cy + radius * Math.sin(angle);
		const x2 = cx + radius * Math.cos(end);
		const y2 = cy + radius * Math.sin(end);
		const large = sweep > Math.PI ? 1 : 0;
		const color = colors[index % colors.length];
		if (inner > 0) {
			const ix1 = cx + inner * Math.cos(angle);
			const iy1 = cy + inner * Math.sin(angle);
			const ix2 = cx + inner * Math.cos(end);
			const iy2 = cy + inner * Math.sin(end);
			parts.push(`<path d="M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1} Z" fill="${color}"/>`);
		} else {
			parts.push(`<path d="M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z" fill="${color}"/>`);
		}
		angle = end;
	});

	// 右侧分类标签
	const labelX = Math.min(plot.x + plot.w - 4, cx + radius + 8);
	values.forEach((value, index) => {
		const y = plot.y + 14 + index * 16;
		if (y > plot.y + plot.h - 4) return;
		parts.push(`<rect x="${labelX}" y="${y - 8}" width="9" height="9" fill="${colors[index % colors.length]}"/>`);
		parts.push(`<text x="${labelX + 13}" y="${y}" fill="${options.textColor}" font-size="10">${escapeXml(labels[index] ?? "")} ${formatNumber(value)}</text>`);
	});
	return parts.join("");
}

function renderLegend(series: ChartSeries[], colors: string[], width: number, y: number, textColor: string): string {
	const parts: string[] = [];
	let x = 46;
	series.forEach((item, index) => {
		if (!item.name || x > width - 80) return;
		parts.push(`<rect x="${x}" y="${y - 8}" width="9" height="9" fill="${colors[index]}"/>`);
		parts.push(`<text x="${x + 13}" y="${y}" fill="${textColor}" font-size="10">${escapeXml(item.name)}</text>`);
		x += Math.max(60, item.name.length * 8 + 24);
	});
	return parts.join("");
}

function niceMax(value: number): number {
	if (value <= 0) return 1;
	const magnitude = 10 ** Math.floor(Math.log10(value));
	const normalized = value / magnitude;
	const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
	return step * magnitude;
}

function formatNumber(value: number): string {
	if (Math.abs(value) >= 10000) return `${(value / 10000).toFixed(1)}万`;
	return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function normalizeColor(color: string | undefined): string | undefined {
	if (!color) return undefined;
	return `#${color.replace(/^#/, "").toUpperCase()}`;
}

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}
