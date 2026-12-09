/** 纯文件类型与工作台关联规则；不依赖 electron，便于单测。 */

import { basename, extname } from "node:path";
import type { LibraryFileKind, LibraryTableDto } from "../../shared/library-ipc.js";

/** 扫描时跳过的目录：不是用户的「资料」，进树只会制造噪音。 */
export const IGNORED_DIR_NAMES = new Set([
	".git",
	".hg",
	".svn",
	"node_modules",
	"dist",
	"build",
	".cache",
	".idea",
	".vscode",
	".officebuddy",
	".back",
	"__pycache__",
	".venv",
	"venv",
]);

export function isVisibleLibraryFile(name: string): boolean {
	return !name.startsWith(".") && !/\.csv\.bak$/i.test(name);
}

export function isLibraryBackupPath(path: string): boolean {
	return /(?:^|[\\/])\.back(?:[\\/]|$)/i.test(path) || /\.csv\.bak$/i.test(path);
}

export function isBackupOnlyWorkbenchDirectory(
	name: string,
	children: readonly string[],
	htmlBases: ReadonlySet<string>,
): boolean {
	return htmlBases.has(name) && children.includes(".back") && children.every((child) => child.startsWith("."));
}

const KIND_BY_EXT: Record<string, LibraryFileKind> = {
	html: "html",
	htm: "html",
	csv: "csv",
	md: "md",
	markdown: "md",
	txt: "txt",
	log: "txt",
	pdf: "pdf",
	doc: "word",
	docx: "word",
	xls: "excel",
	xlsx: "excel",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	svg: "image",
	mp3: "media",
	wav: "media",
	mp4: "media",
	mov: "media",
};

export function classifyFile(name: string): LibraryFileKind {
	const ext = extname(name).slice(1).toLowerCase();
	return KIND_BY_EXT[ext] ?? "other";
}

export function isTextLike(kind: LibraryFileKind): boolean {
	return kind === "html" || kind === "csv" || kind === "md" || kind === "txt";
}

/** HTML 内部可选绑定声明，隐藏在注释中，不要求用户配置 JSON。 */
const BINDING_RE = /<!--\s*officebuddy[-:]workbench\s+tables\s*=\s*"([^"]+)"\s*-->/i;

/** 从 HTML 文本里读取显式绑定的 CSV 文件名列表；没有声明时返回空数组。 */
export function parseWorkbenchBinding(htmlText: string): string[] {
	const match = BINDING_RE.exec(htmlText);
	if (!match) return [];
	return match[1]
		.split(",")
		.map((name) => name.trim())
		.filter(Boolean);
}

/**
 * 工作台关联规则：优先用 HTML 内部声明；否则同目录下
 * `<工作台名>-<数据表名>.csv` 都视为该工作台的数据表。
 */
export function linkTablesForHtml(
	htmlPath: string,
	htmlText: string | undefined,
	siblingFiles: readonly string[],
): LibraryTableDto[] {
	const dir = htmlPath.slice(0, htmlPath.length - basename(htmlPath).length);
	const htmlBase = basename(htmlPath, extname(htmlPath));
	const bound = parseWorkbenchBinding(htmlText ?? "");
	const csvNames = siblingFiles.filter((name) => classifyFile(name) === "csv");
	const chosen = bound.length > 0 ? bound : csvNames.filter((name) => name.startsWith(`${htmlBase}-`));
	return chosen.map((name) => ({
		name,
		path: `${dir}${name}`,
		...(csvNames.includes(name) ? {} : { missing: true }),
	}));
}

/** 表格显示名：去掉 `<工作台名>-` 前缀与 `.csv` 后缀。 */
export function tableDisplayName(tableName: string, htmlBase: string): string {
	const withoutExt = tableName.replace(/\.csv$/i, "");
	return withoutExt.startsWith(`${htmlBase}-`) ? withoutExt.slice(htmlBase.length + 1) : withoutExt;
}
