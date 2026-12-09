/** 资料库的少量用户状态：资料根目录、最近打开、收藏。只存路径，不存业务数据。 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import type { LibraryRootDto, LibraryStateDto } from "../../shared/library-ipc.js";
import { isLibraryBackupPath } from "./file-types.js";

const EMPTY_STATE: LibraryStateDto = { roots: [], recentPaths: [], favoritePaths: [] };
const MAX_RECENT = 30;

export function getLibraryDir(): string {
	return join(app.getPath("userData"), "library");
}

function statePath(): string {
	return join(getLibraryDir(), "state.json");
}

export async function ensureLibraryDir(): Promise<void> {
	await mkdir(getLibraryDir(), { recursive: true });
}

export async function loadLibraryState(): Promise<LibraryStateDto> {
	try {
		const parsed = JSON.parse(await readFile(statePath(), "utf8")) as Partial<LibraryStateDto>;
		return {
			roots: Array.isArray(parsed.roots) ? parsed.roots.filter(isRoot) : [],
			myMaterialsRootId:
				typeof parsed.myMaterialsRootId === "string" && parsed.myMaterialsRootId.length > 0
					? parsed.myMaterialsRootId
					: undefined,
			recentPaths: Array.isArray(parsed.recentPaths)
				? parsed.recentPaths.filter(isString).filter((path) => !isLibraryBackupPath(path))
				: [],
			favoritePaths: Array.isArray(parsed.favoritePaths) ? parsed.favoritePaths.filter(isString) : [],
		};
	} catch {
		return { ...EMPTY_STATE };
	}
}

export async function saveLibraryState(state: LibraryStateDto): Promise<void> {
	await ensureLibraryDir();
	await writeFile(statePath(), JSON.stringify(state, null, 2), "utf8");
}

export function withRecent(state: LibraryStateDto, path: string): LibraryStateDto {
	if (isLibraryBackupPath(path)) return state;
	return {
		...state,
		recentPaths: [path, ...state.recentPaths.filter((entry) => entry !== path)].slice(0, MAX_RECENT),
	};
}

export function withFavorite(state: LibraryStateDto, path: string): LibraryStateDto {
	const favoritePaths = state.favoritePaths.includes(path)
		? state.favoritePaths.filter((entry) => entry !== path)
		: [path, ...state.favoritePaths];
	return { ...state, favoritePaths };
}

function isString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

function isRoot(value: unknown): value is LibraryRootDto {
	if (!value || typeof value !== "object") return false;
	const root = value as Partial<LibraryRootDto>;
	return isString(root.id) && isString(root.name) && isString(root.path);
}
