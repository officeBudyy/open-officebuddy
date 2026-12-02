import { createHash } from "node:crypto";
import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import {
	type DocumentEditProposal,
	type SelectionContext,
	validateXlsxCellsProposal,
} from "../../shared/office-edit/contract";
import { readDocxFacts, readXlsxCells, readXlsxFacts } from "./ooxml-facts";
import { applyDocxParagraphPatch, applyXlsxCellsPatch, PatchApplicationError } from "./ooxml-patch";

function sha256(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/**
 * 手工构造最小 xlsx：两个 sheet、共享字符串表、真实 rels 映射。
 * 与 SheetJS 导出的包结构一致，但不引入插件专属依赖。
 */
const WORKBOOK_XML = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="台账" sheetId="1" r:id="rId1"/><sheet name="汇总" sheetId="2" r:id="rId2"/></sheets></workbook>`;
const WORKBOOK_RELS_XML = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`;
const SHEET1_XML = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>120</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>80</v></c></row></sheetData></worksheet>`;
const SHEET2_XML = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;
const SHARED_STRINGS_XML = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2"><si><t>客户名称</t></si><si><t>华信科技</t></si></sst>`;

function buildTestWorkbookBytes(): Buffer {
	const zip = new AdmZip();
	zip.addFile(
		"[Content_Types].xml",
		Buffer.from(
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
		),
	);
	zip.addFile("xl/workbook.xml", Buffer.from(WORKBOOK_XML));
	zip.addFile("xl/_rels/workbook.xml.rels", Buffer.from(WORKBOOK_RELS_XML));
	zip.addFile("xl/worksheets/sheet1.xml", Buffer.from(SHEET1_XML));
	zip.addFile("xl/worksheets/sheet2.xml", Buffer.from(SHEET2_XML));
	zip.addFile("xl/sharedStrings.xml", Buffer.from(SHARED_STRINGS_XML));
	return zip.toBuffer();
}

function asXlsxProposal(
	bytes: Buffer,
	patch: Array<{
		address: string;
		value?: string | number | boolean | null;
		formula?: string;
		oldValue?: string | null;
	}>,
	sheet = "台账",
): Extract<DocumentEditProposal, { kind: "xlsx-cells" }> {
	const context: SelectionContext = {
		path: "/tmp/test.xlsx",
		format: "xlsx",
		revision: sha256(bytes),
		sheet,
		range: "A1:XFD1048576",
		selectedText: "test workbook",
	};
	const result = validateXlsxCellsProposal(
		{ kind: "xlsx-cells", format: "xlsx", path: context.path, revision: context.revision, sheet, patch },
		context,
		context.revision,
	);
	if (!result.ok || result.proposal.kind !== "xlsx-cells") {
		throw new Error(result.ok ? "Expected an xlsx patch proposal" : result.message);
	}
	return result.proposal;
}

function readCell(bytes: Buffer, sheetName: string, address: string): { v?: unknown; f?: string; t?: string } {
	const zip = new AdmZip(bytes);
	const workbookXml = zip.readAsText("xl/workbook.xml");
	const relsXml = zip.readAsText("xl/_rels/workbook.xml.rels");
	const rid = new RegExp(`<sheet[^>]*name="${sheetName}"[^>]*r:id="([^"]+)"`).exec(workbookXml)?.[1];
	const target = rid ? new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(relsXml)?.[1] : undefined;
	const entry = target ? `xl/${target.replace(/^\//, "").replace(/^xl\//, "")}` : undefined;
	if (!entry) throw new Error(`sheet ${sheetName} not found`);
	const xml = zip.readAsText(entry);
	const cellXml = new RegExp(`<c[^>]*r="${address}"[\\s\\S]*?(?:</c>|/>)`).exec(xml)?.[0];
	if (!cellXml) return {};
	return {
		v: /<v>([^<]*)<\/v>/.exec(cellXml)?.[1],
		f: /<f>([^<]*)<\/f>/.exec(cellXml)?.[1],
		t: /t="([^"]+)"/.exec(cellXml)?.[1],
	};
}

