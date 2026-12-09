import type { IpcRenderer } from "electron";
import {
	type DesktopLibraryApi,
	LIBRARY_CHANGED_EVENT,
	LIBRARY_CHANNELS,
	LIBRARY_CSV_CHANGED_EVENT,
	type LibraryCsvDto,
	type LibraryNodeDto,
	type LibraryRootDto,
	type LibrarySearchHitDto,
	type LibraryStateDto,
	type LibraryTextDto,
	type LibraryWorkbenchMethod,
	type LibraryWorkbenchSessionDto,
} from "../../shared/library-ipc.js";
import { onIpcEvent } from "./helper.js";

export function createLibraryApi(ipc: IpcRenderer): DesktopLibraryApi {
	return {
		state: () => ipc.invoke(LIBRARY_CHANNELS.STATE) as Promise<LibraryStateDto>,
		pickRoot: () => ipc.invoke(LIBRARY_CHANNELS.PICK_ROOT) as Promise<LibraryRootDto | null>,
		createDirectory: (rootId, name) => ipc.invoke(LIBRARY_CHANNELS.CREATE_DIRECTORY, rootId, name) as Promise<void>,
		addRoot: (path) => ipc.invoke(LIBRARY_CHANNELS.ADD_ROOT, path) as Promise<LibraryRootDto>,
		removeRoot: (rootId) => ipc.invoke(LIBRARY_CHANNELS.REMOVE_ROOT, rootId) as Promise<void>,
		listDirectory: (rootId, relPath) =>
			ipc.invoke(LIBRARY_CHANNELS.LIST_DIR, rootId, relPath) as Promise<LibraryNodeDto[]>,
		listProductDirectory: (rootId, relPath) =>
			ipc.invoke(LIBRARY_CHANNELS.LIST_PRODUCT_DIR, rootId, relPath) as Promise<LibraryNodeDto[]>,
		search: (query) => ipc.invoke(LIBRARY_CHANNELS.SEARCH, query) as Promise<LibrarySearchHitDto[]>,
		readText: (path) => ipc.invoke(LIBRARY_CHANNELS.READ_TEXT, path) as Promise<LibraryTextDto>,
		readCsv: (path) => ipc.invoke(LIBRARY_CHANNELS.READ_CSV, path) as Promise<LibraryCsvDto>,
		writeCsv: (path, rowData) => ipc.invoke(LIBRARY_CHANNELS.WRITE_CSV, path, rowData) as Promise<LibraryCsvDto>,
		toggleFavorite: (path) => ipc.invoke(LIBRARY_CHANNELS.TOGGLE_FAVORITE, path) as Promise<void>,
		recordOpen: (path) => ipc.invoke(LIBRARY_CHANNELS.RECORD_OPEN, path) as Promise<void>,
		openWorkbench: (htmlPath) =>
			ipc.invoke(LIBRARY_CHANNELS.OPEN_WORKBENCH, htmlPath) as Promise<LibraryWorkbenchSessionDto>,
		importWorkbench: (htmlPath) => ipc.invoke(LIBRARY_CHANNELS.IMPORT_WORKBENCH, htmlPath) as Promise<string>,
		pickAndImportWorkbench: () => ipc.invoke(LIBRARY_CHANNELS.PICK_IMPORT_WORKBENCH) as Promise<string | null>,
		closeWorkbench: (token) => ipc.invoke(LIBRARY_CHANNELS.CLOSE_WORKBENCH, token) as Promise<void>,
		workbenchCall: (token, method: LibraryWorkbenchMethod, args) =>
			ipc.invoke(LIBRARY_CHANNELS.WORKBENCH_CALL, token, method, args) as Promise<unknown>,
		onChanged: (handler) => onIpcEvent(ipc, LIBRARY_CHANGED_EVENT, handler),
		onCsvChanged: (handler) => onIpcEvent(ipc, LIBRARY_CSV_CHANGED_EVENT, handler),
	};
}
