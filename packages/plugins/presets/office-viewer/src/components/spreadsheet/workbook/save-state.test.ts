import { describe, expect, it } from "vitest";
import { canSaveInPlace, INITIAL_SAVE_STATE, isBusy, isDirty, reduceSaveState, saveResultToAction } from "./save-state";

const SAVED_RESULT = { status: "saved", revision: "rev-2", size: 10, modifiedAt: 1 } as const;
const CONFLICT_RESULT = { status: "conflict", revision: "rev-3", message: "文件已被外部修改" } as const;
const REJECTED_RESULT = { status: "rejected", code: "macros-present", message: "包含宏" } as const;

describe("reduceSaveState", () => {
	it("loaded 后进入 ready 并记录 revision", () => {
		const state = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		expect(state.phase).toBe("ready");
		expect(state.revision).toBe("rev-1");
	});

	it("编辑使 ready/saved 变脏，并清掉旧提示", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		expect(reduceSaveState(ready, { type: "changed" }).phase).toBe("dirty");

		const saved = reduceSaveState(ready, { type: "save-succeeded", revision: "rev-2", at: 1 });
		expect(saved.phase).toBe("saved");
		expect(reduceSaveState(saved, { type: "changed" }).phase).toBe("dirty");
		expect(reduceSaveState(saved, { type: "changed" }).message).toBeNull();
	});

	it("保存成功后 revision 换成新指纹（下一次写回用它做 expectedRevision）", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		const saved = reduceSaveState(ready, { type: "save-succeeded", revision: "rev-2", at: 1 });
		expect(saved.revision).toBe("rev-2");
	});

	it("loading/error 阶段不接受变更", () => {
		expect(reduceSaveState(INITIAL_SAVE_STATE, { type: "changed" })).toBe(INITIAL_SAVE_STATE);
		const failed = reduceSaveState(INITIAL_SAVE_STATE, { type: "load-failed", message: "boom" });
		expect(reduceSaveState(failed, { type: "changed" })).toBe(failed);
	});

	it("冲突态不接受「变脏」等改写：外部改动优先，必须用户显式解除", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		const dirty = reduceSaveState(ready, { type: "changed" });
		const conflict = reduceSaveState(dirty, { type: "save-conflicted", revision: "rev-3", message: "外部改动" });
		expect(conflict.phase).toBe("conflict");
		// 冲突后继续编辑不能洗掉冲突标记
		expect(reduceSaveState(conflict, { type: "changed" })).toBe(conflict);
		expect(reduceSaveState(conflict, { type: "dismiss-message" }).phase).toBe("conflict");
	});

	it("拒绝与失败都保留 dirty：磁盘没动，编辑内容仍可再保存或另存", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		const dirty = reduceSaveState(ready, { type: "changed" });
		expect(reduceSaveState(dirty, { type: "save-rejected", message: "包含宏" }).phase).toBe("dirty");
		expect(reduceSaveState(dirty, { type: "save-failed", message: "boom" }).phase).toBe("dirty");
	});
});

describe("saveResultToAction", () => {
	it("三种结果分别映射到对应动作", () => {
		expect(saveResultToAction(SAVED_RESULT, { now: 5 })).toEqual({ type: "save-succeeded", revision: "rev-2", at: 5 });
		expect(saveResultToAction(CONFLICT_RESULT, { now: 5 })).toEqual({
			type: "save-conflicted",
			revision: "rev-3",
			message: "文件已被外部修改",
		});
		expect(saveResultToAction(REJECTED_RESULT, { now: 5 })).toEqual({ type: "save-rejected", message: "包含宏" });
	});
});

describe("谓词", () => {
	it("isDirty 覆盖 dirty 与 conflict；conflict 不能原位保存", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		const dirty = reduceSaveState(ready, { type: "changed" });
		const conflict = reduceSaveState(dirty, { type: "save-conflicted", revision: "rev-3", message: "x" });
		expect(isDirty(dirty)).toBe(true);
		expect(isDirty(conflict)).toBe(true);
		expect(canSaveInPlace(dirty)).toBe(true);
		expect(canSaveInPlace(conflict)).toBe(false);
		expect(canSaveInPlace(ready)).toBe(true);
		expect(canSaveInPlace(INITIAL_SAVE_STATE)).toBe(false);
	});

	it("isBusy 只在 saving", () => {
		const ready = reduceSaveState(INITIAL_SAVE_STATE, { type: "loaded", revision: "rev-1" });
		expect(isBusy(ready)).toBe(false);
		expect(isBusy(reduceSaveState(ready, { type: "save-started" }))).toBe(true);
	});
});
