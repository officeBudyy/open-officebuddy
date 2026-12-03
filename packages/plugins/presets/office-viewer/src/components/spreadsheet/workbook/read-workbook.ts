import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as XLSX from "xlsx";
import { LocaleType, type ICellData, type IStyleData, type IWorkbookData, type IWorksheetData } from "@univerjs/core";
import { MAX_WORKBOOK_BYTES, type UnsupportedFeature, type WorkbookModel } from "./types";
import { excelStyleToUniver } from "./styles";
import { parseOoxmlCharts } from "./ooxml-charts";

/**
 * xlsx → Univer 快照。
 *
 * 链路：fflate 解包 → 剥离 ExcelJS 无法解析/当前版本不支持的部件（图表、绘图、批注…，
 * 同时记入 unsupported 清单）→ ExcelJS 解析值/公式/样式/合并/冻结/行列尺寸。
 * sheet 里 sqref 触及超大行号的数据验证会在喂给 ExcelJS 前剥掉（否则解析时同步卡死主线程）；
 * ExcelJS 在其它脏文件上抛错时退回 SheetJS 纯值读取，标记 stylesDropped 禁止覆盖保存。
 */

type MergeRange = { startRow: number; startColumn: number; endRow: number; endColumn: number };

const STRIPPED_ENTRY_PATTERNS: ReadonlyArray<{ pattern: RegExp; feature: UnsupportedFeature }> = [
	{ pattern: /^xl\/vbaProject\.bin$/, feature: "macros" },
	{ pattern: /^xl\/externalLinks\//, feature: "externalLinks" },
	{ pattern: /^xl\/charts?\//, feature: "charts" },
	{ pattern: /^xl\/drawings\//, feature: "images" },
	{ pattern: /^xl\/media\//, feature: "images" },
	{ pattern: /^xl\/comments/, feature: "comments" },
	{ pattern: /^xl\/threadedComments\//, feature: "comments" },
	{ pattern: /^xl\/pivotTables\//, feature: "pivotTables" },
	{ pattern: /^xl\/pivotCache\//, feature: "pivotTables" },
	{ pattern: /^xl\/tables\//, feature: "tables" },
];

/** 关系里指向被剥离部件的项必须一起删除，否则 ExcelJS 的 reconcile 会取到 undefined 崩溃。 */
const STRIPPED_RELATIONSHIP_TYPES = /Type="[^"]*\/(drawing|comments|vmlDrawing|table|externalLink)"/g;

const SHEET_STRIPPED_ELEMENTS = /<legacyDrawing\b[^>]*\/>|<legacyDrawingHF\b[^>]*\/>|<drawing\b[^>]*\/>|<tableParts[\s\S]*<\/tableParts>/g;

const DEFAULT_ROW_HEIGHT_PX = 24;
const DEFAULT_COLUMN_WIDTH_PX = 88;

// CellValueType 的取值。用字面量而非 import：读写在 node 测试里也要跑，不能拉入 Univer 运行时。
const CELL_STRING = 1;
const CELL_NUMBER = 2;
const CELL_BOOLEAN = 3;

export class WorkbookReadError extends Error {
	constructor(readonly reason: "size-limit" | "unparsable") {
		super(reason);
		this.name = "WorkbookReadError";
	}
}

export async function readWorkbookModel(bytes: Uint8Array): Promise<WorkbookModel> {
	if (bytes.byteLength > MAX_WORKBOOK_BYTES) throw new WorkbookReadError("size-limit");
	if (!isZipBytes(bytes)) return readLegacyWorkbook(bytes);

	const entries = unzipSync(bytes);
	// 图表从原始部件独立解析（ExcelJS 无法解析图表，仍需剥离后再喂给它）。
	const { charts, summary } = parseOoxmlCharts(entries);
	if (summary.count > 0 || summary.errors.length > 0) {
		console.info("[office-viewer] OOXML 图表解析", JSON.stringify(summary));
	}
	const features = new Set<UnsupportedFeature>(detectUnsupportedFeatures(entries));
	// 图表已能由 SVG 浮层渲染 + 保真补丁保存，不再当作"不支持覆盖保存"的特性。
	if (charts.length > 0) features.delete("charts");

	try {
		const workbook = new ExcelJS.Workbook();
		const cleaned = stripUnsupportedParts(entries);
		// ExcelJS 在浏览器里通过 JSZip 读取，直接接受 ArrayBuffer / Uint8Array。
		// 不能用 Node 的 Buffer：renderer 里没有该全局对象，会抛 ReferenceError 并
		// 让整个工作簿退回纯值读取（丢样式、行列尺寸、冻结窗格，图表锚点也会错位）。
		const raw = cleaned.buffer.slice(cleaned.byteOffset, cleaned.byteOffset + cleaned.byteLength) as ArrayBuffer;
		await workbook.xlsx.load(raw);
		return {
			snapshot: exceljsToSnapshot(workbook, features),
			format: "xlsx",
			features: [...features],
			size: bytes.byteLength,
			charts,
			originalBytes: bytes,
		};
	} catch (error) {
		console.warn("[office-viewer] ExcelJS 解析失败，退回纯值读取", error);
		return { ...readLegacyWorkbook(bytes), features: [...features, "stylesDropped"], charts, originalBytes: bytes };
	}
}

function isZipBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function detectUnsupportedFeatures(entries: Record<string, Uint8Array>): UnsupportedFeature[] {
	const features = new Set<UnsupportedFeature>();
	for (const [name, data] of Object.entries(entries)) {
		for (const { pattern, feature } of STRIPPED_ENTRY_PATTERNS) {
			if (pattern.test(name)) features.add(feature);
		}
		// 数据验证即使部分项被剥掉，也要记为「不支持覆盖保存」，避免保存后丢失验证规则。
		if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name) && /<dataValidation\b/.test(strFromU8(data))) {
			features.add("dataValidation");
		}
	}
	return [...features];
}

/**
 * ExcelJS 4.4.0 解析 dataValidation 时会按 sqref 逐格展开。WPS 老模板常把下拉验证
 * 铺满整列（如 `Y5:Y1048576`、`N3:S1048576`），上千万次迭代同步卡死 renderer 主线程，
 * 预览停在「加载中…」且页面关不上。这里只剥掉 sqref 触及超大行号的验证项，
 * 单元格级的小范围验证原样保留。（dimension / autoFilter 触及 XFD 列不是卡死原因。）
 */
const MAX_SAFE_DATA_VALIDATION_ROW = 100_000;

function stripHangProneDataValidations(xml: string): string {
	return xml.replace(/<dataValidations\b([^>]*)>([\s\S]*?)<\/dataValidations>/g, (full, attrs: string, body: string) => {
		const items = body.match(/<dataValidation\b[^>]*>[\s\S]*?<\/dataValidation>|<dataValidation\b[^>]*\/>/g) ?? [];
		const safe = items.filter((item) => {
			const sqref = /sqref="([^"]*)"/.exec(item)?.[1] ?? "";
			return ![...sqref.matchAll(/\d+/g)].some((match) => Number(match[0]) >= MAX_SAFE_DATA_VALIDATION_ROW);
		});
		if (safe.length === items.length) return full;
		if (safe.length === 0) return "";
		return `<dataValidations${attrs.replace(/count="\d+"/, `count="${safe.length}"`)}>${safe.join("")}</dataValidations>`;
	});
}

function stripUnsupportedParts(entries: Record<string, Uint8Array>): Uint8Array {
	const kept: Record<string, Uint8Array> = {};
	for (const [name, data] of Object.entries(entries)) {
		if (STRIPPED_ENTRY_PATTERNS.some(({ pattern }) => pattern.test(name))) continue;
		if (/_rels\/.+\.rels$/.test(name)) {
			kept[name] = strToU8(strFromU8(data).replace(STRIPPED_RELATIONSHIP_TYPES, ""));
			continue;
		}
		if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
			const cleaned = strFromU8(data).replace(SHEET_STRIPPED_ELEMENTS, "");
			kept[name] = strToU8(stripHangProneDataValidations(cleaned));
			continue;
		}
		kept[name] = data;
	}
	return zipSync(kept);
}

function exceljsToSnapshot(workbook: ExcelJS.Workbook, features: Set<UnsupportedFeature>): Partial<IWorkbookData> {
	const sheets: Record<string, Partial<IWorksheetData>> = {};
	const sheetOrder: string[] = [];
	const styles: Record<string, Partial<IStyleData>> = {};
	const styleIds = new Map<string, string>();

	workbook.worksheets.forEach((worksheet, index) => {
		const sheetId = `sheet-${index + 1}`;
		sheetOrder.push(sheetId);
		sheets[sheetId] = readWorksheet(worksheet, sheetId, styles, styleIds, features);
	});

	if (Object.keys(workbook.definedNames?.model ?? {}).length > 0) features.add("definedNames");

	return { id: "workbook", name: workbook.title || "Workbook", locale: LocaleType.ZH_CN, styles, sheetOrder, sheets };
}

function readWorksheet(
	worksheet: ExcelJS.Worksheet,
	sheetId: string,
	styles: Record<string, Partial<IStyleData>>,
	styleIds: Map<string, string>,
	features: Set<UnsupportedFeature>,
): Partial<IWorksheetData> {
	const cellData: Record<number, Record<number, ICellData>> = {};
	const rowData: Record<number, { h?: number; hd?: 0 | 1 }> = {};
	const columnData: Record<number, { w?: number; hd?: 0 | 1 }> = {};
	const mergeData: MergeRange[] = [];
	const covered = collectMergedCoveredCells(worksheet.model.merges ?? [], mergeData);

	worksheet.eachRow({ includeEmpty: true }, (row) => {
		if (!row) return;
		const rowIndex = row.number - 1;
		const heightPx = rowHeightToPx(row.height);
		if (heightPx !== undefined || row.hidden) {
			rowData[rowIndex] = { ...(heightPx !== undefined ? { h: heightPx } : {}), ...(row.hidden ? { hd: 1 } : {}) };
		}
		row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
			const columnIndex = columnNumber - 1;
			if (covered.has(`${rowIndex}:${columnIndex}`)) return;
			const data = readCell(cell, styles, styleIds, features);
			if (!data) return;
			(cellData[rowIndex] ??= {})[columnIndex] = data;
		});
	});

	for (const column of worksheet.columns) {
		if (!column?.number) continue;
		const widthPx = columnWidthToPx(column.width);
		const columnIndex = column.number - 1;
		if (columnIndex < 0) continue;
		if (widthPx !== undefined || column.hidden) {
			columnData[columnIndex] = { ...(widthPx !== undefined ? { w: widthPx } : {}), ...(column.hidden ? { hd: 1 } : {}) };
		}
	}

	// ExcelJS 的 WorksheetModel 类型没声明这两项，但运行时 model 上有（见 worksheet.js 的 get model）。
	const model = worksheet.model as ExcelJS.Worksheet["model"] & {
		dataValidations?: { model?: unknown[] };
		conditionalFormattings?: unknown[];
	};
	if (model.autoFilter) features.add("tables");
	if (model.dataValidations?.model && model.dataValidations.model.length > 0) features.add("dataValidation");
	if (model.conditionalFormattings && model.conditionalFormattings.length > 0) features.add("conditionalFormatting");
	// 只把用户显式设置过的打印参数当特性：ExcelJS 解析后会给 orientation/margins 填默认值，
	// 拿它们判断会对所有文件误报。
	const pageSetup = model.pageSetup;
	if (pageSetup && hasCustomPageSetup(pageSetup)) features.add("printSettings");
	// worksheets 没有 <sheetView> 时（openpyxl / SheetJS / 部分导出工具会写成空 sheetViews），
	// exceljs 解析出的 views 是 null。直接取 [0] 会抛错，进而整个文件退化成「纯值读取」，
	// 样式与公式丢失、原位保存被禁用——这里必须按空列表处理。
	const views = worksheet.views ?? [];
	const view = views[0];
	const frozenView = views.find((candidate) => candidate.state === "frozen") as
		| (Partial<ExcelJS.WorksheetView> & { xSplit?: number; ySplit?: number })
		| undefined;

	return {
		id: sheetId,
		name: worksheet.name,
		hidden: worksheet.state === "hidden" ? 1 : worksheet.state === "veryHidden" ? 2 : 0,
		tabColor: worksheet.properties?.tabColor?.argb ? argbToHex(worksheet.properties.tabColor.argb) : undefined,
		freeze: frozenView
			? {
					xSplit: frozenView.xSplit ?? 0,
					ySplit: frozenView.ySplit ?? 0,
					startRow: frozenView.ySplit ?? 0,
					startColumn: frozenView.xSplit ?? 0,
				}
			: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
		rowCount: Math.max(maxIndex(cellData) + 21, 100),
		columnCount: Math.max(maxIndex(columnData) + 6, 26),
		defaultRowHeight: rowHeightToPx(worksheet.properties?.defaultRowHeight) ?? DEFAULT_ROW_HEIGHT_PX,
		defaultColumnWidth: columnWidthToPx(worksheet.properties?.defaultColWidth) ?? DEFAULT_COLUMN_WIDTH_PX,
		showGridlines: view?.showGridLines === false ? 0 : 1,
		rightToLeft: view?.rightToLeft ? 1 : 0,
		zoomRatio: typeof view?.zoomScale === "number" ? view.zoomScale / 100 : 1,
		mergeData,
		cellData,
		rowData,
		columnData,
	};
}

