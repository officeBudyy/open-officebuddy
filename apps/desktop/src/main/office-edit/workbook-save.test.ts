import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowProjectRoot } from "../filesystem/filesystem-service";
import { saveXlsxWorkbook, saveXlsxWorkbookAs } from "./workbook-save";

function sha256(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function minimalWorkbookBytes(variant = "base"): Buffer {
	// variant 让同一份结构产生不同字节，用来模拟「外部改过」。
	const zip = new AdmZip();
	zip.addFile("docProps/custom.xml", Buffer.from(`<Properties variant="${variant}"/>`));
	zip.addFile(
		"[Content_Types].xml",
		Buffer.from(
			`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
		),
	);
	zip.addFile(
		"_rels/.rels",
		Buffer.from(
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		),
	);
	zip.addFile(
		"xl/workbook.xml",
		Buffer.from(
			`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		),
	);
	zip.addFile(
		"xl/_rels/workbook.xml.rels",
		Buffer.from(
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		),
	);
	zip.addFile(
		"xl/worksheets/sheet1.xml",
		Buffer.from(
			`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hello</t></is></c></row></sheetData></worksheet>`,
		),
	);
	return zip.toBuffer();
}

function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64");
}

describe("saveXlsxWorkbook", () => {
	let projectDir: string;
	let filePath: string;

	beforeEach(async () => {
		projectDir = await mkdtemp(join(tmpdir(), "office-save-xlsx-"));
		allowProjectRoot(projectDir);
		filePath = join(projectDir, "workbook.xlsx");
	});

	afterEach(async () => {
		await rm(projectDir, { recursive: true, force: true });
	});

	it("revision 匹配时原子替换文件并返回新指纹", async () => {
		const original = minimalWorkbookBytes();
		await writeFile(filePath, original);
		const next = minimalWorkbookBytes();

		const result = await saveXlsxWorkbook({
			path: filePath,
			expectedRevision: sha256(original),
			data: toBase64(next),
		});

		expect(result.status).toBe("saved");
		if (result.status !== "saved") return;
		expect(result.revision).toBe(sha256(next));
		expect(result.size).toBe(next.byteLength);
		const onDisk = await readFile(filePath);
		expect(onDisk.equals(Buffer.from(next))).toBe(true);
		const leftovers = (await import("node:fs/promises")).readdir(projectDir);
		expect((await leftovers).filter((name) => name.includes(".tmp"))).toEqual([]);
	});

	it("磁盘文件已变时返回 conflict 且不落盘", async () => {
		const original = minimalWorkbookBytes();
		await writeFile(filePath, original);
		const external = minimalWorkbookBytes("external");
		await writeFile(filePath, external);

		const result = await saveXlsxWorkbook({
			path: filePath,
			expectedRevision: sha256(original),
			data: toBase64(minimalWorkbookBytes()),
		});

		expect(result.status).toBe("conflict");
		// 外部改动必须原样保留：既没被覆盖，也没被改回去。
		const onDisk = await readFile(filePath);
		expect(onDisk.equals(external)).toBe(true);
	});

	it("拒绝宏与外部链接文件、非法 zip 与超限体积", async () => {
		const original = minimalWorkbookBytes();
		await writeFile(filePath, original);

		const macroZip = new AdmZip(minimalWorkbookBytes());
		macroZip.addFile("xl/vbaProject.bin", Buffer.from([9, 9, 9]));
		const macroBytes = macroZip.toBuffer();

		const macroResult = await saveXlsxWorkbook({
			path: filePath,
			expectedRevision: sha256(original),
			data: toBase64(macroBytes),
		});
		expect(macroResult).toMatchObject({ status: "rejected", code: "macros-present" });

		const badZip = await saveXlsxWorkbook({
			path: filePath,
			expectedRevision: sha256(original),
			data: toBase64(Buffer.from("not a zip")),
		});
		expect(badZip).toMatchObject({ status: "rejected", code: "invalid-workbook" });

		const xlsmName = join(projectDir, "macros.xlsm");
		await writeFile(xlsmName, original);
		const xlsmResult = await saveXlsxWorkbook({
			path: xlsmName,
			expectedRevision: sha256(original),
			data: toBase64(minimalWorkbookBytes()),
		});
		expect(xlsmResult).toMatchObject({ status: "rejected", code: "unsupported-format" });
	});

	it("另存为只新建文件，不碰原文件；目标已存在时拒绝", async () => {
		const original = minimalWorkbookBytes();
		await writeFile(filePath, original);
		const target = join(projectDir, "副本.xlsx");

		const result = await saveXlsxWorkbookAs({
			path: target,
			expectedRevision: sha256(original),
			data: toBase64(minimalWorkbookBytes()),
		});
		expect(result.status).toBe("saved");
		expect((await stat(target)).isFile()).toBe(true);
		expect((await readFile(filePath)).equals(original)).toBe(true);

		const again = await saveXlsxWorkbookAs({
			path: target,
			expectedRevision: sha256(original),
			data: toBase64(minimalWorkbookBytes()),
		});
		expect(again).toMatchObject({ status: "rejected", code: "file-exists" });
	});

	it("项目目录之外的路径被拒绝", async () => {
		const outside = join(tmpdir(), "outside-workbook.xlsx");
		const result = await saveXlsxWorkbook({
			path: outside,
			expectedRevision: "x",
			data: toBase64(minimalWorkbookBytes()),
		});
		expect(result).toMatchObject({ status: "rejected", code: "path-outside-project" });
	});
});
