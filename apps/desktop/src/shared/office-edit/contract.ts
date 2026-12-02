/**
 * 文档编辑的共享合同（阶段二 M2）。
 *
 * 这里是**纯逻辑**，不碰 Electron、不碰 DOM、不碰文件系统：桌面渲染层、主进程和测试
 * 共用同一份校验规则，避免三处各写一遍判断而后互不一致。
 *
 * 三条硬约束来自开发计划：
 * 1. 选区上下文只描述「用户此刻在某个已打开文件里选中了什么」，不包含任意读写能力；
 * 2. 补丁必须是结构化数据，落盘由宿主执行并通过 Schema、目标、原值、版本指纹校验；
 * 3. 宏、外部链接这类无法保证保真的工作簿一律拒绝写入并说明原因。
 */

export type OfficeEditFormat = "xlsx" | "docx";

/** 选区上下文：文件身份 + 版本指纹 + 定位 + 所选内容。 */
export interface SelectionContext {
	/** 当前打开文件的绝对路径。只在当前会话内有效，不交给模型当通用句柄。 */
	readonly path: string;
	readonly format: OfficeEditFormat;
	/** 打开文件时算出的内容指纹；保存前必须复核，变了就是外部修改。 */
	readonly revision: string;
	/** xlsx：工作表名；docx：undefined。 */
	readonly sheet?: string;
	/** xlsx：A1 记法的矩形区域（如 "B2:D5"）；docx：undefined。 */
	readonly range?: string;
	/** docx 选区：正文段落序号（从 1 开始），首版只支持整段替换。 */
	readonly paragraph?: number;
	/** 用户看到的所选内容快照，供指令面板回显与模型理解。 */
	readonly selectedText: string;
}

/** xlsx 单元格补丁：只允许写值或公式，不允许改样式/结构。 */
export interface CellPatch {
	/** A1 记法的单个地址，如 "C3"。 */
	readonly address: string;
	/** 新值（字符串或数字）。与 formula 二选一。 */
	readonly value?: string | number | boolean | null;
	/** 新公式（不含等号），如 "SUM(B2:B9)"。与 value 二选一。 */
	readonly formula?: string;
	/** 契约校验时读到的旧值，用于「用户确认后文件没被改过」的二次核对。 */
	readonly oldValue?: string | null;
	/** 给用户看的修改理由。 */
	readonly reason?: string;
}

declare const documentPatchBrand: unique symbol;

/**
 * 文档编辑提案。`kind` 决定载荷形状；这是唯一被允许穿过「草案 → 审阅 → 落盘」的数据结构。
 *
 * 用 `brand` 字段让类型系统能区分「刚解析出来的任意对象」和「已通过校验的提案」：
 * 写入端口只接受后者，编译器会拦住误传。
 */
export type DocumentEditProposal =
	| {
			readonly kind: "xlsx-cells";
			readonly format: "xlsx";
			readonly path: string;
			readonly revision: string;
			readonly sheet: string;
			readonly patch: readonly CellPatch[];
			readonly [documentPatchBrand]: true;
	  }
	| {
			readonly kind: "docx-paragraph";
			readonly format: "docx";
			readonly path: string;
			readonly revision: string;
			readonly paragraph: number;
			readonly oldText: string;
			readonly newText: string;
			readonly [documentPatchBrand]: true;
	  };

export type ProposalRejectionCode =
	| "bad-shape"
	| "unsupported-format"
	| "path-mismatch"
	| "revision-mismatch"
	| "sheet-mismatch"
	| "range-outside-selection"
	| "empty-patch"
	| "conflicting-payload"
	| "invalid-address"
	| "invalid-formula"
	| "macro-workbook"
	| "external-links"
	| "protected-structure"
	| "paragraph-mismatch"
	| "noop";

export interface ProposalRejection {
	readonly ok: false;
	readonly code: ProposalRejectionCode;
	/** 面向用户的说明：必须说清「为什么不行」以及「该怎么办」。 */
	readonly message: string;
}

export interface ProposalAccepted<T> {
	readonly ok: true;
	readonly proposal: T;
}

