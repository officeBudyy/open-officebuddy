import type { PluginWorkbookSaveResult } from "@astravia-org/plugin-sdk";

/**
 * 编辑器保存状态机。
 *
 * 不变式：`dirty` 只由「快照与上次保存的快照不同」驱动，而不是由是否点过保存驱动；
 * 出现 `conflict` 时保留 dirty，绝不能自动重试覆盖——外部改动优先。
 */
export type SavePhase = "loading" | "ready" | "dirty" | "saving" | "saved" | "conflict" | "error";

export interface SaveState {
	readonly phase: SavePhase;
	/** 打开/上次保存成功时算出的 sha256，作为写回的 expectedRevision。 */
	readonly revision: string | null;
	/** 面向用户的说明（已本地化），null 表示无需提示。 */
	readonly message: string | null;
	readonly lastSavedAt: number | null;
}

export type SaveAction =
	| { type: "loaded"; revision: string }
	| { type: "load-failed"; message: string }
	| { type: "changed" }
	| { type: "save-started" }
	| { type: "save-succeeded"; revision: string; at: number }
	| { type: "save-conflicted"; revision: string; message: string }
	| { type: "save-rejected"; message: string }
	| { type: "save-failed"; message: string }
	| { type: "dismiss-message" };

export const INITIAL_SAVE_STATE: SaveState = {
	phase: "loading",
	revision: null,
	message: null,
	lastSavedAt: null,
};

export function reduceSaveState(state: SaveState, action: SaveAction): SaveState {
	switch (action.type) {
		case "loaded":
			return { phase: "ready", revision: action.revision, message: null, lastSavedAt: null };
		case "load-failed":
			return { ...state, phase: "error", message: action.message };
		case "changed":
			// 保存中/冲突中不接受「变脏」以外的语义：冲突必须由用户显式重新加载或另存为解除。
			if (state.phase === "conflict") return state;
			if (state.phase === "loading" || state.phase === "error") return state;
			return { ...state, phase: "dirty", message: null };
		case "save-started":
			return { ...state, phase: "saving", message: null };
		case "save-succeeded":
			return { phase: "saved", revision: action.revision, message: null, lastSavedAt: action.at };
		case "save-conflicted":
			return { ...state, phase: "conflict", revision: action.revision, message: action.message };
		case "save-rejected":
			// 拒绝保存说明磁盘没动，编辑内容仍是 dirty，用户可继续修改或另存为。
			return { ...state, phase: "dirty", message: action.message };
		case "save-failed":
			return { ...state, phase: "dirty", message: action.message };
		case "dismiss-message":
			return state.message === null ? state : { ...state, message: null };
		default:
			return state;
	}
}

/** 把宿主返回的保存结果翻译成状态机动作。 */
export function saveResultToAction(result: PluginWorkbookSaveResult, options: { now: number }): SaveAction {
	if (result.status === "saved") return { type: "save-succeeded", revision: result.revision, at: options.now };
	if (result.status === "conflict") {
		// 另存为也报 conflict 只可能是容器层竞态；仍按冲突处理，让用户自己决定。
		return { type: "save-conflicted", revision: result.revision, message: result.message };
	}
	return { type: "save-rejected", message: result.message };
}

export function isDirty(state: SaveState): boolean {
	return state.phase === "dirty" || state.phase === "conflict";
}

export function isBusy(state: SaveState): boolean {
	return state.phase === "saving";
}

/** 只有拿到 revision 且不在冲突态时才能写回原文件。 */
export function canSaveInPlace(state: SaveState): boolean {
	return state.revision !== null && state.phase !== "conflict";
}