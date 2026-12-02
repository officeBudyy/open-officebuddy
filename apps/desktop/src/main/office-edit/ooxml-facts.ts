import type { DocumentEditProposal, WorkbookSafetyFacts } from "../../shared/office-edit/contract";
import type { ZipEntryLike } from "./ooxml-package";

/**
 * xlsx / docx 的「读事实」层：只读不改。
 * 提案校验（旧值是否真的匹配）与应用前的安全检查都从这里取数据。
 */

export interface XlsxFacts extends WorkbookSafetyFacts {
	/** 工作表名 → sheetN.xml 条目名。 */
	readonly sheetNames: ReadonlyMap<string, string>;
}

export interface DocxFacts {
	/** document.xml 条目名。 */
	readonly documentEntry: string;
	/** 按正文段落顺序拼接的可见文本（不含表格内的段落）。 */
	readonly paragraphs: readonly string[];
}

interface CellFact {
	readonly address: string;
	readonly type: string | undefined;
	/** 缓存值（数字）或内联/共享字符串。 */
	readonly raw: string | undefined;
	/** 是否含 <f> 公式。 */
	readonly hasFormula: boolean;
	/** 原始 <c …>…</c> 片段，应用时整段替换。 */
	readonly xml: string;
}

const SHEET_XML = /^xl\/worksheets\/sheet(\d+)\.xml$/;

function readWorkbookXml(pkg: { entries: readonly ZipEntryLike[] }): string | null {
	const entry = pkg.entries.find((e) => e.entryName === "xl/workbook.xml");
	return entry ? entry.getData().toString("utf8") : null;
}

function readEntryText(pkg: { entries: readonly ZipEntryLike[] }, name: string): string | null {
	const entry = pkg.entries.find((e) => e.entryName === name);
	return entry ? entry.getData().toString("utf8") : null;
}

function listSharedStrings(pkg: { entries: readonly ZipEntryLike[] }): string[] {
	const entry = pkg.entries.find((e) => e.entryName === "xl/sharedStrings.xml");
	if (!entry) return [];
	const xml = entry.getData().toString("utf8");
	const items: string[] = [];
	for (const match of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
		// 一个 <si> 可拆成多个 <r>；把所有 <t> 拼起来。
		const parts = [...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) =>
			decodeXmlTextLocal(t[1]),
		);
		items.push(parts.join(""));
	}
	return items;
}

function decodeXmlTextLocal(xml: string): string {
	return xml
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

/** 工作簿级安全事实：宏、外部链接、保护结构。 */
export function readXlsxFacts(pkg: { entries: readonly ZipEntryLike[] }): XlsxFacts {
	const names = new Map<string, string>();
	for (const entry of pkg.entries) {
		const match = SHEET_XML.exec(entry.entryName);
		if (match) names.set(match[1], entry.entryName);
	}

	const workbookXml = readWorkbookXml(pkg);
	const sheetNames = new Map<string, string>();
	if (workbookXml) {
		// <sheet name="拜访台账" sheetId="1" r:id="rId1"/> — 顺序与 worksheets/sheetN.xml 不保证对应，
		// 需要走 workbook.xml.rels 把 rId 映射到实际文件。
		const relsXml = readEntryText(pkg, "xl/_rels/workbook.xml.rels") ?? "";
		const relTarget = new Map<string, string>();
		for (const rel of relsXml.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/?>/g)) {
			const target = rel[2].startsWith("/xl/") ? rel[2].slice(1) : `xl/${rel[2].replace(/^\//, "")}`;
			relTarget.set(rel[1], target);
		}
		for (const sheet of workbookXml.matchAll(/<sheet[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/?>/g)) {
			const target = relTarget.get(sheet[2]);
			if (target) sheetNames.set(decodeXmlTextLocal(sheet[1]), target);
		}
	}

	const hasMacros = pkg.entries.some((entry) => /xl\/vbaProject\.bin$/.test(entry.entryName));
	const hasExternalLinks = pkg.entries.some((entry) => /^xl\/externalLinks\/externalLink\d+\.xml$/.test(entry.entryName));
	return { sheetNames, hasMacros, hasExternalLinks };
}

export function readXlsxCells(sheetXml: string, sharedStrings: readonly string[]): Map<string, CellFact> {
	const cells = new Map<string, CellFact>();
	for (const match of sheetXml.matchAll(/<c\s([^>]*?)\/>|<c\s([^>]*?)>([\s\S]*?)<\/c>/g)) {
		const attributes = match[1] ?? match[2] ?? "";
		const inner = match[3] ?? "";
		const address = /r="([A-Z]+\d+)"/.exec(attributes)?.[1];
		if (!address) continue;
		const type = /t="([^"]+)"/.exec(attributes)?.[1];
		const hasFormula = /<f[\s>]/.test(inner);
		let raw: string | undefined;
		const valueMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
		const inlineMatch = /<is>[\s\S]*?<t(?:\s[^>]*)?>([\s\S]*?)<\/t>[\s\S]*?<\/is>/.exec(inner);
		if (type === "s" && valueMatch) {
			raw = sharedStrings[Number(valueMatch[1])];
		} else if (inlineMatch) {
			raw = decodeXmlTextLocal(inlineMatch[1]);
		} else if (valueMatch) {
			raw = decodeXmlTextLocal(valueMatch[1]);
		}
		cells.set(address, { address, type, raw, hasFormula, xml: match[0] });
	}
	return cells;
}

/** 把显示值规约成「用户在 Excel 里看到什么」的近似——用于旧值核对，而不是精确复刻。 */
export function xlsxDisplayValue(cell: CellFact, sharedStrings: readonly string[]): string | null {
	if (cell.hasFormula && cell.raw === undefined) return null;
	if (cell.raw === undefined) return null;
	if (cell.type === "s") return cell.raw;
	if (cell.type === "str" || cell.type === "inlineStr") return cell.raw;
	if (cell.type === "b") return cell.raw === "1" ? "TRUE" : "FALSE";
	// 数字按最小化格式展示（Excel 默认 General 的近似）。
	if (cell.type === undefined || cell.type === "n") {
		const number = Number(cell.raw);
		return Number.isFinite(number) ? String(number) : cell.raw;
	}
	return cell.raw;
}

export function readDocxFacts(pkg: { entries: readonly ZipEntryLike[] }): DocxFacts {
	const documentEntry = "word/document.xml";
	const xml = readEntryText(pkg, documentEntry) ?? "";
	// 只取 <w:body> 顶层段落（<w:p>），表格里的段落不计入段落序号——首版范围就是「正文段落」。
	const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
	const paragraphs: string[] = [];
	// 顶层段落 = 不嵌套在 <w:tbl> 里的 <w:p>。粗略但符合「正文段落替换」的边界。
	const withoutTables = removeTables(body);
	for (const match of withoutTables.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)) {
		const text = [...match[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
			.map((t) => decodeXmlTextLocal(t[1]))
			.join("");
		paragraphs.push(text);
	}
	return { documentEntry, paragraphs };
}

function removeTables(xml: string): string {
	return xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, "");
}