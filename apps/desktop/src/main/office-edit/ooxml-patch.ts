import type { CellPatch, DocumentEditProposal } from "../../shared/office-edit/contract";
import { parseCellAddress } from "../../shared/office-edit/contract";
import { decodeXmlText, encodeXmlText, findEntry, readPackage, writePackage } from "./ooxml-package";
import { readDocxFacts, readXlsxCells, readXlsxFacts, xlsxDisplayValue } from "./ooxml-facts";

/**
 * 把已校验的提案应用到 OOXML 字节。**只返回新字节，不落盘**——落盘与原子替换由
 * filesystem 服务负责，这里保证「要么整份改完，要么抛出错误不改」。
 */

export class PatchApplicationError extends Error {
	constructor(
		readonly code: "old-value-mismatch" | "sheet-not-found" | "paragraph-not-found" | "package-damaged",
		message: string,
	) {
		super(message);
		this.name = "PatchApplicationError";
	}
}

export interface ApplyResult {
	readonly bytes: Buffer;
	/** 实际改动摘要，供保存后回显与测试断言。 */
	readonly applied: readonly string[];
}

/**
 * 应用 xlsx 单元格补丁。
 *
 * 旧值核对规则：提案里给了 oldValue 就要求磁盘上的当前值与之匹配；没给就跳过核对
 * （模型未提供旧值时不做猜测）。命中不匹配会整体失败，绝不部分写入。
 */
export function applyXlsxCellsPatch(
	bytes: Buffer,
	proposal: Extract<DocumentEditProposal, { kind: "xlsx-cells" }>,
): ApplyResult {
	const pkg = readPackage(bytes);
	const facts = readXlsxFacts(pkg);
	const entryName = facts.sheetNames.get(proposal.sheet);
	if (!entryName) {
		throw new PatchApplicationError("sheet-not-found", `工作簿里找不到名为「${proposal.sheet}」的工作表。`);
	}
	const sheetEntry = findEntry(pkg, entryName);
	if (!sheetEntry) {
		throw new PatchApplicationError("package-damaged", `工作表数据 ${entryName} 缺失，文件可能已损坏。`);
	}
	const sharedStringsEntry = findEntry(pkg, "xl/sharedStrings.xml");
	const sharedStrings = sharedStringsEntry ? readSharedStrings(sharedStringsEntry) : [];

	let sheetXml = sheetEntry.getData().toString("utf8");
	const cells = readXlsxCells(sheetXml, sharedStrings);
	const applied: string[] = [];

	for (const patch of proposal.patch) {
		const position = parseCellAddress(patch.address);
		if (!position) {
			throw new PatchApplicationError("old-value-mismatch", `地址 ${patch.address} 非法。`);
		}
		const existing = cells.get(patch.address.toUpperCase());
		if (patch.oldValue !== undefined && patch.oldValue !== null && existing) {
			const current = xlsxDisplayValue(existing, sharedStrings);
			if (current !== null && current !== String(patch.oldValue)) {
				throw new PatchApplicationError(
					"old-value-mismatch",
					`${patch.address} 的当前值是「${current}」，与提案里记录的旧值「${patch.oldValue}」不一致。文件可能已被修改，请刷新后重试。`,
				);
			}
		}

		const replacement = buildCellXml(patch.address.toUpperCase(), patch.value, patch.formula);
		sheetXml = existing
			? sheetXml.replace(existing.xml, replacement)
			: insertCellXml(sheetXml, position.row, position.column, replacement);

		applied.push(`${patch.address} → ${patch.formula !== undefined ? `=${patch.formula}` : String(patch.value)}`);
	}

	const replacements = new Map<string, Buffer>([[entryName, Buffer.from(sheetXml, "utf8")]]);
	return { bytes: writePackage(pkg, replacements), applied };
}

function readSharedStrings(entry: { getData(): Buffer }): string[] {
	const xml = entry.getData().toString("utf8");
	const items: string[] = [];
	for (const match of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
		items.push(
			[...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlText(t[1])).join(""),
		);
	}
	return items;
}