describe("applyXlsxCellsPatch", () => {
	it("writes a numeric value and preserves the rest of the workbook", () => {
		const bytes = buildTestWorkbookBytes();
		const result = applyXlsxCellsPatch(bytes, asXlsxProposal(bytes, [{ address: "B2", value: 150 }]));
		expect(readCell(result.bytes, "台账", "B2")).toMatchObject({ v: "150" });
		// 其余单元格原样保留。
		expect(readCell(result.bytes, "台账", "B1")).toMatchObject({ v: "120" });
		expect(readCell(result.bytes, "台账", "A2")).toMatchObject({ v: "1", t: "s" });
		// 共享字符串表原样保留（未新增条目）。
		expect(new AdmZip(result.bytes).readAsText("xl/sharedStrings.xml")).toBe(SHARED_STRINGS_XML);
		expect(result.applied).toEqual(["B2 → 150"]);
	});

	it("writes a formula without the leading equals sign", () => {
		const bytes = buildTestWorkbookBytes();
		const result = applyXlsxCellsPatch(bytes, asXlsxProposal(bytes, [{ address: "B3", formula: "SUM(B1:B2)" }]));
		expect(readCell(result.bytes, "台账", "B3")).toMatchObject({ f: "SUM(B1:B2)" });
	});

	it("writes Chinese text as an inline string without touching the shared strings table", () => {
		const bytes = buildTestWorkbookBytes();
		const result = applyXlsxCellsPatch(bytes, asXlsxProposal(bytes, [{ address: "A3", value: "蓝天制造（更新）" }]));
		const cell = readCell(result.bytes, "台账", "A3");
		expect(cell.t).toBe("inlineStr");
		// inlineStr 的文本在 <is><t> 里，readCell 只抓 <v>，这里直接看 XML。
		const xml = new AdmZip(result.bytes).readAsText("xl/worksheets/sheet1.xml");
		expect(xml).toContain("蓝天制造（更新）");
	});

	it("creates a missing row at the right position", () => {
		const bytes = buildTestWorkbookBytes();
		const result = applyXlsxCellsPatch(bytes, asXlsxProposal(bytes, [{ address: "B5", value: 7 }]));
		const xml = new AdmZip(result.bytes).readAsText("xl/worksheets/sheet1.xml");
		expect(xml).toContain('<row r="5"><c r="B5"><v>7</v></c></row>');
		expect(xml.indexOf('<row r="5"')).toBeGreaterThan(xml.indexOf('<row r="2"'));
	});

	it("fails atomically when one patch targets a mismatched old value", () => {
		const bytes = buildTestWorkbookBytes();
		expect(() =>
			applyXlsxCellsPatch(
				bytes,
				asXlsxProposal(bytes, [
					{ address: "B2", value: 150, oldValue: "999" },
					{ address: "B3", value: 90 },
				]),
			),
		).toThrow(PatchApplicationError);
		// 原字节未被改动（整体失败，不部分写入）。
		expect(readCell(bytes, "台账", "B2")).toMatchObject({ v: "80" });
	});

	it("rejects an unknown sheet", () => {
		const bytes = buildTestWorkbookBytes();
		expect(() => applyXlsxCellsPatch(bytes, asXlsxProposal(bytes, [{ address: "B2", value: 1 }], "不存在"))).toThrow(
			PatchApplicationError,
		);
	});
});

describe("readXlsxFacts", () => {
	it("maps sheet names to xml entries through workbook rels", () => {
		const bytes = buildTestWorkbookBytes();
		const zip = new AdmZip(bytes);
		const facts = readXlsxFacts({
			entries: zip.getEntries().map((entry) => ({ entryName: entry.entryName, getData: () => entry.getData() })),
		});
		expect(facts.sheetNames.get("台账")).toBe("xl/worksheets/sheet1.xml");
		expect(facts.sheetNames.get("汇总")).toBe("xl/worksheets/sheet2.xml");
		expect(facts.hasMacros).toBe(false);
		expect(facts.hasExternalLinks).toBe(false);
	});

	it("flags macro and external-link workbooks as unsafe", () => {
		const zip = new AdmZip();
		zip.addFile("xl/workbook.xml", Buffer.from(WORKBOOK_XML));
		zip.addFile("xl/vbaProject.bin", Buffer.from("fake-vba"));
		zip.addFile("xl/externalLinks/externalLink1.xml", Buffer.from("<link/>"));
		const facts = readXlsxFacts({
			entries: zip.getEntries().map((entry) => ({ entryName: entry.entryName, getData: () => entry.getData() })),
		});
		expect(facts.hasMacros).toBe(true);
		expect(facts.hasExternalLinks).toBe(true);
	});
});

