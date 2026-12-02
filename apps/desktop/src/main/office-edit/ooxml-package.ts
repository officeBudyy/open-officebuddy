import AdmZip from "adm-zip";

/**
 * 在 OOXML 包里只替换目标单元格 / 目标段落的 XML 片段，其余条目按原字节回写。
 *
 * 为什么不用 SheetJS 读写整本工作簿：它的社区版会丢图表、条件格式与部分样式，
 * 与「格式零损失」这条硬要求冲突。这里只动 `xl/worksheets/sheetN.xml`（或
 * `word/document.xml`）里被点名的节点，其它 zip 条目原样搬运。
 */

export interface ZipEntryLike {
	readonly entryName: string;
	getData(): Buffer;
}

export interface OoxmlPackage {
	readonly entries: readonly ZipEntryLike[];
}

export function readPackage(bytes: Buffer): OoxmlPackage {
	const zip = new AdmZip(bytes);
	return {
		entries: zip.getEntries().map((entry) => ({
			entryName: entry.entryName,
			getData: () => (entry.isDirectory ? Buffer.alloc(0) : entry.getData()),
		})),
	};
}

/** 按原条目顺序回写；被改写的条目用覆盖表里的新字节。 */
export function writePackage(pkg: OoxmlPackage, replacements: ReadonlyMap<string, Buffer>): Buffer {
	const zip = new AdmZip();
	for (const entry of pkg.entries) {
		const next = replacements.get(entry.entryName);
		zip.addFile(entry.entryName, next ?? entry.getData());
	}
	return zip.toBuffer();
}

export function findEntry(pkg: OoxmlPackage, name: string): ZipEntryLike | undefined {
	return pkg.entries.find((entry) => entry.entryName === name);
}

export function listEntryNames(pkg: OoxmlPackage): string[] {
	return pkg.entries.map((entry) => entry.entryName);
}

/** 把 XML 里的实体还原成纯文本，用于比对「文件里是不是这句话」。 */
export function decodeXmlText(xml: string): string {
	return xml
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
		.replace(/&#x([0-9a-fA-F]+);/g, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
		.replace(/&amp;/g, "&");
}

export function encodeXmlText(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** 列号（1 基）→ 字母：3 → "C"。 */
export function columnLetter(column: number): string {
	let remaining = column;
	let letters = "";
	while (remaining > 0) {
		const modulo = (remaining - 1) % 26;
		letters = String.fromCharCode(65 + modulo) + letters;
		remaining = Math.floor((remaining - 1) / 26);
	}
	return letters;
}