import type { ChatConversationItem } from "@shared/store/chat-atoms";
import type { ToolCallBlock } from "@shared/conversation";
import { pathBasename } from "@shared/lib/utils";
import type { ResultFile, ResultFileChange, ResultFileKind, ResultFileStatus } from "./types";

/**
 * 从会话消息流推导「本任务产物」。
 *
 * 只依据会话里真实发生过的写文件类工具调用，绝不把工作区原有文件算进来；
 * 产物状态直接映射工具调用状态（pending → running、success → done、error/cancelled → failed）。
 */

/** 直接改写目标文件的工具：write 产生新文件，edit 修改既有文件。 */
const WRITE_TOOL_CHANGE: Record<string, ResultFileChange> = {
	write: "added",
	edit: "modified",
};

/** 产出新文件（路径在参数里）的导出类工具。 */
const OUTPUT_TOOL_NAMES = new Set(["html_to_pdf", "doc_to_pdf"]);

const KIND_BY_EXTENSION: Record<string, ResultFileKind> = {
	doc: "document",
	docx: "document",
	odt: "document",
	rtf: "document",
	md: "document",
	txt: "text",
	csv: "text",
	json: "text",
	xls: "spreadsheet",
	xlsx: "spreadsheet",
	xlsm: "spreadsheet",
	csvx: "spreadsheet",
	ppt: "presentation",
	pptx: "presentation",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	svg: "image",
};

/** PDF 单列：既不是 Word 的 document 也不是表格，归为 other 让图标与筛选自洽。 */
KIND_BY_EXTENSION.pdf = "other";

export function classifyFileKind(extension: string): ResultFileKind {
	return KIND_BY_EXTENSION[extension] ?? "other";
}

export function isAbsolutePath(path: string): boolean {
	return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

export function resolveProjectionPath(rawPath: string, cwd: string | null): string {
	if (isAbsolutePath(rawPath) || cwd === null) return rawPath;
	const separator = cwd.endsWith("/") ? "" : "/";
	return `${cwd}${separator}${rawPath}`;
}

function toolCallPath(block: ToolCallBlock): { path: string; change: ResultFileChange } | null {
	const change = WRITE_TOOL_CHANGE[block.toolName];
	if (change !== undefined) {
		const raw = block.args["path"];
		if (typeof raw === "string" && raw.length > 0) return { path: raw, change };
		return null;
	}
	if (OUTPUT_TOOL_NAMES.has(block.toolName)) {
		const raw = block.args["output"];
		if (typeof raw === "string" && raw.length > 0) return { path: raw, change: "added" };
		return null;
	}
	return null;
}

function statusFor(block: ToolCallBlock): ResultFileStatus {
	switch (block.status) {
		case "pending":
			return "running";
		case "success":
			return "done";
		default:
			// error 与 cancelled 都视为失败：产物没有落成可用结果。
			return "failed";
	}
}

/**
 * 把会话消息流折叠成产物列表：
 * - 同一路径的多次调用折叠为一行；首见调用决定 added/modified，末次调用决定状态与时间；
 * - 后到的 added 会把先前的 modified 升级回 added（先改后整份重写 = 本次新增）；
 * - 按 updatedAt 倒序，最近写出的文件排最前。
 */
export function deriveSessionArtifacts(
	items: readonly ChatConversationItem[],
	cwd: string | null,
): ResultFile[] {
	// 可变行：折叠同路径多次调用时原地更新，最后再冻结为 ResultFile。
	interface Mutable {
		path: string;
		name: string;
		extension: string;
		kind: ResultFileKind;
		change: ResultFileChange;
		status: ResultFileStatus;
		updatedAt: number;
		toolCallId: string;
		toolName: string;
	}

	const byPath = new Map<string, Mutable>();
	let sequence = 0;

	for (const item of items) {
		if (item.kind !== "agent") continue;
		for (const block of item.blocks) {
			if (block.type !== "tool_call") continue;
			const located = toolCallPath(block);
			if (located === null) continue;
			const path = resolveProjectionPath(located.path, cwd);
			sequence += 1;
			const updatedAt = (block.startedAt ?? item.timestamp ?? 0) + (block.durationMs ?? 0) || sequence;
			const status = statusFor(block);
			const existing = byPath.get(path);
			if (existing === undefined) {
				const name = pathBasename(path);
				const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
				byPath.set(path, {
					path,
					name,
					extension,
					kind: classifyFileKind(extension),
					change: located.change,
					status,
					updatedAt,
					toolCallId: block.toolCallId,
					toolName: block.toolName,
				});
				continue;
			}
			existing.status = status;
			existing.updatedAt = updatedAt;
			existing.toolCallId = block.toolCallId;
			existing.toolName = block.toolName;
			if (located.change === "added") existing.change = "added";
		}
	}

	return [...byPath.values()]
		.map((entry) => entry as ResultFile)
		.sort((left, right) => right.updatedAt - left.updatedAt);
}
