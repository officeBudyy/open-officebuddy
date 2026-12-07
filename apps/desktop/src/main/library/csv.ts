/**
 * CSV 读写与校验。用户看到的是表格，不是 JSON：第一行字段名，每行一条记录。
 * 纯函数部分不碰磁盘，便于覆盖引号 / 逗号 / 换行 / 中文等边界。
 */

import { randomUUID } from "node:crypto";
import { copyFile, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";

export interface CsvDocument {
	headers: string[];
	rows: string[][];
}

/** 解析 CSV 文本为原始行（含表头）。支持引号包裹、转义引号、逗号、CRLF 与字段内换行。 */
export function parseCsvRows(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	const source = text.startsWith("\uFEFF") ? text.slice(1) : text;

	for (let i = 0; i < source.length; i += 1) {
		const ch = source[i];
		if (quoted) {
			if (ch === '"') {
				if (source[i + 1] === '"') {
					field += '"';
					i += 1;
				} else {
					quoted = false;
				}
			} else {
				field += ch;
			}
			continue;
		}
		if (ch === '"' && field.length === 0) {
			quoted = true;
		} else if (ch === ",") {
			row.push(field);
			field = "";
		} else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && source[i + 1] === "\n") i += 1;
			row.push(field);
			rows.push(row);
			row = [];
			field = "";
		} else {
			field += ch;
		}
	}
	if (field.length > 0 || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return rows;
}

/** 把行按表头宽度补齐 / 截断，避免编辑器里出现对不齐的表格。 */
export function normalizeCsvRows(headers: readonly string[], rows: readonly string[][]): string[][] {
	const width = headers.length;
	return rows.map((entry) => {
		const next = entry.slice(0, width);
		while (next.length < width) next.push("");
		return next;
	});
}

export function parseCsvDocument(text: string): CsvDocument {
	const rows = parseCsvRows(text);
	const headers = (rows.shift() ?? []).map((value) => value.trim());
	return { headers, rows: normalizeCsvRows(headers, rows) };
}

/** 字段含分隔符 / 引号 / 换行或两端空白时必须加引号。 */
function quoteField(value: string): string {
	return /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replaceAll('"', '""')}"` : value;
}

export function serializeCsv(headers: readonly string[], rows: readonly string[][]): string {
	const lines = [headers, ...normalizeCsvRows(headers, rows)].map((line) => line.map(quoteField).join(","));
	return `${lines.join("\r\n")}\r\n`;
}

/** 返回人可读的错误；空数组表示可以写入。 */
export function validateCsv(headers: readonly string[], rows: readonly string[][]): string[] {
	const errors: string[] = [];
	if (headers.length === 0) errors.push("缺少字段名行");
	if (headers.some((header) => header.trim().length === 0)) errors.push("存在空字段名");
	const seen = new Set<string>();
	for (const header of headers) {
		const key = header.trim().toLowerCase();
		if (seen.has(key)) errors.push(`字段名重复：${header}`);
		seen.add(key);
	}
	if (rows.some((row) => row.length > headers.length)) errors.push("存在超出字段数的行");
	return errors;
}

export async function readCsvFile(filePath: string): Promise<CsvDocument & { mtimeMs: number }> {
	const [text, fileStat] = await Promise.all([readFile(filePath, "utf8"), stat(filePath)]);
	return { ...parseCsvDocument(text), mtimeMs: fileStat.mtimeMs };
}

/**
 * 原子写入：先写同目录临时文件再 rename，写前保留最近一次 .bak。
 * 带 BOM，中文用 Excel 直接打开不乱码。
 */
export async function writeCsvFile(filePath: string, headers: string[], rows: string[][]): Promise<number> {
	const errors = validateCsv(headers, rows);
	if (errors.length > 0) throw new Error(errors.join("；"));
	const content = `\uFEFF${serializeCsv(headers, rows)}`;
	const tempPath = joinTemp(filePath);
	try {
		try {
			await stat(filePath);
			await copyFile(filePath, `${filePath}.bak`);
		} catch {
			// 新文件没有备份。
		}
		await writeFile(tempPath, content, "utf8");
		try {
			await rename(tempPath, filePath);
		} catch {
			// Windows 上目标被占用时 rename 偶发失败，退化成覆盖写。
			await unlink(filePath).catch(() => undefined);
			await rename(tempPath, filePath);
		}
	} finally {
		await unlink(tempPath).catch(() => undefined);
	}
	return (await stat(filePath)).mtimeMs;
}

function joinTemp(filePath: string): string {
	return `${dirname(filePath)}/.${basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
}