export type ProposalValidationResult<T> = ProposalAccepted<T> | ProposalRejection;

const CELL_ADDRESS = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/;
const A1_RANGE = /^([A-Z]{1,3}[1-9][0-9]{0,6})(?::([A-Z]{1,3}[1-9][0-9]{0,6}))?$/;
/** 只允许单条公式，禁止跨表引用（含引号的 'Sheet'!A1 与 3D 引用）和外部工作簿引用。 */
const EXTERNAL_REFERENCE = /\[[^\]]+\]|'[^']+'!/;
const FORMULA_MAX_LENGTH = 8192;

function reject(code: ProposalRejectionCode, message: string): ProposalRejection {
	return { ok: false, code, message };
}

/** "C3" → { row: 3, column: 3 }（1 基，与 Excel 一致）。 */
export function parseCellAddress(address: string): { row: number; column: number } | null {
	if (!CELL_ADDRESS.test(address)) return null;
	const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(address);
	if (!match) return null;
	let column = 0;
	for (const character of match[1]) column = column * 26 + (character.charCodeAt(0) - 64);
	const row = Number(match[2]);
	if (row > 1_048_576 || column > 16_384) return null;
	return { row, column };
}

/** 解析 A1 区域（单格或矩形）。返回闭区间行列范围，非法返回 null。 */
export function parseRange(range: string): {
	startRow: number;
	endRow: number;
	startColumn: number;
	endColumn: number;
} | null {
	const match = A1_RANGE.exec(range.trim().toUpperCase());
	if (!match) return null;
	const start = parseCellAddress(match[1]);
	const end = parseCellAddress(match[2] ?? match[1]);
	if (!start || !end) return null;
	return {
		startRow: Math.min(start.row, end.row),
		endRow: Math.max(start.row, end.row),
		startColumn: Math.min(start.column, end.column),
		endColumn: Math.max(start.column, end.column),
	};
}

export interface WorkbookSafetyFacts {
	/** 工作簿含 VBA 宏。 */
	readonly hasMacros: boolean;
	/** 工作簿含外部链接或外部引用。 */
	readonly hasExternalLinks: boolean;
	/** 目标工作表被保护或为共享工作簿。 */
	readonly sheetProtected?: boolean;
}

/**
 * 无法保证保真的工作簿直接拒绝写入。理由必须给到用户可执行的程度：
 * 说清楚「这一步为什么危险」比「不支持」有用得多。
 */