function collectMergedCoveredCells(merges: string[], mergeData: MergeRange[]): Set<string> {
	const covered = new Set<string>();
	for (const merge of merges) {
		const range = parseRange(merge);
		if (!range) continue;
		mergeData.push(range);
		for (let row = range.startRow; row <= range.endRow; row += 1) {
			for (let column = range.startColumn; column <= range.endColumn; column += 1) {
				if (row === range.startRow && column === range.startColumn) continue;
				covered.add(`${row}:${column}`);
			}
		}
	}
	return covered;
}

function parseRange(range: string): MergeRange | null {
	const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
	if (!match) return null;
	return {
		startRow: Number(match[2]) - 1,
		startColumn: columnLabelToIndex(match[1]) - 1,
		endRow: Number(match[4]) - 1,
		endColumn: columnLabelToIndex(match[3]) - 1,
	};
}

export function columnLabelToIndex(label: string): number {
	let index = 0;
	for (const char of label) index = index * 26 + (char.charCodeAt(0) - 64);
	return index;
}

function maxIndex(record: Record<number, unknown>): number {
	let max = -1;
	for (const key of Object.keys(record)) {
		const index = Number(key);
		if (Number.isInteger(index) && index > max) max = index;
	}
	return max;
}

function readCell(
	cell: ExcelJS.Cell,
	styles: Record<string, Partial<IStyleData>>,
	styleIds: Map<string, string>,
	features: Set<UnsupportedFeature>,
): ICellData | undefined {
	const value = cell.value;
	const data: ICellData = {};

	if (value !== null && typeof value === "object" && "richText" in value) {
		data.v = value.richText.map((run) => run.text).join("");
		data.t = CELL_STRING;
		features.add("richText");
	} else if (value !== null && typeof value === "object" && "hyperlink" in value) {
		data.v = typeof value.text === "string" ? value.text : "";
		data.t = CELL_STRING;
		features.add("hyperlinks");
	} else if (value !== null && typeof value === "object" && "formula" in value) {
		data.f = `=${value.formula}`;
		const result = value.result;
		if (result !== undefined && result !== null) {
			if (typeof result === "number") {
				data.v = result;
				data.t = CELL_NUMBER;
			} else if (typeof result === "boolean") {
				data.v = result;
				data.t = CELL_BOOLEAN;
			} else if (result instanceof Date) {
				data.v = dateToSerial(result);
				data.t = CELL_NUMBER;
			} else if (typeof result === "object" && "richText" in result && Array.isArray((result as { richText?: unknown }).richText)) {
				data.v = ((result as { richText: Array<{ text: string }> }).richText).map((run) => run.text).join("");
				data.t = CELL_STRING;
				features.add("richText");
			} else if (typeof result === "object" && "error" in result) {
				data.v = result.error ?? "#VALUE!";
				data.t = CELL_STRING;
			} else {
				data.v = String(result);
				data.t = CELL_STRING;
			}
		}
	} else if (value !== null && typeof value === "object" && "error" in value) {
		data.v = value.error ?? "#VALUE!";
		data.t = CELL_STRING;
	} else if (value instanceof Date) {
		data.v = dateToSerial(value);
		data.t = CELL_NUMBER;
		if (!cell.numFmt || cell.numFmt === "General") cell.numFmt = "yyyy-mm-dd";
	} else if (typeof value === "number") {
		data.v = value;
		data.t = CELL_NUMBER;
	} else if (typeof value === "boolean") {
		data.v = value;
		data.t = CELL_BOOLEAN;
	} else if (typeof value === "string" && value !== "") {
		data.v = value;
		data.t = CELL_STRING;
	}

	const style = excelStyleToUniver(cell.style, cell.numFmt);
	if (Object.keys(style).length > 0) data.s = internStyle(style, styles, styleIds);

	return data.v !== undefined || data.f !== undefined || data.s !== undefined ? data : undefined;
}