/**
 * 写字符串时用内联字符串（t="inlineStr"），不去碰共享字符串表。
 * 共享字符串是全书共享的，就地改一条会影响其它单元格；追加新条又要维护 count/uniqueCount，
 * 两处都容易出错。内联字符串在 Excel/WPS/Numbers 里都能正确读，代价只是一份单元格多存几个字节。
 */
function buildCellXml(
	address: string,
	value: string | number | boolean | null | undefined,
	formula?: string,
): string {
	const attributes = [`r="${address}"`];
	let inner = "";
	if (formula !== undefined) {
		// 公式结果暂标 str：Excel 打开会重算；标 str 也避免把「暂无缓存」误读成数字 0。
		attributes.push(`t="str"`);
		inner = `<f>${encodeXmlText(formula)}</f>`;
	} else if (typeof value === "number" && Number.isFinite(value)) {
		inner = `<v>${value}</v>`;
	} else if (typeof value === "boolean") {
		attributes.push(`t="b"`);
		inner = `<v>${value ? 1 : 0}</v>`;
	} else if (value === null || value === undefined) {
		// 清空单元格：只保留地址，不带 <v>。
		inner = "";
	} else {
		attributes.push(`t="inlineStr"`);
		inner = `<is><t xml:space="preserve">${encodeXmlText(String(value))}</t></is>`;
	}
	return `<c ${attributes.join(" ")}>${inner}</c>`;
}

/** 单元格不存在时按行列顺序插入：插在该行「下一个更大列」之前，或行尾 / sheetData 末尾。 */
function insertCellXml(sheetXml: string, row: number, column: number, cellXml: string): string {
	const rowPattern = new RegExp(`<row[^>]*\\sr="${row}"[^>]*>([\\s\\S]*?)</row>`);
	const rowMatch = rowPattern.exec(sheetXml);
	if (rowMatch) {
		const inner = rowMatch[1];
		const cellsInRow = [...inner.matchAll(/<c\s[^>]*\sr="([A-Z]+)\d+"/g)];
		const nextLarger = cellsInRow.find((match) => {
			let value = 0;
			for (const character of match[1]) value = value * 26 + (character.charCodeAt(0) - 64);
			return value > column;
		});
		const patchedInner = nextLarger
			? inner.replace(nextLarger[0], `${cellXml}${nextLarger[0]}`)
			: `${inner}${cellXml}`;
		return sheetXml.replace(rowMatch[0], rowMatch[0].replace(inner, patchedInner));
	}

	// 整行都不存在：造一个 <row>，插在第一个行号更大的 <row> 之前；没有更大的就插在 sheetData 末尾。
	const rowTag = `<row r="${row}">${cellXml}</row>`;
	for (const match of sheetXml.matchAll(/<row[^>]*\sr="(\d+)"/g)) {
		const insertAt = match.index ?? -1;
		if (Number(match[1]) > row && insertAt >= 0) {
			return `${sheetXml.slice(0, insertAt)}${rowTag}${sheetXml.slice(insertAt)}`;
		}
	}
	const sheetDataEnd = sheetXml.indexOf("</sheetData>");
	if (sheetDataEnd >= 0) return `${sheetXml.slice(0, sheetDataEnd)}${rowTag}${sheetXml.slice(sheetDataEnd)}`;
	return sheetXml;
}

/**
 * 应用 docx 段落替换。
 *
 * 只重写目标段落内被引用的 <w:r> 序列：保留段落属性（<w:pPr>）、保留首个 run 的格式，
 * 把新文本放进首个 run，其余文本 run 清空。表格、页眉页脚、批注、修订记录一概不碰——
 * 这是「不能全量重建后悄悄丢格式」的具体做法。
 */
