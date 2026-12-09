/**
 * 资料库业务服务：扫描 / 目录树 / 检索 / CSV 读写 / 工作台桥接 / 文件监听。
 * 只索引元数据与路径，业务数据始终留在用户可直接编辑的 HTML + CSV 文件里。
 */

import { createHash, randomUUID } from "node:crypto";
import { type FSWatcher, watch } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { isSshProjectUri } from "@astravia/ssh-transport";
import { BrowserWindow, dialog } from "electron";
import {
	LIBRARY_CHANGED_EVENT,
	LIBRARY_CSV_CHANGED_EVENT,
	type LibraryCsvDto,
	type LibraryNodeDto,
	type LibraryRootDto,
	type LibrarySearchHitDto,
	type LibraryStateDto,
	type LibraryTableDto,
	type LibraryTextDto,
	type LibraryWorkbenchMethod,
	type LibraryWorkbenchSessionDto,
} from "../../shared/library-ipc.js";
import { DEFAULT_IM_CONVERSATION_CWD, KB_PROCESSING_CWD } from "../config/desktop-config-store.js";
import { isConversationCwd } from "../conversations/session-paths.js";
import { listRuntimeSessionProjects } from "../conversations/session-query-service.js";
import { allowProjectRoot } from "../filesystem/filesystem-service.js";
import { migrateLegacyCsvBackups, readCsvFile, writeCsvFile } from "./csv.js";
import {
	classifyFile,
	IGNORED_DIR_NAMES,
	isBackupOnlyWorkbenchDirectory,
	isTextLike,
	isVisibleLibraryFile,
	linkTablesForHtml,
	tableDisplayName,
} from "./file-types.js";
import { importWorkbenchFiles } from "./import-workbench-files.js";
import { ensureLibraryDir, loadLibraryState, saveLibraryState, withFavorite, withRecent } from "./state.js";

const MAX_TEXT_CHARS = 2_000_000;
const MAX_SEARCH_FILES = 4000;
const MAX_SEARCH_DEPTH = 10;
const MAX_SEARCH_HITS = 100;
const WATCH_DEBOUNCE_MS = 700;

interface WorkbenchSession extends LibraryWorkbenchSessionDto {
	rootId: string;
}

