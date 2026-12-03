import ExcelJS from "exceljs";
import type { ICellData, IStyleData, IWorksheetData } from "@univerjs/core";
import { MAX_CELL_TEXT_LENGTH, type WorkbookSnapshot } from "./types";
import { pxToColumnWidth, pxToRowHeight } from "./read-workbook";
import { univerStyleToExcel } from "./styles";

/**
 * Univer 快照 → xlsx 字节。
 *
 * 从零重建工作簿（不复用原文件 XML），因此只写入快照里真实存在的特性：
 * 值、公式、数字格式、字体/填充/边框/对齐、合并、冻结、行列尺寸与隐藏、工作表顺序与显隐。
 * 图表、批注、条件格式等由调用方在保存前拦截（feature 检测），不会走到这里。
 */
export async function writeWorkbookModel(snapshot: WorkbookSnapshot): Promise<Uint8Array> {
	const workbook = new ExcelJS.Workbook();
	workbook.created = new Date();
	workbook.modified = new Date();
	// 保存后让 Excel 重新计算：Univer 侧公式缓存可能不含本次会话外的依赖。
	workbook.calcProperties.fullCalcOnLoad = true;

	const styles = (snapshot.styles ?? {}) as Record<string, Partial<IStyleData>>;
	const sheets = (snapshot.sheets ?? {}) as Record<string, Partial<IWorksheetData>>;
	const order = snapshot.sheetOrder?.length ? snapshot.sheetOrder : Object.keys(sheets);

	for (const sheetId of order) {
		const sheet = sheets[sheetId];
		if (!sheet) continue;
		writeWorksheet(workbook, sheet, styles);
	}

	const buffer = await workbook.xlsx.writeBuffer();
	return new Uint8Array(buffer as ArrayBuffer);
}

function writeWorksheet(workbook: ExcelJS.Workbook, sheet: Partial<IWorksheetData>, styles: Record<string, Partial<IStyleData>>): void {
	const worksheet = workbook.addWorksheet(sheet.name ?? "Sheet", {
		state: sheet.hidden === 2 ? "veryHidden" : sheet.hidden === 1 ? "hidden" : "visible",
		properties: {
			...(sheet.tabColor ? { tabColor: { argb: hexToArgb(sheet.tabColor) } } : {}),
			...(sheet.defaultColumnWidth ? { defaultColWidth: pxToColumnWidth(sheet.defaultColumnWidth) } : {}),
			...(sheet.defaultRowHeight ? { defaultRowHeight: pxToRowHeight(sheet.defaultRowHeight) } : {}),
		},
		views: [buildView(sheet)],
	});

	// 列：宽度/隐藏
	for (const [index, column] of Object.entries(sheet.columnData ?? {})) {
		if (!column) continue;
		const target = worksheet.getColumn(Number(index) + 1);
		if (typeof column.w === "number") target.width = pxToColumnWidth(column.w);
		if (column.hd) target.hidden = true;
	}

	// 行：高度/隐藏
	for (const [index, row] of Object.entries(sheet.rowData ?? {})) {
		if (!row) continue;
		const target = worksheet.getRow(Number(index) + 1);
		if (typeof row.h === "number") target.height = pxToRowHeight(row.h);
		if (row.hd) target.hidden = true;
	}

	// 合并先占位，再写值：ExcelJS 会把非左上角单元格的值清空。
	for (const merge of sheet.mergeData ?? []) {
		worksheet.mergeCells(merge.startRow + 1, merge.startColumn + 1, merge.endRow + 1, merge.endColumn + 1);
	}

	for (const [rowIndex, row] of Object.entries(sheet.cellData ?? {})) {
		if (!row) continue;
		for (const [columnIndex, cell] of Object.entries(row)) {
			if (!cell) continue;
			writeCell(worksheet.getCell(Number(rowIndex) + 1, Number(columnIndex) + 1), cell, styles);
		}
	}
}

function buildView(sheet: Partial<IWorksheetData>): Partial<ExcelJS.WorksheetViewFrozen> | Partial<ExcelJS.WorksheetViewNormal> {
	const freeze = sheet.freeze;
	const frozen = freeze && ((freeze.xSplit ?? 0) > 0 || (freeze.ySplit ?? 0) > 0);
	const base = {
		showGridLines: sheet.showGridlines !== 0,
		rightToLeft: sheet.rightToLeft === 1,
		...(typeof sheet.zoomRatio === "number" && sheet.zoomRatio !== 1 ? { zoomScale: Math.round(sheet.zoomRatio * 100) } : {}),
	};
	if (frozen) {
		return {
			...base,
			state: "frozen",
			xSplit: freeze.xSplit ?? 0,
			ySplit: freeze.ySplit ?? 0,
			topLeftCell: `${columnIndexToLabel((freeze.startColumn ?? freeze.xSplit ?? 0) + 1)}${(freeze.startRow ?? freeze.ySplit ?? 0) + 1}`,
		};
	}
	return { ...base, state: "normal" };
}

function columnIndexToLabel(index: number): string {
	let label = "";
	let value = index;
	while (value > 0) {
		const remainder = (value - 1) % 26;
		label = String.fromCharCode(65 + remainder) + label;
		value = Math.floor((value - 1) / 26);
	}
	return label || "A";
}

function writeCell(cell: ExcelJS.Cell, data: ICellData, styles: Record<string, Partial<IStyleData>>): void {
	const value = data.v;
	const formula = data.f;

	if (formula) {
		cell.value = {
			formula: formula.startsWith("=") ? formula.slice(1) : formula,
			result: toFormulaResult(value),
		};
	} else if (typeof value === "number") {
		cell.value = value;
	} else if (typeof value === "boolean") {
		cell.value = value;
	} else if (typeof value === "string") {
		cell.value = value.length > MAX_CELL_TEXT_LENGTH ? value.slice(0, MAX_CELL_TEXT_LENGTH) : value;
	}

	const styleIdKey = typeof data.s === "string" ? data.s : undefined;
	const style = univerStyleToExcel(styleIdKey, styles);
	if (Object.keys(style).length > 0) {
		if (style.font) cell.font = style.font;
		if (style.fill) cell.fill = style.fill;
		if (style.border) cell.border = style.border;
		if (style.alignment) cell.alignment = style.alignment;
		if (style.numFmt) cell.numFmt = style.numFmt;
	}
}

function toFormulaResult(value: ICellData["v"]): string | number | boolean | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
	return String(value);
}

function hexToArgb(hex: string): string {
	const value = hex.replace("#", "").toUpperCase();
	return value.length === 6 ? `FF${value}` : value;
}
