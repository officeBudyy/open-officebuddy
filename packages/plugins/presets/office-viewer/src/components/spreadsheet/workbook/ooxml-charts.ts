import { strFromU8 } from "fflate";
import type { ChartAnchor, ChartParseSummary, ChartSeries, ChartType, ParsedChart } from "./chart-types";

/**
 * 从 xlsx 的 OOXML 部件解析图表。
 *
 * 链路：workbook.xml + rels（sheet 顺序/rId）→ worksheet rels（drawing）
 * → drawing XML（anchor + chart rId）→ drawing rels（chart 路径）
 * → chart XML（类型、标题、系列、缓存值、图例）。
 *
 * 纯字符串解析，不引入 XML DOM 依赖，可在 renderer / node 测试里共用。
 * 解析失败按「单个图表跳过」处理，不影响工作簿其余部分。
 */

const EMU_PER_PIXEL = 9525;

interface Relationship {
	id: string;
	target: string;
	type: string;
}

interface SheetInfo {
	sheetId: string;
	name: string;
	partPath: string;
}

/** 对外：输入 ZIP 解压后的 entries，输出图表模型 + 诊断摘要。 */
export function parseOoxmlCharts(entries: Record<string, Uint8Array>): { charts: ParsedChart[]; summary: ChartParseSummary } {
	const errors: string[] = [];
	const charts: ParsedChart[] = [];
	const byType: Record<string, number> = {};

	try {
		const sheets = readSheets(entries, errors);
		const relsCache = new Map<string, Map<string, Relationship>>();

		for (const sheet of sheets) {
			const sheetRels = getRels(entries, relsCache, dirname(sheet.partPath), basename(sheet.partPath));
			const drawingRel = [...sheetRels.values()].find((rel) => rel.type === "drawing");
			if (!drawingRel) continue;

			const drawingPath = resolvePartPath(dirname(sheet.partPath), drawingRel.target);
			const drawingXml = readEntry(entries, drawingPath);
			if (drawingXml === undefined) {
				errors.push(`drawing-missing:${drawingPath}`);
				continue;
			}

			const drawingRels = getRels(entries, relsCache, dirname(drawingPath), basename(drawingPath));
			const anchors = parseDrawingAnchors(drawingXml);

			for (const anchor of anchors) {
				const chartRel = drawingRels.get(anchor.chartRid);
				if (!chartRel) {
					errors.push(`chart-rel-missing:${anchor.chartRid}`);
					continue;
				}
				const chartPath = resolvePartPath(dirname(drawingPath), chartRel.target);
				const chartXml = readEntry(entries, chartPath);
				if (chartXml === undefined) {
					errors.push(`chart-missing:${chartPath}`);
					continue;
				}
				try {
					const chart = parseChartXml(chartXml, anchor, sheet.sheetId, errors);
					charts.push(chart);
					byType[chart.type] = (byType[chart.type] ?? 0) + 1;
				} catch (error) {
					errors.push(`chart-parse:${chartPath}:${error instanceof Error ? error.message : "unknown"}`);
				}
			}
		}
	} catch (error) {
		errors.push(`workbook-parse:${error instanceof Error ? error.message : "unknown"}`);
	}

	return { charts, summary: { count: charts.length, byType, errors } };
}

/** EMU → 像素（96dpi），用于浮层定位。 */
export function emuToPixels(emu: number): number {
	return emu / EMU_PER_PIXEL;
}

function readEntry(entries: Record<string, Uint8Array>, path: string): string | undefined {
	const data = entries[path];
	return data ? strFromU8(data) : undefined;
}