/** 相同样式只存一份：快照体积按样式去重，而不是按格数膨胀。 */
function internStyle(
	style: Partial<IStyleData>,
	styles: Record<string, Partial<IStyleData>>,
	styleIds: Map<string, string>,
): string {
	const key = JSON.stringify(style);
	const existing = styleIds.get(key);
	if (existing) return existing;
	const id = `s${styleIds.size}`;
	styleIds.set(key, id);
	styles[id] = style;
	return id;
}

/** Excel 1900 日期系统：1899-12-30 为序列 0。用 UTC 分量避免时区漂移。 */
function dateToSerial(date: Date): number {
	const utcDays =
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()) /
		86_400_000;
	return utcDays + 25569;
}

/** Excel 列宽（字符数）→ 像素。Calibri 11 的标准近似 px ≈ 7w + 5。 */
function columnWidthToPx(width: number | undefined): number | undefined {
	if (width === undefined || width <= 0) return undefined;
	return Math.round(width * 7 + 5);
}

export function pxToColumnWidth(px: number): number {
	return Math.max(0, Math.round(((px - 5) / 7) * 100) / 100);
}

/** Excel 行高（磅）→ 像素（96dpi）。 */
function rowHeightToPx(points: number | undefined): number | undefined {
	if (points === undefined) return undefined;
	return Math.round(points * (4 / 3));
}

