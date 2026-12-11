// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	KnowledgeVersionHistoryDialogView,
	type KnowledgeVersionHistoryDialogViewLabels,
	type KnowledgeVersionRowView,
} from "./KnowledgeVersionHistoryDialogView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function mount(ui: ReactElement): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => root?.render(ui));
	return container;
}

afterEach(() => {
	if (root) act(() => root?.unmount());
	root = null;
	document.body.replaceChildren();
});

const labels: KnowledgeVersionHistoryDialogViewLabels = {
	title: "版本历史",
	close: "关闭",
	empty: "无版本",
	notIndexed: "未建索引",
	versionColumn: "版本",
	statusColumn: "状态",
	effectiveColumn: "生效范围",
	actionsColumn: "操作",
	setCurrent: "设为当前",
	restore: "恢复",
	confirm: "确认",
	revoke: "撤销",
	relationsTitle: "版本关系",
	relationsEmpty: "无关系",
	compareTitle: "条款比较",
	compareFrom: "起点",
	compareTo: "终点",
	compareRun: "比较",
	compareEmpty: "无差异",
	diffAdded: "新增",
	diffRemoved: "删除",
	diffModified: "修改",
	diffBefore: "修改前",
	diffAfter: "修改后",
	selectTwo: "选两个版本",
	noRange: "无",
};

const versions: KnowledgeVersionRowView[] = [
	{ id: "v2", versionNo: 2, status: "active", statusLabel: "当前有效", revisionLabel: "V2", effectiveFrom: "2026-01-01" },
	{ id: "v1", versionNo: 1, status: "superseded", statusLabel: "已被替代", revisionLabel: "V1" },
];

function renderDialog(overrides: Partial<Parameters<typeof KnowledgeVersionHistoryDialogView>[0]> = {}) {
	const onSetCurrent = vi.fn();
	const onPickCompare = vi.fn();
	const onRunCompare = vi.fn();
	const container = mount(
		<KnowledgeVersionHistoryDialogView
			title={labels.title}
			versions={versions}
			relations={[]}
			diff={null}
			notIndexed={false}
			loading={false}
			fromId={null}
			toId={null}
			onClose={vi.fn()}
			onSetCurrent={onSetCurrent}
			onRestore={vi.fn()}
			onConfirm={vi.fn()}
			onRevoke={vi.fn()}
			onPickCompare={onPickCompare}
			onRunCompare={onRunCompare}
			labels={labels}
			{...overrides}
		/>,
	);
	// Dialog 走 Portal：内容挂在 document.body，而非 mount 的 container。
	return { container: document.body, onSetCurrent, onPickCompare, onRunCompare };
}

describe("KnowledgeVersionHistoryDialogView", () => {
	it("展示版本列表、状态与生效范围", () => {
		const { container } = renderDialog();
		expect(container.textContent).toContain("V2");
		expect(container.textContent).toContain("当前有效");
		expect(container.textContent).toContain("2026-01-01");
	});

	it("非当前版本提供设为当前操作", () => {
		const { container, onSetCurrent } = renderDialog();
		const button = [...container.querySelectorAll("button")].find((el) => el.textContent === labels.setCurrent);
		expect(button).toBeDefined();
		act(() => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
		expect(onSetCurrent).toHaveBeenCalledWith("v1");
	});

	it("未建立索引时显示明确提示", () => {
		const { container } = renderDialog({ notIndexed: true });
		expect(container.textContent).toContain(labels.notIndexed);
		expect(container.textContent).not.toContain("V2");
	});

	it("未选满两个版本时禁用比较按钮", () => {
		const { container, onRunCompare } = renderDialog();
		const button = [...container.querySelectorAll("button")].find((el) => el.textContent === labels.compareRun);
		expect(button?.disabled).toBe(true);
		act(() => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
		expect(onRunCompare).not.toHaveBeenCalled();
	});
});