function readSheets(entries: Record<string, Uint8Array>, errors: string[]): SheetInfo[] {
	const workbookXml = readEntry(entries, "xl/workbook.xml");
	if (workbookXml === undefined) {
		errors.push("workbook-missing");
		return [];
	}
	const rels = parseRelationships(readEntry(entries, "xl/_rels/workbook.xml.rels") ?? "");
	const sheets: SheetInfo[] = [];
	const sheetTags = findElements(workbookXml, "sheet");
	for (let index = 0; index < sheetTags.length; index += 1) {
		const tag = sheetTags[index];
		const name = attr(tag, "name") ?? `Sheet${index + 1}`;
		const rid = attr(tag, "r:id") ?? attr(tag, "id");
		const rel = rid ? rels.get(rid) : undefined;
		if (!rel) {
			errors.push(`sheet-rel-missing:${rid ?? "?"}`);
			continue;
		}
		sheets.push({
			sheetId: `sheet-${index + 1}`,
			name,
			partPath: resolvePartPath("xl", rel.target),
		});
	}
	return sheets;
}

function getRels(
	entries: Record<string, Uint8Array>,
	cache: Map<string, Map<string, Relationship>>,
	dir: string,
	fileName: string,
): Map<string, Relationship> {
	const relsPath = `${dir}/_rels/${fileName}.rels`;
	let rels = cache.get(relsPath);
	if (!rels) {
		rels = parseRelationships(readEntry(entries, relsPath) ?? "");
		cache.set(relsPath, rels);
	}
	return rels;
}

function parseRelationships(xml: string): Map<string, Relationship> {
	const result = new Map<string, Relationship>();
	for (const tag of findElements(xml, "Relationship")) {
		const id = attr(tag, "Id");
		const target = attr(tag, "Target");
		const type = attr(tag, "Type");
		if (!id || !target || !type) continue;
		result.set(id, { id, target, type: type.slice(type.lastIndexOf("/") + 1) });
	}
	return result;
}

interface DrawingAnchor {
	chartRid: string;
	anchor: ChartAnchor;
	name: string;
	id: string;
}

function parseDrawingAnchors(xml: string): DrawingAnchor[] {
	const result: DrawingAnchor[] = [];
	// 支持 oneCellAnchor / twoCellAnchor / absoluteAnchor。
	for (const tag of findElements(xml, "oneCellAnchor")) {
		const parsed = parseAnchorBlock(tag, "oneCellAnchor");
		if (parsed) result.push(parsed);
	}
	for (const tag of findElements(xml, "twoCellAnchor")) {
		const parsed = parseAnchorBlock(tag, "twoCellAnchor");
		if (parsed) result.push(parsed);
	}
	for (const tag of findElements(xml, "absoluteAnchor")) {
		const parsed = parseAnchorBlock(tag, "absoluteAnchor");
		if (parsed) result.push(parsed);
	}
	return result;
}

function parseAnchorBlock(block: string, kind: string): DrawingAnchor | null {
	const chartTag = findElement(block, "chart");
	const chartRid = chartTag ? attr(chartTag, "r:id") ?? attr(chartTag, "id") : undefined;
	if (!chartRid) return null;

	const frame = findElement(block, "graphicFrame") ?? block;
	const cNvPr = findElement(frame, "cNvPr");
	const name = cNvPr ? attr(cNvPr, "name") ?? "" : "";
	const id = cNvPr ? attr(cNvPr, "id") ?? "" : "";

	let anchor: ChartAnchor;
	if (kind === "absoluteAnchor") {
		const ext = findElement(block, "ext");
		const off = findElement(block, "off");
		anchor = {
			col: 0,
			row: 0,
			colOff: numberAttr(off, "x", 0),
			rowOff: numberAttr(off, "y", 0),
			width: numberAttr(ext, "cx", 0),
			height: numberAttr(ext, "cy", 0),
		};
	} else {
		const from = findElement(block, "from");
		const sizeExt = findElement(block, "ext") ?? findElement(findElement(block, "xfrm") ?? "", "ext");
		// col/row/colOff/rowOff 是 <xdr:from> 的子元素文本，不是属性。
		anchor = {
			col: numberChild(from, "col", 0),
			row: numberChild(from, "row", 0),
			colOff: numberChild(from, "colOff", 0),
			rowOff: numberChild(from, "rowOff", 0),
			width: numberAttr(sizeExt, "cx", 0),
			height: numberAttr(sizeExt, "cy", 0),
		};
	}
	return { chartRid, anchor, name, id };
}