export function pxToRowHeight(px: number): number {
	return Math.round(px * (3 / 4) * 100) / 100;
}

function argbToHex(argb: string): string {
	return `#${argb.toUpperCase().slice(-6)}`;
}

/**
 * 旧格式（.xls/.xlsb/.ods）与 ExcelJS 失败时的兜底：SheetJS 只读值/公式/合并。
 * 结果带 stylesDropped，外层据此禁止覆盖保存。
 */
function readLegacyWorkbook(bytes: Uint8Array): WorkbookModel {
	let workbook: XLSX.WorkBook;
	try {
		workbook = XLSX.read(bytes, { type: "array", cellStyles: false, cellNF: true, cellDates: false });
	} catch (error) {
		console.warn("[office-viewer] SheetJS 亦无法解析该工作簿", error);
		throw new WorkbookReadError("unparsable");
	}
	const sheets: Record<string, Partial<IWorksheetData>> = {};
	const sheetOrder: string[] = [];
	for (const [index, name] of workbook.SheetNames.entries()) {
		const worksheet = workbook.Sheets[name];
		if (!worksheet) continue;
		const sheetId = `sheet-${index + 1}`;
		const cellData: Record<number, Record<number, ICellData>> = {};
		const mergeData = (worksheet["!merges"] ?? []).map((range) => ({
			startRow: range.s.r,
			startColumn: range.s.c,
			endRow: range.e.r,
			endColumn: range.e.c,
		}));
		for (const [address, cell] of Object.entries(worksheet)) {
			if (address.startsWith("!")) continue;
			const decoded = XLSX.utils.decode_cell(address);
			const data: ICellData = {};
			if (cell.f) data.f = `=${cell.f}`;
			if (cell.v !== undefined) {
				data.v = cell.t === "b" ? cell.v > 0 : (cell.v as number | string);
				data.t = cell.t === "b" ? CELL_BOOLEAN : typeof cell.v === "number" ? CELL_NUMBER : CELL_STRING;
			}
			if (data.f !== undefined || data.v !== undefined) (cellData[decoded.r] ??= {})[decoded.c] = data;
		}
		const ref = XLSX.utils.decode_range(worksheet["!ref"] ?? "A1");
		sheetOrder.push(sheetId);
		sheets[sheetId] = {
			id: sheetId,
			name,
			hidden: 0,
			rowCount: Math.max(ref.e.r + 21, 100),
			columnCount: Math.max(ref.e.c + 6, 26),
			freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
			mergeData,
			cellData,
		};
	}
	const snapshot: Partial<IWorkbookData> = { id: "workbook", name: "Workbook", locale: LocaleType.ZH_CN, sheetOrder, sheets };
	return { snapshot, format: "legacy", features: ["stylesDropped"], size: bytes.byteLength, charts: [] };
}

/** ExcelJS 解析后总会填上默认打印参数，这里只认用户显式设置过的项。 */
function hasCustomPageSetup(pageSetup: Partial<ExcelJS.PageSetup>): boolean {
	return (
		pageSetup.paperSize !== undefined ||
		(pageSetup.scale !== undefined && pageSetup.scale !== 100) ||
		pageSetup.fitToPage === true ||
		pageSetup.orientation === "landscape" ||
		pageSetup.printArea !== undefined ||
		pageSetup.printTitlesRow !== undefined ||
		pageSetup.printTitlesColumn !== undefined ||
		pageSetup.blackAndWhite === true ||
		pageSetup.draft === true ||
		(pageSetup.margins !== undefined && !marginsMatchDefaults(pageSetup.margins))
	);
}

const DEFAULT_MARGINS = { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 } as const;

function marginsMatchDefaults(margins: Partial<ExcelJS.Margins>): boolean {
	return Object.entries(DEFAULT_MARGINS).every(([key, value]) => Math.abs((margins[key as keyof ExcelJS.Margins] as number) - value) < 1e-9);
}
