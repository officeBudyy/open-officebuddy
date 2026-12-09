/**
 * CSV 读写与校验。用户看到的是表格，不是 JSON：第一行字段名，每行一条记录。
 * 纯函数部分不碰磁盘，便于覆盖引号 / 逗号 / 换行 / 中文等边界。
 */

import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { classifyFile, linkTablesForHtml } from "./file-types.js";

const BACKUP_DIR_NAME = ".back";
const MAX_BACKUPS_PER_CSV = 2;
let lastBackupStamp = 0;

function nextBackupStamp(): number {
	lastBackupStamp = Math.max(Date.now(), lastBackupStamp + 1);
	return lastBackupStamp;
}

async function backupDirectory(filePath: string): Promise<string> {
	const directory = dirname(filePath);
	const csvName = basename(filePath);
	const siblings = await readdir(directory);
	const htmlNames = siblings.filter((name) => classifyFile(name) === "html");
	const matching = htmlNames
		.map((name) => ({ name, base: basename(name, extname(name)) }))
		.filter(({ base }) => csvName.startsWith(`${base}-`))
		.sort((left, right) => right.base.length - left.base.length);
	if (matching[0]) return join(directory, matching[0].base, BACKUP_DIR_NAME);
	for (const name of htmlNames) {
		const htmlPath = join(directory, name);
		const html = await readFile(htmlPath, "utf8").catch(() => "");
		if (linkTablesForHtml(htmlPath, html, siblings).some((table) => table.name === csvName)) {
			return join(directory, basename(name, extname(name)), BACKUP_DIR_NAME);
		}
	}
	return join(directory, BACKUP_DIR_NAME);
}

function backupPath(filePath: string, directory: string, stamp = nextBackupStamp()): string {
	return join(directory, `${basename(filePath)}.${String(stamp).padStart(13, "0")}-${randomUUID()}.bak`);
}

async function pruneBackups(filePath: string, directory: string): Promise<void> {
	const entries = await readdir(directory);
	const prefix = `${basename(filePath)}.`;
	const backups = entries
		.filter((name) => name.startsWith(prefix) && /^\d{13}-[0-9a-f-]{36}\.bak$/.test(name.slice(prefix.length)))
		.sort()
		.reverse();
	await Promise.all(backups.slice(MAX_BACKUPS_PER_CSV).map((name) => unlink(join(directory, name))));
}

async function organizeBackups(filePath: string): Promise<string> {
	const directory = await backupDirectory(filePath);
	const legacyPath = `${filePath}.bak`;
	const legacyStat = await stat(legacyPath).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return null;
		throw error;
	});
	if (legacyStat?.isFile()) {
		await mkdir(directory, { recursive: true });
		await rename(legacyPath, backupPath(filePath, directory, Math.trunc(legacyStat.mtimeMs)));
	}
	const flatDirectory = join(dirname(filePath), BACKUP_DIR_NAME);
	if (flatDirectory !== directory) {
		const flatEntries = await readdir(flatDirectory).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [] as string[];
			throw error;
		});
		const prefix = `${basename(filePath)}.`;
		for (const name of flatEntries) {
			if (!name.startsWith(prefix) || !/^\d{13}-[0-9a-f-]{36}\.bak$/.test(name.slice(prefix.length))) continue;
			await mkdir(directory, { recursive: true });
			await rename(join(flatDirectory, name), join(directory, name));
		}
		await rmdir(flatDirectory).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") throw error;
		});
	}
	if (await stat(directory).catch(() => null)) await pruneBackups(filePath, directory);
	return directory;
}

/** 将旧版本留在 CSV 旁边的 .bak 归入隐藏目录；浏览资料目录时调用。 */
export async function migrateLegacyCsvBackups(directory: string): Promise<void> {
	const names = await readdir(directory);
	const csvNames = new Set<string>();
	for (const name of names) if (/\.csv\.bak$/i.test(name)) csvNames.add(name.slice(0, -4));
	const flatDirectory = join(directory, BACKUP_DIR_NAME);
	const flatNames = await readdir(flatDirectory).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [] as string[];
		throw error;
	});
	for (const name of flatNames) {
		const match = /^(.*\.csv)\.\d{13}-[0-9a-f-]{36}\.bak$/i.exec(name);
		if (match) csvNames.add(match[1]);
	}
	for (const name of csvNames) await organizeBackups(join(directory, name));
}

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
 * 原子写入：先写同目录临时文件再 rename，写前在 .back 中保留最近两版。
 * 带 BOM，中文用 Excel 直接打开不乱码。
 */
export async function writeCsvFile(filePath: string, headers: string[], rows: string[][]): Promise<number> {
	const errors = validateCsv(headers, rows);
	if (errors.length > 0) throw new Error(errors.join("；"));
	const content = `\uFEFF${serializeCsv(headers, rows)}`;
	const tempPath = joinTemp(filePath);
	try {
		const original = await stat(filePath).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return null;
			throw error;
		});
		if (original) {
			const directory = await organizeBackups(filePath);
			await mkdir(directory, { recursive: true });
			await copyFile(filePath, backupPath(filePath, directory));
			await pruneBackups(filePath, directory);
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