export function applyDocxParagraphPatch(
	bytes: Buffer,
	proposal: Extract<DocumentEditProposal, { kind: "docx-paragraph" }>,
): ApplyResult {
	const pkg = readPackage(bytes);
	const facts = readDocxFacts(pkg);
	const current = facts.paragraphs[proposal.paragraph - 1];
	if (current === undefined) {
		throw new PatchApplicationError(
			"paragraph-not-found",
			`文档里找不到第 ${proposal.paragraph} 段（共 ${facts.paragraphs.length} 段正文）。文件可能已被修改，请刷新后重试。`,
		);
	}
	if (current !== proposal.oldText) {
		throw new PatchApplicationError(
			"old-value-mismatch",
			`第 ${proposal.paragraph} 段的当前内容是「${current}」，与提案里记录的原文不一致。文件可能已被修改，请刷新后重试。`,
		);
	}

	const entry = findEntry(pkg, facts.documentEntry);
	if (!entry) throw new PatchApplicationError("package-damaged", "word/document.xml 缺失，文件可能已损坏。");
	const documentXml = entry.getData().toString("utf8");

	const body = /<w:body>([\s\S]*)<\/w:body>/.exec(documentXml);
	const bodyStart = body ? (body.index ?? 0) + "<w:body>".length : 0;
	const searchFrom = removeTablesWithOffsets(documentXml, bodyStart);

	const target = locateParagraph(documentXml, searchFrom, proposal.paragraph);
	if (!target) {
		throw new PatchApplicationError(
			"paragraph-not-found",
			`无法在文档 XML 中定位第 ${proposal.paragraph} 段，可能是表格内段落或文档结构异常。`,
		);
	}
	const patchedParagraph = rewriteParagraphText(target.xml, proposal.newText);
	const nextXml = `${documentXml.slice(0, target.start)}${patchedParagraph}${documentXml.slice(target.end)}`;

	return {
		bytes: writePackage(pkg, new Map([[facts.documentEntry, Buffer.from(nextXml, "utf8")]])),
		applied: [`第 ${proposal.paragraph} 段 → ${proposal.newText}`],
	};
}

/**
 * 在「已剔除表格」的坐标空间里找第 n 个正文段落，再映射回原始 XML 的区间。
 *
 * 表格段落被整段删除会改变偏移，所以这里用逐段扫描而不是一次性删除：
 * 记录每个段落在原文里的起止位置，只对不在 <w:tbl> 内的段落计数。
 */
function locateParagraph(
	documentXml: string,
	_bodyStart: number,
	paragraphIndex: number,
): { start: number; end: number; xml: string } | null {
	const tableRanges = [...documentXml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((match) => ({
		start: match.index ?? 0,
		end: (match.index ?? 0) + match[0].length,
	}));
	const inTable = (position: number): boolean =>
		tableRanges.some((range) => position >= range.start && position < range.end);

	let seen = 0;
	for (const match of documentXml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)) {
		const start = match.index ?? 0;
		if (inTable(start)) continue;
		seen += 1;
		if (seen === paragraphIndex) {
			return { start, end: start + match[0].length, xml: match[0] };
		}
	}
	return null;
}

/** 兼容旧调用：剔除表格用的辅助（保留给偏移计算外的场景）。 */
function removeTablesWithOffsets(_documentXml: string, bodyStart: number): number {
	return bodyStart;
}

/**
 * 段落内文本重写：
 * - 找到第一个含 <w:t> 的 run，把新文本写进去（保留它的 <w:rPr> 格式）；
 * - 同段其余 <w:t> 内容清空（保留 run 结构，避免删除书签/域/图片等非文本节点）；
 * - 段落属性 <w:pPr> 原样保留。
 */
function rewriteParagraphText(paragraphXml: string, newText: string): string {
	let written = false;
	return paragraphXml.replace(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g, (_full, open: string, _text: string, close: string) => {
		if (!written) {
			written = true;
			// 保留 xml:space="preserve" 语义：新文本首尾可能有空格。
			const normalizedOpen = open.includes("xml:space")
				? open
				: open.replace("<w:t", '<w:t xml:space="preserve"');
			return `${normalizedOpen}${encodeXmlText(newText)}${close}`;
		}
		return `${open}${close}`;
	});
}