function parseChartXml(xml: string, anchor: DrawingAnchor, sheetId: string, errors: string[]): ParsedChart {
	const typeInfo = detectChartType(xml);
	const title = readTitle(xml);
	const series = readSeries(xml, typeInfo.type);
	const legend = readLegend(xml);
	const showDataLabels = /<c:dLbls\b/.test(xml) && !/<c:dLbls\b[^>]*>\s*<c:delete val="1"/.test(xml);

	return {
		id: anchor.id || `chart-${anchor.chartRid}`,
		name: anchor.name || `Chart ${anchor.chartRid}`,
		type: typeInfo.type,
		title,
		sheetId,
		anchor: anchor.anchor,
		series,
		legend,
		showDataLabels,
		barDirection: typeInfo.barDirection,
		grouping: typeInfo.grouping,
	};
}

function detectChartType(xml: string): { type: ChartType; barDirection?: "col" | "bar"; grouping?: "clustered" | "stacked" | "percentStacked" } {
	const plotArea = findElement(xml, "plotArea") ?? xml;
	const candidates: Array<[string, ChartType]> = [
		["barChart", "bar"],
		["lineChart", "line"],
		["pieChart", "pie"],
		["doughnutChart", "doughnut"],
		["areaChart", "area"],
		["scatterChart", "scatter"],
		["radarChart", "unknown"],
	];
	for (const [tag, type] of candidates) {
		const chart = findElement(plotArea, tag);
		if (!chart) continue;
		if (type === "bar") {
			const dir = findElement(chart, "barDir");
			const grouping = findElement(chart, "grouping");
			return {
				type,
				barDirection: attr(dir, "val") === "bar" ? "bar" : "col",
				grouping: parseGrouping(attr(grouping, "val")),
			};
		}
		return { type };
	}
	return { type: "unknown" };
}

function parseGrouping(value: string | undefined): "clustered" | "stacked" | "percentStacked" | undefined {
	if (value === "stacked" || value === "percentStacked" || value === "clustered") return value;
	return undefined;
}

/** 读取 chart title：优先 rich text 的 a:t，其次 strRef 缓存。 */
function readTitle(xml: string): string {
	const chart = findElement(xml, "chart");
	const title = chart ? findElement(chart, "title") : undefined;
	if (!title) return "";
	const texts = findElements(title, "t").map(textContent).filter(Boolean);
	if (texts.length > 0) return texts.join("");
	const strRef = findElement(title, "strRef");
	if (strRef) {
		const cached = findElement(strRef, "strCache");
		if (cached) {
			const first = findElement(cached, "v");
			if (first) return textContent(first);
		}
	}
	return "";
}

function readSeries(xml: string, type: ChartType): ChartSeries[] {
	const plotArea = findElement(xml, "plotArea") ?? xml;
	const seriesTags = findElements(plotArea, "ser");
	return seriesTags.map((ser) => readSeriesItem(ser, type));
}

function readSeriesItem(ser: string, type: ChartType): ChartSeries {
	const tx = findElement(ser, "tx");
	const nameInfo = readRefOrValue(tx);

	const cat = findElement(ser, "cat");
	const categories = readRefOrValue(cat).values.map(String);

	const val = findElement(ser, "val");
	const valueInfo = readRefOrValue(val);
	const values = valueInfo.values.map(Number).filter(Number.isFinite);

	const spPr = findElement(ser, "spPr");
	const solidFill = spPr ? findElement(spPr, "solidFill") : undefined;
	const srgb = solidFill ? findElement(solidFill, "srgbClr") : undefined;
	const color = srgb ? attr(srgb, "val") : undefined;

	return {
		name: nameInfo.values[0] ?? "",
		nameRef: nameInfo.ref,
		categories: type === "pie" || type === "doughnut" ? categories : categories,
		values,
		valueRef: valueInfo.ref,
		color,
	};
}

