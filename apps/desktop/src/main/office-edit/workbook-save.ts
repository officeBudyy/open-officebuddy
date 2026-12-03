import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isSshProjectUri } from "@astravia/ssh-transport";
import type {
	OfficeXlsxWorkbookSaveRequest,
	OfficeXlsxWorkbookSaveResult,
} from "../../preload/api-types/office-edit.js";
import { assertFilesystemPathWithinProject } from "../filesystem/filesystem-service.js";
import { readXlsxFacts } from "./ooxml-facts";
import type { OoxmlPackage } from "./ooxml-package";
import { readPackage } from "./ooxml-package";

/**
 * 预览器整份写回端口。
 *
 * 与 `applyXlsxCellEdits` 的区别：那条路径只改单元格文本、保留原文件所有 XML；
 * 这条接收渲染层重建后的完整字节，因此必须自己兜住「不静默毁文件」：
 * 1. 只允许写授权项目内的普通 .xlsx（不接受 .xlsm，避免丢掉宏）；
 * 2. 打开时指纹 ≠ 磁盘指纹 → conflict，绝不覆盖外部改动；
 * 3. 新字节必须是可解析的 zip 且含 workbook 主部件；
 * 4. 原文件里存在宏/外部链接时一律拒绝：整份重建无法保留它们；
 * 5. 同目录临时文件 → 复读校验 → chmod → 原子 rename；任一步失败保留原文件。
 */

const MAX_OFFICE_EDIT_SIZE = 32 * 1024 * 1024;

export async function saveXlsxWorkbook(request: OfficeXlsxWorkbookSaveRequest): Promise<OfficeXlsxWorkbookSaveResult> {
	if (!request || typeof request.path !== "string" || typeof request.expectedRevision !== "string") {
		return { status: "rejected", code: "bad-shape", message: "保存请求缺少文件路径或版本指纹。" };
	}
	const extension = request.path.slice(request.path.lastIndexOf(".")).toLowerCase();
	if (extension !== ".xlsx") {
		return {
			status: "rejected",
			code: "unsupported-format",
			message: "只支持覆盖保存 .xlsx；含宏的工作簿请另存为副本后在 Excel 中合并。",
		};
	}
	try {
		assertFilesystemPathWithinProject(request.path);
	} catch {
		return { status: "rejected", code: "path-outside-project", message: "只能保存到当前已授权项目目录内的工作簿。" };
	}
	if (isSshProjectUri(request.path)) {
		return { status: "rejected", code: "remote-file", message: "暂不支持直接写回远程项目中的工作簿。" };
	}

	const incoming = toBuffer(request.data);
	if (!incoming) {
		return { status: "rejected", code: "bad-payload", message: "没有收到工作簿内容。" };
	}
	if (incoming.byteLength === 0 || incoming.byteLength > MAX_OFFICE_EDIT_SIZE) {
		return { status: "rejected", code: "file-too-large", message: "工作簿为空或超过 32 MB，已取消保存。" };
	}

	const resolved = resolve(request.path);
	const stats = await stat(resolved).catch(() => null);
	if (!stats?.isFile()) return { status: "rejected", code: "file-missing", message: "工作簿已不存在，无法保存。" };

	const original = await readFile(resolved);
	const revision = createHash("sha256").update(original).digest("hex");
	if (revision !== request.expectedRevision) {
		return {
			status: "conflict",
			revision,
			message: "文件已在外部被修改。为避免覆盖别人的改动，请重新打开工作簿后再编辑（未保存的修改仍在编辑器里）。",
		};
	}

	const integrity = inspectIncoming(incoming);
	if (!integrity.ok) return { status: "rejected", code: integrity.code, message: integrity.message };

	// 原文件的宏 / 外部链接在整份重建时必然丢失，直接拒绝而不是写出一份「看起来正常」的坏文件。
	const originalFacts = readXlsxFacts(readPackage(original));
	if (originalFacts.hasMacros) {
		return {
			status: "rejected",
			code: "macros-present",
			message: "该工作簿含 VBA 宏，整份保存会丢失宏。请改用「另存为副本」保留原文件。",
		};
	}
	if (originalFacts.hasExternalLinks) {
		return {
			status: "rejected",
			code: "external-links-present",
			message: "该工作簿含外部链接，整份保存会丢失链接。请改用「另存为副本」保留原文件。",
		};
	}

	const temporaryPath = `${resolved}.office-save-${randomUUID()}.tmp`;
	try {
		await mkdir(dirname(resolved), { recursive: true });
		await writeFile(temporaryPath, incoming);
		// 复读一遍确认落盘完整，避免磁盘写坏后被当成成功。
		const written = await readFile(temporaryPath);
		if (createHash("sha256").update(written).digest("hex") !== createHash("sha256").update(incoming).digest("hex")) {
			throw new Error("temporary file verification failed");
		}
		await chmod(temporaryPath, stats.mode & 0o777);
		const latestRevision = createHash("sha256")
			.update(await readFile(resolved))
			.digest("hex");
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
		const message = error instanceof Error ? error.message : String(error);
		return { status: "rejected", code: "write-failed", message: `保存失败，原文件未改动：${message}` };
	}

	const nextStats = await stat(resolved);
	return {
		status: "saved",
		revision: createHash("sha256").update(incoming).digest("hex"),
		size: incoming.byteLength,
		modifiedAt: nextStats.mtimeMs,
	};
}

