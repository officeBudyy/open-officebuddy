import type { HistoryEntry, ProjectInfo } from "@astravia/runtime-core";
import type { LibraryFileKind } from "@/shared/library-ipc.js";
import type { DesktopSessionHistoryInfo } from "@/shared/session-access.js";
import { kindFromPath } from "./library-view";

export interface GeneratedProductFile {
	path: string;
	name: string;
	kind: LibraryFileKind;
	size: number;
	modifiedAt: number;
}

export interface GeneratedProductTask {
	id: string;
	name: string;
	projectName: string;
	modifiedAt: number;
	files: GeneratedProductFile[];
}

export interface GeneratedProductGroup {
	id: string;
	name: string;
	tasks: GeneratedProductTask[];
}

function isAbsolutePath(path: string): boolean {
	return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

export function resolveGeneratedPath(cwd: string, path: string): string {
	const trimmed = path.trim();
	if (isAbsolutePath(trimmed)) return trimmed;
	const relative = trimmed.replace(/^\.([\\/])/, "");
	return `${cwd.replace(/[\\/]+$/, "")}/${relative}`;
}

const FILE_OUTPUT_TOOLS = new Set([
	"apply_patch",
	"create_file",
	"doc_to_pdf",
	"edit",
	"export",
	"export_file",
	"html_to_pdf",
	"patch",
	"render",
	"save_file",
	"write",
	"write_file",
]);

const FILE_PATH_ARGUMENTS = [
	"path",
	"filePath",
	"file_path",
	"filename",
	"fileName",
	"output",
	"outputPath",
	"output_path",
	"targetPath",
	"target_path",
] as const;

function addPathArgument(modified: Set<string>, value: unknown): void {
	if (typeof value === "string" && value.trim()) modified.add(value.trim());
	if (!Array.isArray(value)) return;
	for (const item of value) {
		if (typeof item === "string" && item.trim()) modified.add(item.trim());
		else if (item && typeof item === "object") {
			for (const key of FILE_PATH_ARGUMENTS) addPathArgument(modified, (item as Record<string, unknown>)[key]);
		}
	}
}

export function extractModifiedPaths(history: HistoryEntry[]): string[] {
	const modified = new Set<string>();
	for (const entry of history) {
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		for (const block of entry.message.content) {
			if (block.type !== "toolCall" || !FILE_OUTPUT_TOOLS.has(block.name)) continue;
			for (const key of FILE_PATH_ARGUMENTS) addPathArgument(modified, block.arguments[key]);
		}
	}
	return [...modified];
}

function baseName(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function isPathWithin(root: string, target: string): boolean {
	const normalizedRoot = root.replace(/[\\/]+$/, "");
	const normalizedTarget = target.replace(/[\\/]+$/, "");
	return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}/`);
}

function projectName(cwd: string): string {
	const name = baseName(cwd);
	if (name === "conversation" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name)) {
		return "未分组";
	}
	return name || "未分组";
}

async function loadTask(
	project: ProjectInfo,
	session: DesktopSessionHistoryInfo,
	allowedRoots: readonly string[] | undefined,
): Promise<GeneratedProductTask | null> {
	if (session.access.readHistory === false) return null;
	const snapshot = await window.astravia.session.openViewer(session.path).catch(() => null);
	if (!snapshot) return null;
	const paths = extractModifiedPaths(snapshot.history);
	const files = (
		await Promise.all(
			paths.map(async (path): Promise<GeneratedProductFile | null> => {
				const absolutePath = resolveGeneratedPath(session.cwd || project.cwd, path);
				// 只读取 LibraryService 已确认的本地产物项目根，避免把历史会话中
				// 残留的外部路径交给通用 fs IPC，触发路径安全校验错误。
				if (allowedRoots && !allowedRoots.some((root) => isPathWithin(root, absolutePath))) return null;
				const metadata = await window.astravia.fs.stat(absolutePath).catch(() => null);
				if (!metadata) return null;
				return {
					path: absolutePath,
					name: baseName(absolutePath),
					kind: kindFromPath(absolutePath) ?? "other",
					size: metadata.size,
					modifiedAt: metadata.modifiedAt,
				};
			}),
		)
	).filter((file): file is GeneratedProductFile => file !== null);
	if (files.length === 0) return null;
	files.sort((left, right) => right.modifiedAt - left.modifiedAt || left.name.localeCompare(right.name));
	return {
		id: session.path,
		name: session.name?.trim() || session.firstMessage.trim() || "未命名任务",
		projectName: projectName(session.cwd || project.cwd),
		modifiedAt: Math.max(session.modifiedAt, ...files.map((file) => file.modifiedAt)),
		files,
	};
}

export async function loadGeneratedProducts(allowedRoots?: readonly string[]): Promise<GeneratedProductGroup[]> {
	const projects = await window.astravia.session.listProjects();
	const tasks = (
		await Promise.all(
			projects.flatMap((project) =>
				window.astravia.session
					.listSessions(project.cwd)
					.then((sessions) => Promise.all(sessions.map((session) => loadTask(project, session, allowedRoots))))
					.catch(() => []),
			),
		)
	)
		.flat()
		.filter((task): task is GeneratedProductTask => task !== null);

	const groups = new Map<string, GeneratedProductGroup>();
	for (const task of tasks) {
		const id = task.projectName;
		const group = groups.get(id) ?? { id, name: task.projectName, tasks: [] };
		group.tasks.push(task);
		groups.set(id, group);
	}
	return [...groups.values()]
		.map((group) => ({
			...group,
			tasks: group.tasks.sort((left, right) => right.modifiedAt - left.modifiedAt),
		}))
		.sort((left, right) => {
			const leftTime = Math.max(...left.tasks.map((task) => task.modifiedAt));
			const rightTime = Math.max(...right.tasks.map((task) => task.modifiedAt));
			return rightTime - leftTime || left.name.localeCompare(right.name);
		});
}