/** 读取 numRef/strRef/字面量：返回引用和缓存值。 */
function readRefOrValue(parent: string | undefined): { ref?: string; values: string[] } {
	if (!parent) return { values: [] };
	for (const refKind of ["numRef", "strRef"]) {
		const ref = findElement(parent, refKind);
		if (!ref) continue;
		const formula = findElement(ref, "f");
		const refText = formula ? textContent(formula) : undefined;
		const cache = findElement(ref, refKind === "numRef" ? "numCache" : "strCache");
		const values = cache ? findElements(cache, "v").map(textContent) : [];
		return { ref: refText, values };
	}
	const numLit = findElement(parent, "numLit");
	if (numLit) return { values: findElements(numLit, "v").map(textContent) };
	const strLit = findElement(parent, "strLit");
	if (strLit) return { values: findElements(strLit, "v").map(textContent) };
	const directV = findElement(parent, "v");
	return { values: directV ? [textContent(directV)] : [] };
}

function readLegend(xml: string): ParsedChart["legend"] {
	const chart = findElement(xml, "chart");
	const legend = chart ? findElement(chart, "legend") : undefined;
	if (!legend) return "none";
	const pos = findElement(legend, "pos");
	const value = attr(pos, "val");
	if (value === "t" || value === "b" || value === "l" || value === "r") {
		return { t: "top", b: "bottom", l: "left", r: "right" }[value] as ParsedChart["legend"];
	}
	return "bottom";
}

// ---- 轻量 XML 工具 ----

/** 查找所有同名元素（含命名空间前缀），返回完整标签内容。 */
function findElements(xml: string, localName: string): string[] {
	const prefix = "(?:[A-Za-z_][\\w.-]*:)?";
	const selfClosing = `<${prefix}${localName}\\b(?:\\s[^>]*?)?\\s*/>`;
	const paired = `<${prefix}${localName}\\b(?:\\s[^>]*)?>[\\s\\S]*?</${prefix}${localName}\\s*>`;
	const pattern = new RegExp(`${selfClosing}|${paired}`, "g");
	const result: string[] = [];
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(xml)) !== null) result.push(match[0]);
	return result;
}

/** 查找第一个同名元素。 */
function findElement(xml: string, localName: string): string | undefined {
	return findElements(xml, localName)[0];
}

/** 读取属性（支持带命名空间前缀的属性名，原样传如 "r:id"）。 */
function attr(tag: string | undefined, name: string): string | undefined {
	if (!tag) return undefined;
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`).exec(tag);
	return match?.[1];
}

function numberAttr(tag: string | undefined, name: string, fallback: number): number {
	const value = attr(tag, name);
	if (value === undefined) return fallback;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function numberChild(parent: string | undefined, childName: string, fallback: number): number {
	const value = textContent(findElement(parent ?? "", childName));
	if (value === "") return fallback;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function textContent(tag: string | undefined): string {
	if (!tag) return "";
	const inner = tag.replace(/^<[^>]*>/, "").replace(/<\/[^>]*>$/, "");
	return decodeXml(inner.replace(/<[^>]*>/g, ""));
}

function decodeXml(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function dirname(path: string): string {
	const index = path.lastIndexOf("/");
	return index <= 0 ? "" : path.slice(0, index);
}

function basename(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1);
}

/** 解析 rels 的 Target（可能含 ../）为包内路径。 */
function resolvePartPath(baseDir: string, target: string): string {
	const segments = target.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
	for (const segment of target.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") segments.pop();
		else segments.push(segment);
	}
	return segments.join("/");
}
