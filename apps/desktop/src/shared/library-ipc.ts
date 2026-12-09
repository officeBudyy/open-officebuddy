/**
 * 本地资料库 + HTML/CSV 工作台的跨进程契约。
 *
 * 用户可见的数据只有普通文件（HTML / CSV / MD / TXT 等），这里只描述
 * 「浏览、检索、编辑与受限运行」所需的 DTO，不暴露任何内部索引结构。
 */

export const LIBRARY_CHANNELS = {
	STATE: "astravia:library:state",
	PICK_ROOT: "astravia:library:pick-root",
	CREATE_DIRECTORY: "astravia:library:create-directory",
	ADD_ROOT: "astravia:library:add-root",
	REMOVE_ROOT: "astravia:library:remove-root",
	LIST_DIR: "astravia:library:list-dir",
	LIST_PRODUCT_DIR: "astravia:library:list-product-dir",
	SEARCH: "astravia:library:search",
	READ_TEXT: "astravia:library:read-text",
	READ_CSV: "astravia:library:read-csv",
	WRITE_CSV: "astravia:library:write-csv",
	TOGGLE_FAVORITE: "astravia:library:toggle-favorite",
	RECORD_OPEN: "astravia:library:record-open",
	OPEN_WORKBENCH: "astravia:library:open-workbench",
	IMPORT_WORKBENCH: "astravia:library:import-workbench",
	PICK_IMPORT_WORKBENCH: "astravia:library:pick-import-workbench",
	CLOSE_WORKBENCH: "astravia:library:close-workbench",
	WORKBENCH_CALL: "astravia:library:workbench-call",
	CHANGED: "astravia:library:changed",
	CSV_CHANGED: "astravia:library:csv-changed",
} as const;

export const LIBRARY_CHANGED_EVENT = "astravia:library:changed";
export const LIBRARY_CSV_CHANGED_EVENT = "astravia:library:csv-changed";

export type LibraryFileKind =
	| "html"
	| "csv"
	| "md"
	| "txt"
	| "pdf"
	| "word"
	| "excel"
	| "image"
	| "media"
	| "code"
	| "other";

export interface LibraryTableDto {
	/** 文件名（不含路径），例如「打工人工作台-今日日程.csv」。 */
	name: string;
	/** 绝对路径。 */
	path: string;
	/** HTML 内部绑定声明了但磁盘上找不到。 */
	missing?: boolean;
}

export interface LibraryNodeDto {
	/** `<rootId>/<相对路径>`，稳定且可用于 React key。 */
	id: string;
	rootId: string;
	/** 绝对路径。 */
	path: string;
	name: string;
	type: "directory" | "file";
	kind?: LibraryFileKind;
	children?: LibraryNodeDto[];
	childCount?: number;
	size?: number;
	mtimeMs?: number;
	/** HTML 工作台节点：关联 CSV 作为逻辑子节点展示。 */
	workbench?: {
		name: string;
		htmlPath: string;
		tables: LibraryTableDto[];
	};
	/** 外部编辑器改动过该文件，需要提示刷新。 */
	changedExternally?: boolean;
	/** HTML 内部声明绑定但磁盘上找不到该文件。 */
	missing?: boolean;
}

export interface LibraryRootDto {
	id: string;
	name: string;
	path: string;
	/** 本地资料目录或历史会话项目目录。 */
	source?: "materials" | "product";
	sessionCount?: number;
}

export interface LibraryStateDto {
	roots: LibraryRootDto[];
	/** 当前用户的本地资料目录。保留 roots 以兼容旧版本的多个目录配置。 */
	myMaterialsRootId?: string;
	/** 从 OfficeBuddy 历史会话项目动态发现的产物目录，不持久化。 */
	productRoots?: LibraryRootDto[];
	recentPaths: string[];
	favoritePaths: string[];
}

export interface LibrarySearchHitDto {
	path: string;
	name: string;
	/** 父级相对路径，搜索结果必须能定位到完整目录。 */
	parentPath: string;
	rootId: string;
	kind: LibraryFileKind;
	/** 命中正文时的上下文片段。 */
	snippet?: string;
	/** CSV 命中时展示所属工作台名。 */
	workbenchName?: string;
}

export interface LibraryTextDto {
	path: string;
	content: string;
	truncated: boolean;
}

export interface LibraryCsvDto {
	path: string;
	headers: string[];
	rows: string[][];
	mtimeMs: number;
}

export interface LibraryWorkbenchSessionDto {
	token: string;
	htmlPath: string;
	tables: LibraryTableDto[];
}

export type LibraryWorkbenchMethod = "readData" | "writeData" | "refresh" | "openSource";

export interface DesktopLibraryApi {
	state(): Promise<LibraryStateDto>;
	pickRoot(): Promise<LibraryRootDto | null>;
	createDirectory(rootId: string, name: string): Promise<void>;
	addRoot(path: string): Promise<LibraryRootDto>;
	removeRoot(rootId: string): Promise<void>;
	/** relPath 为空表示根目录；每次只返回一层。 */
	listDirectory(rootId: string, relPath: string): Promise<LibraryNodeDto[]>;
	listProductDirectory(rootId: string, relPath: string): Promise<LibraryNodeDto[]>;
	search(query: string): Promise<LibrarySearchHitDto[]>;
	readText(path: string): Promise<LibraryTextDto>;
	readCsv(path: string): Promise<LibraryCsvDto>;
	writeCsv(path: string, rows: string[][]): Promise<LibraryCsvDto>;
	toggleFavorite(path: string): Promise<void>;
	recordOpen(path: string): Promise<void>;
	openWorkbench(htmlPath: string): Promise<LibraryWorkbenchSessionDto>;
	importWorkbench(htmlPath: string): Promise<string>;
	pickAndImportWorkbench(): Promise<string | null>;
	closeWorkbench(token: string): Promise<void>;
	workbenchCall(token: string, method: LibraryWorkbenchMethod, args: Record<string, unknown>): Promise<unknown>;
	onChanged(handler: (payload: { rootIds: string[] }) => void): () => void;
	onCsvChanged(handler: (payload: { path: string; mtimeMs: number }) => void): () => void;
}
