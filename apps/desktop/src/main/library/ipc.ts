/** 资料库 IPC 只做参数校验与转发，业务能力全部在 main/library 服务里。 */

import { ipcMain } from "electron";
import { LIBRARY_CHANNELS, type LibraryWorkbenchMethod } from "../../shared/library-ipc.js";
import { getLibraryService } from "./service.js";

function text(value: unknown, field: string): string {
	if (typeof value !== "string" || value.length === 0) throw new Error(`${field} 不能为空`);
	return value;
}

function rows(value: unknown): string[][] {
	if (!Array.isArray(value) || value.some((row) => !Array.isArray(row))) {
		throw new Error("rows 必须是二维数组");
	}
	return value as string[][];
}

export function registerLibraryIpc(): void {
	const service = getLibraryService();
	void service.init();

	ipcMain.handle(LIBRARY_CHANNELS.STATE, () => service.state());
	ipcMain.handle(LIBRARY_CHANNELS.PICK_ROOT, () => service.pickRoot());
	ipcMain.handle(LIBRARY_CHANNELS.CREATE_DIRECTORY, (_event, rootId: unknown, name: unknown) =>
		service.createDirectory(text(rootId, "rootId"), text(name, "name")),
	);
	ipcMain.handle(LIBRARY_CHANNELS.ADD_ROOT, (_event, path: unknown) => service.addRoot(text(path, "path")));
	ipcMain.handle(LIBRARY_CHANNELS.REMOVE_ROOT, (_event, rootId: unknown) =>
		service.removeRoot(text(rootId, "rootId")),
	);
	ipcMain.handle(LIBRARY_CHANNELS.LIST_DIR, (_event, rootId: unknown, relPath: unknown) => {
		if (typeof relPath !== "string") throw new Error("relPath 必须是字符串");
		return service.listDirectory(text(rootId, "rootId"), relPath);
	});
	ipcMain.handle(LIBRARY_CHANNELS.LIST_PRODUCT_DIR, (_event, rootId: unknown, relPath: unknown) => {
		if (typeof relPath !== "string") throw new Error("relPath 必须是字符串");
		return service.listProductDirectory(text(rootId, "rootId"), relPath);
	});
	ipcMain.handle(LIBRARY_CHANNELS.SEARCH, (_event, query: unknown) => {
		if (typeof query !== "string") throw new Error("query 必须是字符串");
		return service.search(query);
	});
	ipcMain.handle(LIBRARY_CHANNELS.READ_TEXT, (_event, path: unknown) => service.readText(text(path, "path")));
	ipcMain.handle(LIBRARY_CHANNELS.READ_CSV, (_event, path: unknown) => service.readCsv(text(path, "path")));
	ipcMain.handle(LIBRARY_CHANNELS.WRITE_CSV, (_event, path: unknown, nextRows: unknown) =>
		service.writeCsv(text(path, "path"), rows(nextRows)),
	);
	ipcMain.handle(LIBRARY_CHANNELS.TOGGLE_FAVORITE, (_event, path: unknown) =>
		service.toggleFavorite(text(path, "path")),
	);
	ipcMain.handle(LIBRARY_CHANNELS.RECORD_OPEN, (_event, path: unknown) => service.recordOpen(text(path, "path")));
	ipcMain.handle(LIBRARY_CHANNELS.OPEN_WORKBENCH, (_event, htmlPath: unknown) =>
		service.openWorkbench(text(htmlPath, "htmlPath")),
	);
	ipcMain.handle(LIBRARY_CHANNELS.IMPORT_WORKBENCH, (_event, htmlPath: unknown) =>
		service.importWorkbench(text(htmlPath, "htmlPath")),
	);
	ipcMain.handle(LIBRARY_CHANNELS.PICK_IMPORT_WORKBENCH, () => service.pickAndImportWorkbench());
	ipcMain.handle(LIBRARY_CHANNELS.CLOSE_WORKBENCH, (_event, token: unknown) => {
		if (typeof token === "string") service.closeWorkbench(token);
	});
	ipcMain.handle(LIBRARY_CHANNELS.WORKBENCH_CALL, (_event, token: unknown, method: unknown, args: unknown) => {
		if (typeof method !== "string") throw new Error("method 必须是字符串");
		const payload = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
		return service.workbenchCall(text(token, "token"), method as LibraryWorkbenchMethod, payload);
	});
}

export function unregisterLibraryIpc(): void {
	for (const channel of Object.values(LIBRARY_CHANNELS)) ipcMain.removeHandler(channel);
}