export function checkWorkbookSafeToWrite(facts: WorkbookSafetyFacts): ProposalRejection | null {
	if (facts.hasMacros) {
		return reject(
			"macro-workbook",
			"这个工作簿含 VBA 宏。OfficeBuddy 目前只改单元格的值和公式，重写文件会丢失或破坏宏工程，因此不写入。请用 Excel/WPS 打开后手工修改，或另存一份不含宏的副本再编辑。",
		);
	}
	if (facts.hasExternalLinks) {
		return reject(
			"external-links",
			"这个工作簿含外部链接。重写时无法保证链接关系与缓存值一致，写入可能导致数据源失效。请先在 Excel/WPS 中断开外部链接另存，或改用手工编辑。",
		);
	}
	if (facts.sheetProtected) {
		return reject(
			"protected-structure",
			"目标工作表受保护，写入会被 Excel 视为篡改保护状态。请先在 Excel/WPS 中取消工作表保护再试。",
		);
	}
	return null;
}
/** 提案里禁止 payload 同时出现 value 与 formula —— 前者是常量，后者是计算式，语义冲突。 */
function validateCellPatch(
	patch: CellPatch,
	index: number,
	range: NonNullable<ReturnType<typeof parseRange>>,
): ProposalRejection | null {
	// 模型可能给出小写地址（c3）；统一升为大写再校验，不因此判非法。
	if (typeof patch.address !== "string")
		return reject("invalid-address", `第 ${index + 1} 条补丁没有合法的单元格地址。`);
	const address = parseCellAddress(patch.address.trim().toUpperCase());
	if (!address) {
		return reject(
			"invalid-address",
			`第 ${index + 1} 条补丁的地址 "${patch.address}" 不是合法的单元格地址（应形如 C3）。`,
		);
	}
	if (
		address.row < range.startRow ||
		address.row > range.endRow ||
		address.column < range.startColumn ||
		address.column > range.endColumn
	) {
		return reject(
			"range-outside-selection",
			`第 ${index + 1} 条补丁要写 ${patch.address}，超出了用户选中的区域。只允许修改选中区域内的单元格。`,
		);
	}
	const hasValue = patch.value !== undefined;
	const hasFormula = patch.formula !== undefined;
	if (hasValue && hasFormula) {
		return reject(
			"conflicting-payload",
			`第 ${index + 1} 条补丁同时给了 value 和 formula。一个单元格只能是常量或公式，请二选一。`,
		);
	}
	if (
		hasValue &&
		patch.value !== null &&
		typeof patch.value !== "string" &&
		typeof patch.value !== "number" &&
		typeof patch.value !== "boolean"
	) {
		return reject("bad-shape", `第 ${index + 1} 条补丁的值必须是文本、数字、布尔值或空值。`);
	}
	if (typeof patch.value === "number" && !Number.isFinite(patch.value)) {
		return reject("bad-shape", `第 ${index + 1} 条补丁包含无效数字。`);
	}
	if (typeof patch.value === "string" && patch.value.length > 32767) {
		return reject("bad-shape", `第 ${index + 1} 条补丁文本超过 Excel 单元格的 32767 字符限制。`);
	}
	if (!hasValue && !hasFormula) {
		return reject("bad-shape", `第 ${index + 1} 条补丁既没有 value 也没有 formula，没有可写内容。`);
	}
	if (hasFormula) {
		if (typeof patch.formula !== "string")
			return reject("invalid-formula", `第 ${index + 1} 条补丁的公式必须是文本。`);
		const formula = patch.formula ?? "";
		if (formula.trim().length === 0 || formula.startsWith("=")) {
			return reject(
				"invalid-formula",
				`第 ${index + 1} 条补丁的公式需去掉开头的 "="，直接写 SUM(B2:B9) 这样的表达式。`,
			);
		}
		if (formula.length > FORMULA_MAX_LENGTH) {
			return reject("invalid-formula", `第 ${index + 1} 条补丁的公式过长（超过 ${FORMULA_MAX_LENGTH} 字符）。`);
		}
		if (EXTERNAL_REFERENCE.test(formula)) {
			return reject(
				"external-links",
				`第 ${index + 1} 条补丁的公式引用了其它工作簿或带引号的表名，这类引用在当前工作簿里无法保证有效。请只引用本表内的单元格。`,
			);
		}
	}
	return null;
}

/**
 * 校验 xlsx 单元格提案。
 *
 * 除了形状，还核对三件事：目标路径与选区一致、版本指纹未变、所有目标落在用户选区内。
 * `currentRevision` 由调用方在提案生成后重新读取——这是「草案生成期间文件被外部改过」的唯一防线。
 */
