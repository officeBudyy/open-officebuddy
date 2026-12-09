/**
 * 来源定位统一展示。
 *
 * raw 文件与 wiki 页分别解析路径；按扩展名说明定位粒度，无法给出页码/单元格时
 * 明确标注「文件级引用」，绝不把 wiki 行号伪装成 PDF 页码。
 */
export type SourceKind = "raw" | "wiki";

export interface SourceReferenceInput {
	sourcePath: string;
	sourceKind?: SourceKind;
	wikiPath?: string;
	sourceLocator?: string;
	headingPath?: string;
}

export interface SourceReference {
	/** 用于打开文件的路径与根目录类型。 */
	path: string;
	kind: SourceKind;
	/** 面向用户的定位说明。 */
	locator: string;
	/** 定位粒度；none 表示只能引用整个文件。 */
	granularity: "line" | "page" | "paragraph" | "cell" | "file";
}

function extensionOf(path: string): string {
	const name = path.split(/[\\/]/).pop() ?? path;
	const dot = name.lastIndexOf(".");
	return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function describeSourceReference(input: SourceReferenceInput): SourceReference {
	const kind = input.sourceKind ?? "raw";
	const path = input.sourcePath;
	const ext = extensionOf(path);
	const heading = input.headingPath ? ` · ${input.headingPath}` : "";
	if (kind === "wiki" || ext === "md" || ext === "markdown" || ext === "txt") {
		return {
			path,
			kind,
			locator: `${input.sourceLocator ?? (input.wikiPath ? `wiki:${input.wikiPath}` : "未标注行号")}${heading}`,
			granularity: input.sourceLocator ? "line" : "file",
		};
	}
	if (ext === "pdf") {
		// wiki 抽取只保留行号，不能当作 PDF 页码；只有 locator 明确写 p. 时才算页码。
		const page = input.sourceLocator?.match(/(?:^|[,\s])p(?:age)?\.?\s*(\d+)/i)?.[1];
		return {
			path,
			kind,
			locator: page ? `第 ${page} 页${heading}` : `文件级引用（未记录页码）${heading}`,
			granularity: page ? "page" : "file",
		};
	}
	if (ext === "docx" || ext === "doc") {
		return {
			path,
			kind,
			locator: input.headingPath ? `标题路径 ${input.headingPath}` : "文件级引用（未记录段落序号）",
			granularity: input.headingPath ? "paragraph" : "file",
		};
	}
	if (ext === "xlsx" || ext === "xls" || ext === "csv") {
		const cell = input.sourceLocator?.match(/([A-Z]+\d+(?::[A-Z]+\d+)?)/)?.[1];
		return {
			path,
			kind,
			locator: cell ? `单元格 ${cell}` : "文件级引用（未记录工作表/单元格范围）",
			granularity: cell ? "cell" : "file",
		};
	}
	return {
		path,
		kind,
		locator: `${input.sourceLocator ?? "文件级引用"}${heading}`,
		granularity: "file",
	};
}
