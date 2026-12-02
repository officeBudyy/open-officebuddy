import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowProjectRoot } from "../filesystem/filesystem-service";
import { applyXlsxCellEdits, readOfficeSelectionFacts } from "./office-edit-service";

const SHEET_XML = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>old</t></is></c></row></sheetData></worksheet>`;

function createWorkbook(options: { macro?: boolean; external?: boolean; protectedSheet?: boolean } = {}): Buffer {
	const zip = new AdmZip();
	zip.addFile(
		"xl/workbook.xml",
		Buffer.from(
			`<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		),
	);
	zip.addFile(
		"xl/_rels/workbook.xml.rels",
		Buffer.from(
			`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>`,
		),
	);
	const sheetXml = options.protectedSheet
		? SHEET_XML.replace("<sheetData>", '<sheetProtection sheet="1"/><sheetData>')
		: SHEET_XML;
	zip.addFile("xl/worksheets/sheet1.xml", Buffer.from(sheetXml));
	zip.addFile("custom/preserved.xml", Buffer.from("keep-me"));
	if (options.macro) zip.addFile("xl/vbaProject.bin", Buffer.from([1, 2, 3]));
	if (options.external) zip.addFile("xl/externalLinks/externalLink1.xml", Buffer.from("<externalLink/>"));
	return zip.toBuffer();
}

describe("applyXlsxCellEdits", () => {
	let projectDir: string;
	let filePath: string;

	beforeEach(async () => {
		projectDir = await mkdtemp(join(tmpdir(), "office-edit-xlsx-"));
		allowProjectRoot(projectDir);
		filePath = join(projectDir, "workbook.xlsx");
	});

	afterEach(async () => {
		await rm(projectDir, { recursive: true, force: true });
	});

	it("saves cell edits while preserving unrelated OOXML entries", async () => {
		await writeFile(filePath, createWorkbook());
		const info = await readOfficeSelectionFacts(filePath, "xlsx");
		const result = await applyXlsxCellEdits({
			path: filePath,
			expectedRevision: info.revision,
			sheets: [{ sheet: "Sheet1", patch: [{ address: "A1", value: "new", oldValue: null }] }],
		});

		expect(result.status).toBe("saved");
		const saved = new AdmZip(await readFile(filePath));
		expect(saved.getEntry("xl/worksheets/sheet1.xml")?.getData().toString()).toContain("new");
		expect(saved.getEntry("custom/preserved.xml")?.getData().toString()).toBe("keep-me");
	});

	it("rejects stale revisions without overwriting the externally modified file", async () => {
		const original = createWorkbook();
		await writeFile(filePath, original);
		const info = await readOfficeSelectionFacts(filePath, "xlsx");
		const external = createWorkbook().toString("base64");
		const externalZip = new AdmZip(Buffer.from(external, "base64"));
		externalZip.updateFile(
			"xl/worksheets/sheet1.xml",
			Buffer.from(SHEET_XML.replace("<t>old</t>", "<t>external</t>")),
		);
		await writeFile(filePath, externalZip.toBuffer());
		const current = await readFile(filePath);
		const result = await applyXlsxCellEdits({
			path: filePath,
			expectedRevision: info.revision,
			sheets: [{ sheet: "Sheet1", patch: [{ address: "A1", value: "new" }] }],
		});

		expect(result.status).toBe("conflict");
		expect(
			createHash("sha256")
				.update(await readFile(filePath))
				.digest("hex"),
		).toBe(createHash("sha256").update(current).digest("hex"));
	});

	it.each([
		[{ macro: true }, "macro-workbook"],
		[{ external: true }, "external-links"],
		[{ protectedSheet: true }, "protected-structure"],
	] as const)("refuses unsafe workbook facts %#", async (options, expectedCode) => {
		await writeFile(filePath, createWorkbook(options));
		const info = await readOfficeSelectionFacts(filePath, "xlsx");
		const result = await applyXlsxCellEdits({
			path: filePath,
			expectedRevision: info.revision,
			sheets: [{ sheet: "Sheet1", patch: [{ address: "A1", value: "new" }] }],
		});

		expect(result).toMatchObject({ status: "rejected", code: expectedCode });
	});
});