export function validateXlsxCellsProposal(
	input: unknown,
	context: SelectionContext,
	currentRevision: string,
): ProposalValidationResult<DocumentEditProposal> {
	if (context.format !== "xlsx") {
		return reject("unsupported-format", "选区上下文不是表格文件，不能应用单元格补丁。");
	}
	const record = input as {
		kind?: unknown;
		path?: unknown;
		revision?: unknown;
		sheet?: unknown;
		patch?: unknown;
	} | null;
	if (record === null || typeof record !== "object" || record.kind !== "xlsx-cells") {
		return reject("bad-shape", '提案形状不对：期望 { kind: "xlsx-cells", path, sheet, patch }。');
	}
	if (typeof record.path !== "string" || record.path !== context.path) {
		return reject("path-mismatch", "提案里的文件路径与当前打开的选区不一致，拒绝应用。");
	}
	if (record.revision !== context.revision) {
		return reject("revision-mismatch", "提案里的文件指纹与当前打开的文件不一致，请刷新预览后重试。");
	}
	if (currentRevision !== context.revision) {
		return reject(
			"revision-mismatch",
			"文件在草案生成期间已被外部修改。为避免覆盖别人的改动，请刷新文件后重新发起这次编辑。",
		);
	}
	const sheet = typeof record.sheet === "string" ? record.sheet : undefined;
	if (sheet === undefined || sheet !== context.sheet) {
		return reject("sheet-mismatch", "提案里的工作表与选区不在同一个表上，拒绝应用。");
	}
	if (!Array.isArray(record.patch) || record.patch.length === 0) {
		return reject("empty-patch", "提案没有任何单元格补丁。");
	}
	const range = context.range ? parseRange(context.range) : null;
	if (range === null) {
		return reject("bad-shape", "选区上下文缺少合法的单元格区域，无法校验补丁范围。");
	}

	const seen = new Set<string>();
	for (const [index, raw] of record.patch.entries()) {
		const patch = raw as CellPatch;
		if (patch === null || typeof patch !== "object") {
			return reject("bad-shape", `第 ${index + 1} 条补丁不是对象。`);
		}
		const problem = validateCellPatch(patch, index, range);
		if (problem) return problem;
		const key = patch.address.toUpperCase();
		if (seen.has(key)) {
			return reject("bad-shape", `同一单元格 ${patch.address} 在一个提案里出现了两次，请合并成一条。`);
		}
		seen.add(key);
	}

	return { ok: true, proposal: input as DocumentEditProposal };
}

/** 校验 docx 整段替换提案；首版只允许改选区所在的单个段落。 */
export function validateDocxParagraphProposal(
	input: unknown,
	context: SelectionContext,
	currentRevision: string,
): ProposalValidationResult<DocumentEditProposal> {
	if (context.format !== "docx") {
		return reject("unsupported-format", "选区上下文不是 Word 文档，不能应用段落补丁。");
	}
	const record = input as {
		kind?: unknown;
		path?: unknown;
		paragraph?: unknown;
		oldText?: unknown;
		newText?: unknown;
	} | null;
	if (record === null || typeof record !== "object" || record.kind !== "docx-paragraph") {
		return reject("bad-shape", '提案形状不对：期望 { kind: "docx-paragraph", path, paragraph, oldText, newText }。');
	}
	if (typeof record.path !== "string" || record.path !== context.path) {
		return reject("path-mismatch", "提案里的文件路径与当前打开的选区不一致，拒绝应用。");
	}
	if (currentRevision !== context.revision) {
		return reject("revision-mismatch", "文件在草案生成期间已被外部修改。请刷新文件后重新发起这次编辑。");
	}
	if (record.paragraph !== context.paragraph) {
		return reject("paragraph-mismatch", "提案里的段落与用户选中的段落不一致，拒绝应用。");
	}
	if (typeof record.oldText !== "string" || record.newText === undefined || typeof record.newText !== "string") {
		return reject("bad-shape", "提案必须同时给出旧文本 oldText 与新文本 newText。");
	}
	if (record.newText === record.oldText) {
		return reject("noop", "新文本与原文一致，这次编辑不会产生任何变化。");
	}
	if (record.oldText.length === 0) {
		return reject("paragraph-mismatch", "旧文本为空，无法确认要替换的段落内容。请重新选择段落。");
	}
	return { ok: true, proposal: input as DocumentEditProposal };
}

/** 供 UI 展示的补丁摘要：一行一条，便于用户在应用前逐条扫读。 */
export function summarizePatch(proposal: DocumentEditProposal, maxEntries = 200): string[] {
	if (proposal.kind === "docx-paragraph") {
		return [`第 ${proposal.paragraph} 段：${proposal.oldText} → ${proposal.newText}`];
	}
	return proposal.patch.slice(0, maxEntries).map((patch) => {
		const next = patch.formula !== undefined ? `=${patch.formula}` : String(patch.value);
		const previous = patch.oldValue === undefined || patch.oldValue === null ? "" : String(patch.oldValue);
		return `${patch.address}：${previous} → ${next}`;
	});
}