function isWithin(root: string, target: string): boolean {
	const normalizedRoot = resolve(root);
	const normalizedTarget = resolve(target);
	return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}${sep}`);
}

function relativePosix(root: string, target: string): string {
	return relative(root, target).split(sep).join("/");
}

function rootIdFor(path: string): string {
	return createHash("sha1").update(resolve(path)).digest("hex").slice(0, 12);
}

function broadcast(channel: string, payload: unknown): void {
	for (const window of BrowserWindow.getAllWindows()) {
		if (!window.isDestroyed()) window.webContents.send(channel, payload);
	}
}

export class LibraryService {
	private libraryState: LibraryStateDto = { roots: [], recentPaths: [], favoritePaths: [] };
	private initPromise: Promise<void> | undefined;
	private watchers = new Map<string, FSWatcher>();
	private debounceTimer: NodeJS.Timeout | undefined;
	private pendingRoots = new Set<string>();
	private csvMtimes = new Map<string, number>();
	private workbenches = new Map<string, WorkbenchSession>();
	private productRoots = new Map<string, LibraryRootDto>();
	private searchVisited = 0;

	async init(): Promise<void> {
		if (!this.initPromise) {
			this.initPromise = (async () => {
				await ensureLibraryDir();
				this.libraryState = await loadLibraryState();
				if (
					(!this.libraryState.myMaterialsRootId ||
						!this.libraryState.roots.some((root) => root.id === this.libraryState.myMaterialsRootId)) &&
					this.libraryState.roots[0]
				) {
					this.libraryState = { ...this.libraryState, myMaterialsRootId: this.libraryState.roots[0].id };
					await this.persist();
				}
				for (const root of this.libraryState.roots) {
					allowProjectRoot(root.path);
					this.startWatcher(root);
				}
			})();
		}
		await this.initPromise;
	}

	private async ready(): Promise<void> {
		await this.init();
	}

	private async persist(): Promise<void> {
		await saveLibraryState(this.libraryState);
	}

	async state(): Promise<LibraryStateDto> {
		await this.ready();
		return { ...this.libraryState, roots: [...this.libraryState.roots], productRoots: await this.loadProductRoots() };
	}

	/** 从 OfficeBuddy 历史会话目录动态发现本地产物，不写入资料库 state.json。 */
	private async loadProductRoots(): Promise<LibraryRootDto[]> {
		const projects = await listRuntimeSessionProjects().catch(() => []);
		const roots = projects
			.filter((project) => {
				if (isSshProjectUri(project.cwd)) return false;
				const path = resolve(project.cwd);
				return path !== resolve(DEFAULT_IM_CONVERSATION_CWD) && path !== resolve(KB_PROCESSING_CWD);
			})
			.map((project) => {
				const path = resolve(project.cwd);
				// 本地产物页会随后通过 fs:stat / fs:read-file 读取这些项目目录。
				// 会话目录来自 Runtime 动态目录，不能只放进 productRoots；必须同步加入
				// 文件系统授权根，否则产物列表每次刷新都会被安全校验拦截。
				allowProjectRoot(path);
				const root: LibraryRootDto = {
					id: `product-${rootIdFor(path)}`,
					name: isConversationCwd(path) ? "未分组" : basename(path) || path,
					path,
					source: "product",
					sessionCount: project.sessionCount,
				};
				return root;
			});
		this.productRoots = new Map(roots.map((root) => [root.id, root]));
		return roots;
	}

	async pickRoot(): Promise<LibraryRootDto | null> {
		await this.ready();
		const result = await dialog.showOpenDialog({
			title: "选择资料目录",
			properties: ["openDirectory", "createDirectory"],
		});
		if (result.canceled || result.filePaths.length === 0) return null;
		const root = await this.addRoot(result.filePaths[0]);
		if (this.libraryState.myMaterialsRootId !== root.id) {
			this.libraryState = { ...this.libraryState, myMaterialsRootId: root.id };
			await this.persist();
		}
		return root;
	}

	async createDirectory(rootId: string, name: string): Promise<void> {
		await this.ready();
		const root = this.libraryState.roots.find((entry) => entry.id === rootId);
		if (!root || root.id !== this.libraryState.myMaterialsRootId) throw new Error("当前资料目录不存在");
		if (!name.trim() || name === "." || name === ".." || /[\\/]/.test(name)) {
			throw new Error("文件夹名称不能包含路径分隔符");
		}
		const target = resolve(root.path, name);
		if (!isWithin(root.path, target) || target === resolve(root.path)) throw new Error("文件夹路径无效");
		try {
			await mkdir(target);
		} catch (error: unknown) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("文件夹已存在");
			throw error;
		}
		this.emitChanged([root.id]);
	}

	async addRoot(path: string): Promise<LibraryRootDto> {
		await this.ready();
		const absolute = resolve(path);
		const fileStat = await stat(absolute).catch(() => null);
		if (!fileStat?.isDirectory()) throw new Error("选择的路径不是文件夹");
		const existing = this.libraryState.roots.find((root) => resolve(root.path) === absolute);
		if (existing) return existing;
		const root: LibraryRootDto = {
			id: rootIdFor(absolute),
			name: basename(absolute) || absolute,
			path: absolute,
		};
		this.libraryState = {
			...this.libraryState,
			roots: [...this.libraryState.roots, root],
			myMaterialsRootId: this.libraryState.myMaterialsRootId ?? root.id,
		};
		await this.persist();
		allowProjectRoot(absolute);
		this.startWatcher(root);
		this.emitChanged([root.id]);
		return root;
	}

	async removeRoot(rootId: string): Promise<void> {
		await this.ready();
		const root = this.libraryState.roots.find((entry) => entry.id === rootId);
		if (!root) return;
		this.stopWatcher(rootId);
		const nextRootId =
			this.libraryState.myMaterialsRootId === rootId
				? this.libraryState.roots.find((entry) => entry.id !== rootId)?.id
				: this.libraryState.myMaterialsRootId;
		this.libraryState = {
			...this.libraryState,
			roots: this.libraryState.roots.filter((entry) => entry.id !== rootId),
			myMaterialsRootId: nextRootId,
		};
		for (const [token, session] of this.workbenches) {
			if (session.rootId === rootId) this.workbenches.delete(token);
		}
		await this.persist();
		this.emitChanged([rootId]);
	}

	private startWatcher(root: LibraryRootDto): void {
		if (this.watchers.has(root.id)) return;
		try {
			const watcher = watch(root.path, { recursive: true }, () => this.onFsChange(root.id));
			watcher.on("error", () => undefined);
			this.watchers.set(root.id, watcher);
		} catch {
			// 监听不可用时仍可手动刷新目录树，不阻塞浏览。
		}
	}

	private stopWatcher(rootId: string): void {
		this.watchers.get(rootId)?.close();
		this.watchers.delete(rootId);
	}

	private onFsChange(rootId: string): void {
		this.pendingRoots.add(rootId);
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
		this.debounceTimer = setTimeout(() => {
			this.debounceTimer = undefined;
			const rootIds = [...this.pendingRoots];
			this.pendingRoots.clear();
			void this.reconcileCsvMtimes();
			this.emitChanged(rootIds);
		}, WATCH_DEBOUNCE_MS);
	}

	private async reconcileCsvMtimes(): Promise<void> {
		for (const [path, previous] of this.csvMtimes) {
			const current = (await stat(path).catch(() => null))?.mtimeMs;
			if (current === undefined || current === previous) continue;
			this.csvMtimes.set(path, current);
			broadcast(LIBRARY_CSV_CHANGED_EVENT, { path, mtimeMs: current });
		}
	}

	private emitChanged(rootIds: string[]): void {
		broadcast(LIBRARY_CHANGED_EVENT, { rootIds });
	}

	private assertPath(absolutePath: string): string {
		const target = resolve(absolutePath);
		const root = [...this.libraryState.roots, ...this.productRoots.values()].find((entry) =>
			isWithin(entry.path, target),
		);
		if (!root) throw new Error("路径不在已添加的资料目录中");
		return target;
	}

	private rootFor(absolutePath: string): LibraryRootDto {
		const target = resolve(absolutePath);
		const root = [...this.libraryState.roots, ...this.productRoots.values()].find((entry) =>
			isWithin(entry.path, target),
		);
		if (!root) throw new Error("路径不在已添加的资料目录中");
		return root;
	}

	private productRoot(rootId: string): LibraryRootDto {
		const root = this.productRoots.get(rootId);
		if (!root) throw new Error("历史对话项目不存在或尚未加载");
		return root;
	}

	async listDirectory(rootId: string, relPath: string): Promise<LibraryNodeDto[]> {
		await this.ready();
		const root = this.libraryState.roots.find((entry) => entry.id === rootId);
		if (!root) throw new Error("资料目录不存在");
		return this.listDirectoryAtRoot(root, relPath);
	}

	async listProductDirectory(rootId: string, relPath: string): Promise<LibraryNodeDto[]> {
		await this.ready();
		if (this.productRoots.size === 0) await this.loadProductRoots();
		return this.listDirectoryAtRoot(this.productRoot(rootId), relPath);
	}

	private async listDirectoryAtRoot(root: LibraryRootDto, relPath: string): Promise<LibraryNodeDto[]> {
		const dir = resolve(root.path, relPath);
		if (!isWithin(root.path, dir)) throw new Error("路径超出资料目录");
		await migrateLegacyCsvBackups(dir).catch(() => undefined);
		const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
		const htmlBases = new Set(
			entries
				.filter((entry) => entry.isFile() && classifyFile(entry.name) === "html")
				.map((entry) => basename(entry.name, extname(entry.name))),
		);
		const backupOnlyDirs = new Set(
			(
				await Promise.all(
					entries
						.filter((entry) => entry.isDirectory() && htmlBases.has(entry.name))
						.map(async (entry) => {
							const children = await readdir(join(dir, entry.name)).catch(() => []);
							return isBackupOnlyWorkbenchDirectory(entry.name, children, htmlBases) ? entry.name : null;
						}),
				)
			).filter((name): name is string => name !== null),
		);
		const visible = entries.filter(
			(entry) =>
				(entry.isDirectory() && !IGNORED_DIR_NAMES.has(entry.name) && !backupOnlyDirs.has(entry.name)) ||
				(entry.isFile() && isVisibleLibraryFile(entry.name)),
		);
		const siblingNames = visible.filter((entry) => entry.isFile()).map((entry) => entry.name);

		// 先算工作台关联，再从根目录列表里隐藏已经挂在 HTML 下的 CSV。
		const htmlLinks = new Map<string, LibraryTableDto[]>();
		const linkedCsvNames = new Set<string>();
		for (const entry of visible) {
			if (!entry.isFile() || classifyFile(entry.name) !== "html") continue;
			const filePath = join(dir, entry.name);
			const text = await readFile(filePath, "utf8").catch(() => "");
			const tables = linkTablesForHtml(filePath, text.slice(0, MAX_TEXT_CHARS), siblingNames);
			htmlLinks.set(entry.name, tables);
			for (const table of tables) if (!table.missing) linkedCsvNames.add(table.name);
		}

		const nodes: LibraryNodeDto[] = [];
		for (const entry of visible) {
			if (entry.isFile() && classifyFile(entry.name) === "csv" && linkedCsvNames.has(entry.name)) continue;
			const filePath = join(dir, entry.name);
			const id = `${root.id}/${relativePosix(root.path, filePath)}`;
			if (entry.isDirectory()) {
				nodes.push({
					id,
					rootId: root.id,
					path: filePath,
					name: entry.name,
					type: "directory",
				});
				continue;
			}
			const kind = classifyFile(entry.name);
			const fileStat = await stat(filePath).catch(() => null);
			const tables = htmlLinks.get(entry.name);
			const node: LibraryNodeDto = {
				id,
				rootId: root.id,
				path: filePath,
				name: entry.name,
				type: "file",
				kind,
				size: fileStat?.size,
				mtimeMs: fileStat?.mtimeMs,
				changedExternally:
					this.csvMtimes.has(filePath) && fileStat ? this.csvMtimes.get(filePath) !== fileStat.mtimeMs : undefined,
			};
			if (tables && kind === "html") {
				const htmlBase = basename(entry.name, extname(entry.name));
				node.workbench = { name: htmlBase, htmlPath: filePath, tables };
				node.childCount = tables.length;
				node.children = tables.map((table) => ({
					id: `${id}/table/${table.name}`,
					rootId: root.id,
					path: table.path,
					name: tableDisplayName(table.name, htmlBase),
					type: "file" as const,
					kind: "csv" as const,
					missing: table.missing,
				}));
			}
			nodes.push(node);
		}
		nodes.sort((a, b) => {
			if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
			return a.name.localeCompare(b.name, "zh-CN");
		});
		return nodes;
	}

	async search(query: string): Promise<LibrarySearchHitDto[]> {
		await this.ready();
		const needle = query.trim().toLowerCase();
		if (!needle) return [];
		const hits: LibrarySearchHitDto[] = [];
		this.searchVisited = 0;
		for (const root of this.libraryState.roots) {
			await this.walkForSearch(root.path, root, needle, hits, 0);
			if (hits.length >= MAX_SEARCH_HITS) break;
		}
		return hits.slice(0, MAX_SEARCH_HITS);
	}

	private async walkForSearch(
		dir: string,
		root: LibraryRootDto,
		needle: string,
		hits: LibrarySearchHitDto[],
		depth: number,
	): Promise<void> {
		if (depth > MAX_SEARCH_DEPTH || hits.length >= MAX_SEARCH_HITS) return;
		const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
		const files = entries.filter((entry) => entry.isFile() && isVisibleLibraryFile(entry.name));
		const dirs = entries.filter((entry) => entry.isDirectory() && !IGNORED_DIR_NAMES.has(entry.name));

		let ownerByCsv: Map<string, string> | undefined;
		if (files.some((entry) => classifyFile(entry.name) === "csv")) {
			ownerByCsv = new Map();
			for (const html of files.filter((entry) => classifyFile(entry.name) === "html")) {
				const htmlPath = join(dir, html.name);
				const text = await readFile(htmlPath, "utf8").catch(() => "");
				for (const table of linkTablesForHtml(
					htmlPath,
					text,
					files.map((entry) => entry.name),
				)) {
					ownerByCsv.set(table.path, basename(html.name, extname(html.name)));
				}
			}
		}

		for (const entry of files) {
			if (this.searchVisited >= MAX_SEARCH_FILES) return;
			this.searchVisited += 1;
			const path = join(dir, entry.name);
			const kind = classifyFile(entry.name);
			const lowerName = entry.name.toLowerCase();
			let snippet: string | undefined;
			if (!lowerName.includes(needle)) {
				if (!isTextLike(kind)) continue;
				const fileStat = await stat(path).catch(() => null);
				if (!fileStat || fileStat.size > 512 * 1024) continue;
				const content = await readFile(path, "utf8").catch(() => "");
				const index = content.toLowerCase().indexOf(needle);
				if (index < 0) continue;
				snippet = content.slice(Math.max(0, index - 50), index + needle.length + 80).replace(/\s+/g, " ");
			}
			hits.push({
				path,
				name: entry.name,
				parentPath: relativePosix(root.path, dir),
				rootId: root.id,
				kind,
				...(snippet ? { snippet } : {}),
				...(ownerByCsv?.get(path) ? { workbenchName: ownerByCsv.get(path) } : {}),
			});
			if (hits.length >= MAX_SEARCH_HITS) return;
		}
		for (const entry of dirs) {
			await this.walkForSearch(join(dir, entry.name), root, needle, hits, depth + 1);
		}
	}

	async readText(path: string): Promise<LibraryTextDto> {
		await this.ready();
		const target = this.assertPath(path);
		const content = await readFile(target, "utf8");
		this.trackCsv(target, (await stat(target)).mtimeMs);
		return {
			path: target,
			content: content.slice(0, MAX_TEXT_CHARS),
			truncated: content.length > MAX_TEXT_CHARS,
		};
	}

	async readCsv(path: string): Promise<LibraryCsvDto> {
		await this.ready();
		const target = this.assertPath(path);
		if (classifyFile(target) !== "csv") throw new Error("不是 CSV 文件");
		const doc = await readCsvFile(target);
		this.trackCsv(target, doc.mtimeMs);
		return { path: target, headers: doc.headers, rows: doc.rows, mtimeMs: doc.mtimeMs };
	}

	async writeCsv(path: string, rows: string[][]): Promise<LibraryCsvDto> {
		await this.ready();
		const target = this.assertPath(path);
		if (classifyFile(target) !== "csv") throw new Error("不是 CSV 文件");
		const current = await readCsvFile(target);
		const mtimeMs = await writeCsvFile(target, current.headers, rows);
		this.trackCsv(target, mtimeMs);
		broadcast(LIBRARY_CSV_CHANGED_EVENT, { path: target, mtimeMs });
		return { path: target, headers: current.headers, rows, mtimeMs };
	}

	private trackCsv(path: string, mtimeMs: number): void {
		if (classifyFile(path) === "csv") this.csvMtimes.set(path, mtimeMs);
	}

	async toggleFavorite(path: string): Promise<void> {
		await this.ready();
		const target = this.assertPath(path);
		this.libraryState = withFavorite(this.libraryState, target);
		await this.persist();
	}

	async recordOpen(path: string): Promise<void> {
		await this.ready();
		const target = this.assertPath(path);
		this.libraryState = withRecent(this.libraryState, target);
		await this.persist();
	}

	async openWorkbench(htmlPath: string): Promise<LibraryWorkbenchSessionDto> {
		await this.ready();
		const target = this.assertPath(htmlPath);
		if (classifyFile(target) !== "html") throw new Error("不是 HTML 工作台");
		const root = this.rootFor(target);
		const text = await readFile(target, "utf8").catch(() => "");
		const siblings = await readdir(dirname(target), { withFileTypes: true })
			.then((entries) => entries.filter((entry) => entry.isFile()).map((entry) => entry.name))
			.catch(() => [] as string[]);
		const tables = linkTablesForHtml(target, text.slice(0, MAX_TEXT_CHARS), siblings);
		for (const table of tables) {
			const fileStat = await stat(table.path).catch(() => null);
			if (fileStat) this.trackCsv(table.path, fileStat.mtimeMs);
		}
		const token = randomUUID();
		const session: WorkbenchSession = { token, htmlPath: target, tables, rootId: root.id };
		this.workbenches.set(token, session);
		return { token, htmlPath: target, tables };
	}

	async pickAndImportWorkbench(): Promise<string | null> {
		await this.ready();
		const result = await dialog.showOpenDialog({
			title: "选择 HTML 工作台",
			properties: ["openFile"],
			filters: [{ name: "HTML", extensions: ["html", "htm"] }],
		});
		if (result.canceled || !result.filePaths[0]) return null;
		return this.importWorkbench(result.filePaths[0], true);
	}

	async importWorkbench(htmlPath: string, selectedByUser = false): Promise<string> {
		await this.ready();
		if (this.productRoots.size === 0) await this.loadProductRoots();
		const source = selectedByUser ? resolve(htmlPath) : this.assertPath(htmlPath);
		if (classifyFile(source) !== "html" || !(await stat(source)).isFile()) throw new Error("请选择 HTML 工作台");
		const root = this.libraryState.roots.find((entry) => entry.id === this.libraryState.myMaterialsRootId);
		if (!root) throw new Error("请先设置我的资料目录");
		if (isWithin(root.path, source)) return source;
		const importedPath = await importWorkbenchFiles(source, root.path);
		this.emitChanged([root.id]);
		return importedPath;
	}

	closeWorkbench(token: string): void {
		this.workbenches.delete(token);
	}

	async workbenchCall(token: string, method: LibraryWorkbenchMethod, args: Record<string, unknown>): Promise<unknown> {
		await this.ready();
		const session = this.workbenches.get(token);
		if (!session) throw new Error("工作台会话已失效，请重新打开");
		const tableName = typeof args.table === "string" ? args.table : "";
		const table = session.tables.find((entry) => entry.name === tableName || entry.path === tableName);
		switch (method) {
			case "readData": {
				if (!table || table.missing) throw new Error(`数据表不可用：${tableName}`);
				return this.readCsv(table.path);
			}
			case "writeData": {
				if (!table || table.missing) throw new Error(`数据表不可用：${tableName}`);
				if (!Array.isArray(args.rows)) throw new Error("rows 必须是二维数组");
				return this.writeCsv(table.path, args.rows as string[][]);
			}
			case "openSource": {
				const requested = typeof args.file === "string" ? args.file : "";
				const allowed = requested === session.htmlPath || session.tables.some((entry) => entry.path === requested);
				if (!allowed) throw new Error("只允许打开当前工作台绑定的文件");
				return { path: requested };
			}
			case "refresh":
				return true;
			default:
				throw new Error("未知的工作台操作");
		}
	}

	dispose(): void {
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
		for (const rootId of this.watchers.keys()) this.stopWatcher(rootId);
		this.workbenches.clear();
	}
}

let instance: LibraryService | undefined;

export function getLibraryService(): LibraryService {
	if (!instance) instance = new LibraryService();
	return instance;
}
