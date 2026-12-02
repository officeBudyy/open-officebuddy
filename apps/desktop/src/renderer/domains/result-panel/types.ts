/**
 * 结果区（Result Panel）的只读文件投影。
 *
 * 投影只描述「文件当前长什么样、由谁写出来、写到什么状态」，不携带任何读写能力：
 * 渲染进程按路径猜来源是禁止的，来源一律由会话里的工具调用推导（见 artifact-projection.ts）。
 */

/** 产出文件的工具调用状态。running 对应尚未返回结果的调用。 */
export type ResultFileStatus = "running" | "done" | "failed";

/** 本次任务的变更类型。首版只区分新增与修改，删除暂不推断。 */
export type ResultFileChange = "added" | "modified";

export type ResultFileKind = "document" | "spreadsheet" | "presentation" | "image" | "text" | "other";

/** 一个任务产物的稳定投影。`path` 即稳定 ID：同名不同路径的文件因此天然可区分。 */
export interface ResultFile {
	readonly path: string;
	readonly name: string;
	readonly extension: string;
	readonly kind: ResultFileKind;
	readonly change: ResultFileChange;
	readonly status: ResultFileStatus;
	/** 该文件最近一次被写入的先后次序（毫秒时间戳；取不到具体时间时退化为调用序号）。 */
	readonly updatedAt: number;
	readonly toolCallId: string;
	readonly toolName: string;
}

/** 工作区文件投影：只读，来自递归列目录与 git 状态。 */
export interface ResultWorkspaceFile {
	readonly path: string;
	readonly name: string;
	readonly relPath: string;
	readonly kind: ResultFileKind;
	/** git 两字符状态码；非 git 仓库或未变更时为 undefined。 */
	readonly gitStatus?: string;
}

/** 结果区的视图。预览不是独立视图，而是选中文件后的右侧内容。 */
export type ResultPanelView = "artifacts" | "workspace" | "changes";

export type ResultFileKindFilter = "all" | ResultFileKind;
