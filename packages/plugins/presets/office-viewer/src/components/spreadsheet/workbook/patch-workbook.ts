import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { ICellData, IWorksheetData } from "@univerjs/core";
import type { WorkbookSnapshot } from "./types";

/**
 * 保真补丁式保存：在原始 xlsx 字节上只替换单元格内容，原样保留其余部件。
 *
 * 与 writeWorkbookModel（从零重建）不同，这条路径不会丢弃 charts/drawings/
 * styles/sharedStrings/pivot 等任何部件。图表、图片、宏等只要没被主动改动，
 * 保存后仍在文件里。
 *
 * 限制：只同步 cellData 中的值/公式；样式沿用原文件对应单元格的 s 索引，
 * 新增单元格使用默认样式。工作簿结构（sheet 顺序/名称/隐藏）不改变。
 */

interface CellPatch {
	address: string;
	xml: string;
}

export interface PatchResult {
	bytes: Uint8Array;
	/** 实际改动的工作表数。 */
	patchedSheets: number;
	/** 实际写入的单元格数。 */
	patchedCells: number;
}

/** 将快照中的单元格值打回原始 xlsx。sheetId → sheetN.xml 的映射由顺序决定。 */
export function patchWorkbook(originalBytes: Uint8Array, snapshot: WorkbookSnapshot): PatchResult {
	const entries = unzipSync(originalBytes);
	const sheets = (snapshot.sheets ?? {}) as Record<string, Partial<IWorksheetData>>;
	const order = snapshot.sheetOrder?.length ? snapshot.sheetOrder : Object.keys(sheets);

	let patchedSheets = 0;
	let patchedCells = 0;

	for (let index = 0; index < order.length; index += 1) {
		const sheetId = order[index];
		const sheet = sheets[sheetId];
		if (!sheet?.cellData) continue;

		const partPath = `xl/worksheets/sheet${index + 1}.xml`;
		const originalXml = entries[partPath] ? strFromU8(entries[partPath]) : undefined;
		if (!originalXml) continue;

		const patches = buildCellPatches(sheet.cellData as Record<number, Record<number, ICellData>>);
		if (patches.length === 0) continue;

		const patched = patchSheetData(originalXml, patches);
		entries[partPath] = strToU8(patched);
		patchedSheets += 1;
		patchedCells += patches.length;
	}

	return { bytes: zipSync(entries), patchedSheets, patchedCells };
}

function buildCellPatches(cellData: Record<number, Record<number, ICellData>>): CellPatch[] {
	const patches: CellPatch[] = [];
	for (const [rowKey, row] of Object.entries(cellData)) {
		if (!row) continue;
		const rowIndex = Number(rowKey);
		if (!Number.isInteger(rowIndex) || rowIndex < 0) continue;
		for (const [columnKey, cell] of Object.entries(row)) {
			if (!cell) continue;
			const columnIndex = Number(columnKey);
			if (!Number.isInteger(columnIndex) || columnIndex < 0) continue;
			const address = `${columnIndexToLabel(columnIndex + 1)}${rowIndex + 1}`;
			const xml = buildCellXml(address, cell);
			if (xml) patches.push({ address, xml });
		}
	}
	return patches;
}

/** 生成单个 <c> 元素；保留调用方后续注入的原 s 样式索引。 */
function buildCellXml(address: string, cell: ICellData): string {
	const formula = typeof cell.f === "string" ? cell.f.replace(/^=/, "") : undefined;
	const value = cell.v;

	// 字符串：用 inlineStr，避免改动 sharedStrings.xml。
	if (typeof value === "string") {
		const cached = formula ? `<v>${escapeXml(value)}</v>` : "";
		const formulaXml = formula ? `<f>${escapeXml(formula)}</f>${cached}` : `<is><t xml:space="preserve">${escapeXml(value)}</t></is>`;
		const type = formula ? "" : ' t="inlineStr"';
		return `<c r="${address}"${type}>${formulaXml}</c>`;
	}

	if (typeof value === "number" && Number.isFinite(value)) {
		const formulaXml = formula ? `<f>${escapeXml(formula)}</f>` : "";
		return `<c r="${address}">${formulaXml}<v>${value}</v></c>`;
	}

	if (typeof value === "boolean") {
		const formulaXml = formula ? `<f>${escapeXml(formula)}</f>` : "";
		return `<c r="${address}" t="b">${formulaXml}<v>${value ? 1 : 0}</v></c>`;
	}

	// 只有公式没有缓存值：写公式，让 Excel 打开时重算。
	if (formula) return `<c r="${address}"><f>${escapeXml(formula)}</f></c>`;

	// 空 cell：保留为空元素，不清掉样式由外层注入。
	return `<c r="${address}"/>`;
}

