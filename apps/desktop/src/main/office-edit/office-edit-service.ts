import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isSshProjectUri } from "@astravia/ssh-transport";
import type { OfficeXlsxCellEditRequest, OfficeXlsxCellEditResult } from "../../preload/api-types/office-edit.js";
import {
	checkWorkbookSafeToWrite,
	type DocumentEditProposal,
	parseCellAddress,
	type SelectionContext,
	validateXlsxCellsProposal,
} from "../../shared/office-edit/contract";
import { assertFilesystemPathWithinProject } from "../filesystem/filesystem-service.js";
import { readDocxFacts, readXlsxFacts } from "./ooxml-facts";
import { columnLetter, findEntry, readPackage } from "./ooxml-package";
import { applyDocxParagraphPatch, applyXlsxCellsPatch, PatchApplicationError } from "./ooxml-patch";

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
	return {
		revision: createHash("sha256").update(buffer).digest("hex"),
		size: buffer.byteLength,
		modifiedAt: stats.mtimeMs,
	};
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
export async function readOfficeSelectionFacts(filePath: string, format: "xlsx" | "docx"): Promise<SelectionFacts> {
	const fingerprint = await readOfficeFileFingerprint(filePath);
	const buffer = await readFile(resolve(filePath));
	const AdmZip = (await import("adm-zip")).default;
	const pkg = {
		entries: new AdmZip(buffer)
			.getEntries()
			.map((entry) => ({ entryName: entry.entryName, getData: () => entry.getData() })),
	};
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

/**
 * 预览器手工编辑专用端口。只允许对授权项目内的普通 .xlsx 单元格做批量值/公式补丁；
 * 它不接收任意文件字节，也不允许写样式、宏或工作表结构。
 */
export async function applyXlsxCellEdits(request: OfficeXlsxCellEditRequest): Promise<OfficeXlsxCellEditResult> {
	if (!request || typeof request.path !== "string" || typeof request.expectedRevision !== "string") {
		return { status: "rejected", code: "bad-shape", message: "编辑请求缺少文件路径或版本指纹。" };
	}
	if (!request.path.toLowerCase().endsWith(".xlsx")) {
		return { status: "rejected", code: "unsupported-format", message: "目前只支持编辑 .xlsx 工作簿。" };
	}
	try {
		assertFilesystemPathWithinProject(request.path);
	} catch {
		return { status: "rejected", code: "path-outside-project", message: "只能编辑当前已授权项目目录内的工作簿。" };
	}
	if (isSshProjectUri(request.path)) {
		return {
			status: "rejected",
			code: "remote-file",
			message: "目前暂不支持直接写回远程项目中的工作簿，请先保存到本地项目目录。",
		};
	}
	const resolved = resolve(request.path);
	const stats = await stat(resolved).catch(() => null);
	if (!stats?.isFile()) return { status: "rejected", code: "file-missing", message: "工作簿已不存在，无法保存。" };
	if (stats.size > MAX_OFFICE_EDIT_SIZE) {
		return {
			status: "rejected",
			code: "file-too-large",
			message: "工作簿超过 32 MB，暂不支持在 OfficeBuddy 里编辑。",
		};
	}
	if (!Array.isArray(request.sheets) || request.sheets.length === 0 || request.sheets.length > 32) {
		return { status: "rejected", code: "bad-shape", message: "没有可保存的单元格修改，或工作表数量超出限制。" };
	}

	const bytes = await readFile(resolved);
	const revision = createHash("sha256").update(bytes).digest("hex");
	if (revision !== request.expectedRevision) {
		return {
			status: "conflict",
			revision,
			message: "文件已在外部被修改。请重新加载工作簿后再编辑，未保存的本地修改不会覆盖磁盘文件。",
		};
	}
	const totalCells = request.sheets.reduce(
		(count, group) => count + (Array.isArray(group?.patch) ? group.patch.length : 0),
		0,
	);
	if (totalCells === 0 || totalCells > 500) {
		return { status: "rejected", code: "bad-shape", message: "每次最多保存 500 个单元格。" };
	}

	try {
		const pkg = readPackage(bytes);
		const facts = readXlsxFacts(pkg);
		const blocked = checkWorkbookSafeToWrite(facts);
		if (blocked) return { status: "rejected", code: blocked.code, message: blocked.message };

		let nextBytes = bytes;
		const applied: string[] = [];
		const seenSheets = new Set<string>();
		for (const group of request.sheets) {
			if (!group || typeof group.sheet !== "string" || !Array.isArray(group.patch) || group.patch.length === 0) {
				return { status: "rejected", code: "bad-shape", message: "工作表修改列表格式无效。" };
			}
			if (seenSheets.has(group.sheet)) {
				return { status: "rejected", code: "bad-shape", message: `工作表「${group.sheet}」在请求中重复出现。` };
			}
			seenSheets.add(group.sheet);
			const entryName = facts.sheetNames.get(group.sheet);
			if (!entryName)
				return { status: "rejected", code: "sheet-not-found", message: `找不到工作表「${group.sheet}」。` };
			const sheetEntry = findEntry(pkg, entryName);
			if (!sheetEntry)
				return {
					status: "rejected",
					code: "package-damaged",
					message: `工作表数据 ${entryName} 缺失，文件可能已损坏。`,
				};
			if (/<(?:[A-Za-z0-9_]+:)?sheetProtection\b/.test(sheetEntry.getData().toString("utf8"))) {
				return {
					status: "rejected",
					code: "protected-structure",
					message: `工作表「${group.sheet}」受保护，请先在 Excel/WPS 中取消保护后再编辑。`,
				};
			}

			let startRow = Number.POSITIVE_INFINITY;
			let endRow = 0;
			let startColumn = Number.POSITIVE_INFINITY;
			let endColumn = 0;
			for (const patch of group.patch) {
				if (!patch || typeof patch.address !== "string") {
					return { status: "rejected", code: "invalid-address", message: "修改列表中包含无效单元格地址。" };
				}
				const position = parseCellAddress(patch.address.trim().toUpperCase());
				if (!position)
					return { status: "rejected", code: "invalid-address", message: `单元格地址「${patch.address}」无效。` };
				startRow = Math.min(startRow, position.row);
				endRow = Math.max(endRow, position.row);
				startColumn = Math.min(startColumn, position.column);
				endColumn = Math.max(endColumn, position.column);
			}
			const range = `${columnLetter(startColumn)}${startRow}:${columnLetter(endColumn)}${endRow}`;
			const context: SelectionContext = {
				path: request.path,
				format: "xlsx",
				revision: request.expectedRevision,
				sheet: group.sheet,
				range,
				selectedText: "",
			};
			const input = {
				kind: "xlsx-cells",
				format: "xlsx",
				path: request.path,
				revision: request.expectedRevision,
				sheet: group.sheet,
				patch: group.patch,
			};
			const validation = validateXlsxCellsProposal(input, context, revision);
			if (!validation.ok) {
				return { status: "rejected", code: validation.code, message: validation.message };
			}
			if (validation.proposal.kind !== "xlsx-cells") {
				return { status: "rejected", code: "bad-shape", message: "单元格修改请求格式无效。" };
			}
			const result = applyXlsxCellsPatch(nextBytes, validation.proposal);
			nextBytes = Buffer.from(result.bytes);
			applied.push(...result.applied);
		}

		const temporaryPath = `${resolved}.office-edit-${randomUUID()}.tmp`;
		try {
			await mkdir(dirname(resolved), { recursive: true });
			await writeFile(temporaryPath, nextBytes);
			await chmod(temporaryPath, stats.mode & 0o777);
			const latestBytes = await readFile(resolved);
			const latestRevision = createHash("sha256").update(latestBytes).digest("hex");
			if (latestRevision !== revision) {
				await unlink(temporaryPath).catch(() => undefined);
				return {
					status: "conflict",
					revision: latestRevision,
					message: "文件在保存期间被外部修改，已取消写入以保护外部更改。",
				};
			}
			await rename(temporaryPath, resolved);
		} catch (error) {
			await unlink(temporaryPath).catch(() => undefined);
			throw error;
		}
		const nextStats = await stat(resolved);
		return {
			status: "saved",
			revision: createHash("sha256").update(nextBytes).digest("hex"),
			size: nextBytes.byteLength,
			modifiedAt: nextStats.mtimeMs,
			applied,
		};
	} catch (error) {
		if (error instanceof PatchApplicationError) {
			return { status: "rejected", code: error.code, message: error.message };
		}
		const message = error instanceof Error ? error.message : String(error);
		return { status: "rejected", code: "apply-failed", message: `保存失败，原文件未改动：${message}` };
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
