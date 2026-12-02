import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { assertFilesystemPathWithinProject } from "../filesystem/filesystem-service.js";
import {
	PatchApplicationError,
	applyDocxParagraphPatch,
	applyXlsxCellsPatch,
} from "./ooxml-patch";
import { readDocxFacts, readXlsxFacts } from "./ooxml-facts";
import {
	checkWorkbookSafeToWrite,
	type DocumentEditProposal,
	type SelectionContext,
} from "../../shared/office-edit/contract";

/** 与可编辑文本一致的上限：Office 文档不做大文件编辑场景。 */
const MAX_OFFICE_EDIT_SIZE = 32 * 1024 * 1024;

export interface FingerprintResult {
	readonly revision: string;
	readonly size: number;
	readonly modifiedAt: number;
}

/** 读取当前文件版本指纹。渲染层用它发起提案，应用前用它复核冲突。 */
export async function readOfficeFileFingerprint(filePath: string): Promise<FingerprintResult> {
	assertFilesystemPathWithinProject(filePath);
	const resolved = resolve(filePath);
	const stats = await stat(resolved);
	if (!stats.isFile()) throw new Error("NOT_A_FILE");
	if (stats.size > MAX_OFFICE_EDIT_SIZE) throw new Error("FILE_TOO_LARGE");
	const buffer = await readFile(resolved);
	return { revision: createHash("sha256").update(buffer).digest("hex"), size: buffer.byteLength, modifiedAt: stats.mtimeMs };
}

export interface SelectionFacts {
	/** xlsx：工作表名列表；docx：正文段落数。 */
	readonly sheetNames?: readonly string[];
	readonly paragraphCount?: number;
	/** 打开时算出的内容指纹。 */
	readonly revision: string;
	/** 宏 / 外部链接 / 受保护结构检查结果。 */
	readonly blockedReason?: string;
}

/**
 * 打开选区上下文时读取文件事实：格式安全检查 + 版本指纹。
 * 渲染层据此决定是否提供「AI 编辑」入口。
 */
export async function readOfficeSelectionFacts(
	filePath: string,
	format: "xlsx" | "docx",
): Promise<SelectionFacts> {
	const fingerprint = await readOfficeFileFingerprint(filePath);
	const buffer = await readFile(resolve(filePath));
	const AdmZip = (await import("adm-zip")).default;
	const pkg = { entries: new AdmZip(buffer).getEntries().map((entry) => ({ entryName: entry.entryName, getData: () => entry.getData() })) };
	if (format === "xlsx") {
		const facts = readXlsxFacts(pkg);
		const blocked = checkWorkbookSafeToWrite(facts);
		return {
			revision: fingerprint.revision,
			sheetNames: [...facts.sheetNames.keys()],
			blockedReason: blocked?.message,
		};
	}
	const facts = readDocxFacts(pkg);
	return { revision: fingerprint.revision, paragraphCount: facts.paragraphs.length };
}

export interface ApplyOfficeEditsResult {
	readonly status: "saved";
	readonly revision: string;
	readonly size: number;
	readonly modifiedAt: number;
	readonly applied: readonly string[];
}

export type ApplyOfficeEditsFailure =
	| { readonly status: "conflict"; readonly revision: string; readonly message: string }
	| { readonly status: "rejected"; readonly code: string; readonly message: string };

/**
 * 审阅通过后的落盘入口。整个流程是：
 * 1. 重新读文件、核对版本指纹（变了 → conflict，绝不覆盖）；
 * 2. 按提案整份生成新字节（任一补丁失败 → 全部不写）；
 * 3. 写临时文件 → 原子 rename，中途崩溃不会留下半份坏文件；
 * 4. 返回新指纹，渲染层据此刷新预览与撤销栈。
 */
export async function applyOfficeEditProposal(
	proposal: DocumentEditProposal,
	expectedRevision: string,
): Promise<ApplyOfficeEditsResult | ApplyOfficeEditsFailure> {
	const resolved = resolve(proposal.path);
	assertFilesystemPathWithinProject(resolved);
	const stats = await stat(resolved).catch(() => null);
	if (!stats?.isFile()) {
		return { status: "rejected", code: "file-missing", message: "文件已不存在，无法应用修改。" };
	}
	if (stats.size > MAX_OFFICE_EDIT_SIZE) {
		return { status: "rejected", code: "file-too-large", message: "文件超过 32 MB，不支持在 OfficeBuddy 里编辑。" };
	}

	const bytes = await readFile(resolved);
	const revision = createHash("sha256").update(bytes).digest("hex");
	if (revision !== expectedRevision) {
		return {
			status: "conflict",
			revision,
			message: "文件在草案生成期间已被外部修改。为避免覆盖别人的改动，请刷新预览后重新生成提案。",
		};
	}

	try {
		const result =
			proposal.kind === "xlsx-cells"
				? applyXlsxCellsPatch(bytes, proposal)
				: applyDocxParagraphPatch(bytes, proposal);
		const temporaryPath = `${resolved}.office-edit-${Date.now()}.tmp`;
		await mkdir(dirname(resolved), { recursive: true });
		await writeFile(temporaryPath, result.bytes);
		await rename(temporaryPath, resolved);
		const nextStats = await stat(resolved);
		return {
			status: "saved",
			revision: createHash("sha256").update(result.bytes).digest("hex"),
			size: result.bytes.byteLength,
			modifiedAt: nextStats.mtimeMs,
			applied: result.applied,
		};
	} catch (error) {
		if (error instanceof PatchApplicationError) {
			return { status: "rejected", code: error.code, message: error.message };
		}
		const message = error instanceof Error ? error.message : String(error);
		return { status: "rejected", code: "apply-failed", message: `写入失败，原文件未改动：${message}` };
	}
}

/** 撤销 = 用同样的端口反向提交（把补丁的旧值当新值写回去），复用同一套冲突核对。 */
export async function undoOfficeEditProposal(
	proposal: DocumentEditProposal,
	expectedRevision: string,
): Promise<ApplyOfficeEditsResult | ApplyOfficeEditsFailure> {
	const reverse = reverseProposal(proposal);
	if (!reverse) {
		return { status: "rejected", code: "undo-unsupported", message: "这条修改没有可撤销的旧值记录。" };
	}
	return applyOfficeEditProposal(reverse, expectedRevision);
}

function reverseProposal(proposal: DocumentEditProposal): DocumentEditProposal | null {
	if (proposal.kind === "docx-paragraph") {
		return { ...proposal, oldText: proposal.newText, newText: proposal.oldText };
	}
	if (proposal.patch.some((patch) => patch.oldValue === undefined || patch.oldValue === null)) return null;
	return {
		...proposal,
		patch: proposal.patch.map((patch) => ({
			address: patch.address,
			value: patch.oldValue ?? null,
			oldValue: patch.formula !== undefined ? `=${patch.formula}` : String(patch.value ?? ""),
		})),
	};
}

export type { SelectionContext };