/**
 * 替换 <sheetData> 中的单元格。策略：
 * 1. 收集原文件中每个 <c r="..."> 的 s（样式索引）与所在 <row r="...">。
 * 2. 对有补丁的地址：用新 XML 替换原 cell，并回填原 s。
 * 3. 对原文件有、补丁里没有的 cell：原样保留（保住样式/合并/数据校验锚点）。
 * 4. 对补丁里有、原文件没有的 cell：插入到对应 row；row 不存在则新建。
 */
function patchSheetData(xml: string, patches: CellPatch[]): string {
	const sheetDataMatch = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/.exec(xml);
	if (!sheetDataMatch) return xml;

	const inner = sheetDataMatch[1] ?? "";
	const patchMap = new Map(patches.map((patch) => [patch.address, patch.xml]));
	const existingStyles = collectCellStyles(inner);

	// 用带样式的版本覆盖补丁 XML。
	for (const [address, cellXml] of patchMap) {
		const style = existingStyles.get(address);
		if (!style) continue;
		patchMap.set(address, injectStyle(cellXml, style));
	}

	const rowRegex = /(<row\b[^>]*\br="(\d+)"[^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
	let changed = false;
	let lastIndex = 0;
	let result = "";
	let match: RegExpExecArray | null;
	const handled = new Set<string>();

	while ((match = rowRegex.exec(inner)) !== null) {
		const rowNumber = Number(match[2]);
		const body = match[3] ?? "";
		let nextBody = body;

		// 替换该行内已有 cell。
		nextBody = nextBody.replace(/<c\b[^>]*\br="([A-Z]+\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g, (cellXml, address: string) => {
			const replacement = patchMap.get(address);
			if (!replacement) return cellXml;
			handled.add(address);
			changed = true;
			return replacement;
		});

		// 插入该行新增 cell，按列顺序。
		const additions = [...patchMap.entries()].filter(([address]) => {
			if (handled.has(address)) return false;
			return parseAddressRow(address) === rowNumber;
		});
		if (additions.length > 0) {
			additions.sort(([a], [b]) => columnFromAddress(a) - columnFromAddress(b));
			const insertXml = additions.map(([, cellXml]) => cellXml).join("");
			nextBody += insertXml;
			for (const [address] of additions) handled.add(address);
			changed = true;
		}

		result += inner.slice(lastIndex, match.index) + match[1] + (nextBody ? `>${nextBody}</row>` : "/>");
		lastIndex = match.index + match[0].length;
	}
	result += inner.slice(lastIndex);

	// 还有没落进任何 row 的 cell：新建 row 追加到 sheetData 末尾。
	const remaining = [...patchMap.entries()].filter(([address]) => !handled.has(address));
	if (remaining.length > 0) {
		const byRow = new Map<number, string[]>();
		for (const [address, cellXml] of remaining) {
			const row = parseAddressRow(address);
			const list = byRow.get(row) ?? [];
			list.push(cellXml);
			byRow.set(row, list);
		}
		const rows = [...byRow.entries()]
			.sort(([a], [b]) => a - b)
			.map(([row, cells]) => `<row r="${row}">${cells.join("")}</row>`)
			.join("");
		result += rows;
		changed = true;
	}

	if (!changed) return xml;
	// 重建 sheetData 块：统一用成对标签，去掉原本可能的自闭合写法。
	const replacement = `<sheetData>${result}</sheetData>`;
	return xml.slice(0, sheetDataMatch.index) + replacement + xml.slice(sheetDataMatch.index + sheetDataMatch[0].length);
}

function collectCellStyles(sheetData: string): Map<string, string> {
	const map = new Map<string, string>();
	const regex = /<c\b[^>]*\br="([A-Z]+\d+)"[^>]*\/?>/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(sheetData)) !== null) {
		const style = /\bs="(\d+)"/.exec(match[0])?.[1];
		if (style) map.set(match[1], style);
	}
	return map;
}

function injectStyle(cellXml: string, style: string): string {
	if (/\bs="\d+"/.test(cellXml)) return cellXml;
	return cellXml.replace(/^<c\b/, `<c s="${style}"`);
}

function columnFromAddress(address: string): number {
	const letters = /^[A-Z]+/.exec(address)?.[0] ?? "A";
	let index = 0;
	for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
	return index;
}

function parseAddressRow(address: string): number {
	return Number(/\d+$/.exec(address)?.[0] ?? "1");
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

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}