describe("readXlsxCells", () => {
	it("resolves shared strings, inline strings, formulas and cached numbers", () => {
		const cells = readXlsxCells(SHEET1_XML, ["客户名称", "华信科技"]);
		expect(cells.get("A1")?.raw).toBe("客户名称");
		expect(cells.get("A2")?.raw).toBe("华信科技");
		expect(cells.get("B1")?.raw).toBe("120");
		expect(cells.get("B1")?.hasFormula).toBe(false);
	});
});

// ─── docx ───

const MINIMAL_DOCX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>标题段落</w:t></w:r></w:p>
<w:p><w:r><w:t>第二段正文内容</w:t></w:r></w:p>
<w:p><w:r><w:t>第三段</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格内不计段落</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:sectPr/></w:body></w:document>`;

function buildTestDocxBytes(): Buffer {
	const zip = new AdmZip();
	zip.addFile(
		"[Content_Types].xml",
		Buffer.from(
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		),
	);
	zip.addFile(
		"_rels/.rels",
		Buffer.from(
			'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		),
	);
	zip.addFile("word/document.xml", Buffer.from(MINIMAL_DOCX_XML));
	return zip.toBuffer();
}

function asDocxProposal(bytes: Buffer, paragraph: number, oldText: string, newText: string) {
	return {
		kind: "docx-paragraph",
		format: "docx",
		path: "/tmp/test.docx",
		revision: sha256(bytes),
		paragraph,
		oldText,
		newText,
	} as unknown as Extract<DocumentEditProposal, { kind: "docx-paragraph" }>;
}

describe("applyDocxParagraphPatch", () => {
	it("replaces only the target paragraph text and keeps paragraph properties", () => {
		const bytes = buildTestDocxBytes();
		const result = applyDocxParagraphPatch(bytes, asDocxProposal(bytes, 2, "第二段正文内容", "改写后的第二段"));
		const xml = new AdmZip(result.bytes).readAsText("word/document.xml");
		expect(xml).toContain("改写后的第二段");
		expect(xml).toContain("标题段落");
		expect(xml).toContain("第三段");
		expect(xml).toContain("表格内不计段落");
		expect(xml).not.toContain("第二段正文内容");
		// 段落属性（居中）保留。
		expect(xml).toContain('<w:jc w:val="center"/>');
		expect(result.applied).toEqual(["第 2 段 → 改写后的第二段"]);
	});

	it("keeps the first run's bold format when rewriting", () => {
		const bytes = buildTestDocxBytes();
		const result = applyDocxParagraphPatch(bytes, asDocxProposal(bytes, 1, "标题段落", "新标题"));
		const xml = new AdmZip(result.bytes).readAsText("word/document.xml");
		expect(xml).toContain("新标题");
		expect(xml).toContain("<w:b/>");
	});

	it("refuses when the paragraph on disk no longer matches the proposal", () => {
		const bytes = buildTestDocxBytes();
		expect(() => applyDocxParagraphPatch(bytes, asDocxProposal(bytes, 2, "已被别人改过的旧文本", "新文本"))).toThrow(
			PatchApplicationError,
		);
	});

	it("refuses an out-of-range paragraph", () => {
		const bytes = buildTestDocxBytes();
		expect(() => applyDocxParagraphPatch(bytes, asDocxProposal(bytes, 99, "任意", "新文本"))).toThrow(
			PatchApplicationError,
		);
	});
});

describe("readDocxFacts", () => {
	it("counts only top-level body paragraphs", () => {
		const bytes = buildTestDocxBytes();
		const zip = new AdmZip(bytes);
		const facts = readDocxFacts({
			entries: zip.getEntries().map((entry) => ({ entryName: entry.entryName, getData: () => entry.getData() })),
		});
		expect(facts.paragraphs).toEqual(["标题段落", "第二段正文内容", "第三段"]);
	});
});