/** 另存为：只接受项目内路径与已存在的父目录，复用同一套字节校验与原子写。 */
export async function saveXlsxWorkbookAs(
	request: OfficeXlsxWorkbookSaveRequest,
): Promise<OfficeXlsxWorkbookSaveResult> {
	if (!request || typeof request.path !== "string") {
		return { status: "rejected", code: "bad-shape", message: "另存请求缺少目标路径。" };
	}
	if (!request.path.toLowerCase().endsWith(".xlsx")) {
		return { status: "rejected", code: "unsupported-format", message: "副本文件名必须以 .xlsx 结尾。" };
	}
	try {
		assertFilesystemPathWithinProject(request.path);
	} catch {
		return { status: "rejected", code: "path-outside-project", message: "只能保存到当前已授权项目目录内。" };
	}
	if (isSshProjectUri(request.path)) {
		return { status: "rejected", code: "remote-file", message: "暂不支持直接写回远程项目。" };
	}
	const incoming = toBuffer(request.data);
	if (!incoming) return { status: "rejected", code: "bad-payload", message: "没有收到工作簿内容。" };
	if (incoming.byteLength === 0 || incoming.byteLength > MAX_OFFICE_EDIT_SIZE) {
		return { status: "rejected", code: "file-too-large", message: "工作簿为空或超过 32 MB，已取消保存。" };
	}
	const integrity = inspectIncoming(incoming);
	if (!integrity.ok) return { status: "rejected", code: integrity.code, message: integrity.message };

	const resolved = resolve(request.path);
	if (basename(resolved).startsWith(".")) {
		return { status: "rejected", code: "bad-name", message: "副本文件名不能以点开头。" };
	}
	const existing = await stat(resolved).catch(() => null);
	if (existing) return { status: "rejected", code: "file-exists", message: "目标文件已存在，请换一个文件名。" };

	const temporaryPath = `${resolved}.office-save-${randomUUID()}.tmp`;
	try {
		await mkdir(dirname(resolved), { recursive: true });
		await writeFile(temporaryPath, incoming);
		await rename(temporaryPath, resolved);
	} catch (error) {
		await unlink(temporaryPath).catch(() => undefined);
		const message = error instanceof Error ? error.message : String(error);
		return { status: "rejected", code: "write-failed", message: `另存失败：${message}` };
	}
	const nextStats = await stat(resolved);
	return {
		status: "saved",
		revision: createHash("sha256").update(incoming).digest("hex"),
		size: incoming.byteLength,
		modifiedAt: nextStats.mtimeMs,
	};
}

type IntegrityResult = { ok: true } | { ok: false; code: string; message: string };

/** 写入前的结构自检：ZIP 能解、必须有 workbook 主部件、不允许混入宏。 */
export function inspectIncoming(bytes: Buffer): IntegrityResult {
	if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
		return {
			ok: false,
			code: "invalid-workbook",
			message: "改后的内容不是有效的 xlsx 包（缺少 ZIP 头），已取消保存。",
		};
	}
	let pkg: OoxmlPackage;
	try {
		pkg = readPackage(bytes);
	} catch {
		return { ok: false, code: "invalid-workbook", message: "改后的 xlsx 包无法解析，已取消保存。" };
	}
	const names = pkg.entries.map((entry) => entry.entryName);
	if (!names.includes("xl/workbook.xml")) {
		return { ok: false, code: "invalid-workbook", message: "改后的 xlsx 包缺少 workbook 主部件，已取消保存。" };
	}
	if (names.some((name) => /vbaProject\.bin$/i.test(name))) {
		return { ok: false, code: "macros-present", message: "改后的内容含宏，已取消保存。" };
	}
	if (names.some((name) => /^xl\/externalLinks\//i.test(name))) {
		return { ok: false, code: "external-links-present", message: "改后的内容含外部链接，已取消保存。" };
	}
	return { ok: true };
}

function toBuffer(data: unknown): Buffer | null {
	if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	if (data instanceof ArrayBuffer) return Buffer.from(data);
	if (Array.isArray(data)) return Buffer.from(Uint8Array.from(data as number[]));
	if (typeof data === "string") {
		try {
			return Buffer.from(data, "base64");
		} catch {
			return null;
		}
	}
	return null;
}
