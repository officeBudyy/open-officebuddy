import "@univerjs/preset-sheets-core/lib/index.css";
import { LocaleType, type IWorkbookData } from "@univerjs/core";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import zhCN from "@univerjs/preset-sheets-core/locales/zh-CN";
import { createUniver } from "@univerjs/presets";

const PLUGIN_ROOT_ATTRIBUTE = "data-astravia-plugin-root";
const PLUGIN_ID = "office-viewer";

/**
 * 把 Univer 挂到 `document.body` 的浮层纳入插件样式作用域。
 *
 * plugin-vite 会把插件的所有 CSS 包进 `@scope ([data-astravia-plugin-root="office-viewer"])`，
 * 而 Univer 的右键菜单、Tooltip、Dialog 走 React Portal，挂在 body 下的独立容器里，
 * 天然落在 scope 之外。结果所有 `univer-*` 工具类都不生效：菜单退化成无背景、
 * 无定位的裸文字，`position: static` 还会把文档撑高，在预览下方留出一大片空白。
 *
 * 这里把 Univer 创建的 portal 容器标记成插件根，让已加载的样式规则命中它。
 * 标记是幂等的（值固定），多实例共存时互不影响；销毁时只停止观察，不回收属性，
 * 避免某个预览实例卸载时把另一个实例仍在使用的浮层样式一起摘掉。
 */
function observeUniverPortals(): () => void {
	const marked = new Set<Element>();
	const isUniverPortal = (element: Element): boolean => {
		if (element === document.body || element.id === "root") return false;
		if (element.matches("script, style, link, meta")) return false;
		return Boolean(element.querySelector('[class*="univer-"]')) ||
			(element.getAttribute("class") ?? "").includes("univer-");
	};
	const mark = (element: Element | null): void => {
		if (!element || marked.has(element)) return;
		if (element.getAttribute(PLUGIN_ROOT_ATTRIBUTE) === PLUGIN_ID) return;
		if (!isUniverPortal(element)) return;
		element.setAttribute(PLUGIN_ROOT_ATTRIBUTE, PLUGIN_ID);
		marked.add(element);
	};
	/** 任意新增节点向上找到 body 的直接子元素，避免监听整棵子树带来的高频扫描。 */
	const bodyDirectChild = (node: Node): Element | null => {
		let current: Node | null = node;
		while (current && current.parentElement !== document.body) current = current.parentElement;
		return current instanceof Element ? current : null;
	};
	for (const child of document.body.children) mark(child);
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node.nodeType !== Node.ELEMENT_NODE) continue;
				mark(bodyDirectChild(node));
			}
		}
	});
	observer.observe(document.body, { childList: true, subtree: true });
	return () => observer.disconnect();
}

/**
 * 补偿宿主 layout fence 对 Univer 编辑器容器定位的影响。
 *
 * Univer 用 `position: fixed; left: <视口x>; top: <视口y>` 定位编辑器容器
 * （`univer-doc-selection-container-*`），但宿主预览壳用 `transform: translateZ(0)`
 * 建立 layout fence，使 fixed 的包含块变成预览面板而非视口。两者叠加后容器被
 * 额外偏移面板左上角，输入代理（contenteditable）和输入法候选窗一起飘到右下角。
 *
 * 早先尝试把容器搬到 document.body，但 Univer 在编辑期间会把它重新挂回原容器，
 * 迁移失效且输入 UI 消失。这里改为**不碰 DOM 归属**，只对编辑器容器施加一个
 * 等于「fence 原点」反向位移的 transform：left/top 仍是 Univer 写入的视口坐标，
 * fixed 先把它们落到 (fence.x + left, fence.y + top)，再被 transform 拉回 (left, top)。
 * Univer 之后每次改 left/top 都自动受益，无需拦截样式写入。
 *
 * fence 原点在窗口 resize / 面板显隐后会变，故监听 resize 与容器尺寸变化重算。
 */
const OFFSET_MARKER = "data-univer-fence-offset";

function compensateViewportFixedContainers(container: HTMLElement): () => void {
	const tracked = new Set<Element>();

	/** 找到最近的 transform / contain 祖先（fixed 包含块劫持者），返回其视口原点。 */
	const fenceOrigin = (element: Element): { x: number; y: number } | null => {
		let current: Element | null = element.parentElement;
		while (current && current !== document.body) {
			const style = getComputedStyle(current);
			if (
				style.transform !== "none" ||
				style.perspective !== "none" ||
				/layout|paint|strict|content/.test(style.contain)
			) {
				const rect = current.getBoundingClientRect();
				return { x: rect.left, y: rect.top };
			}
			current = current.parentElement;
		}
		return null;
	};

	const apply = (element: Element): void => {
		if (!element.id.startsWith("univer-doc-selection-container-")) return;
		// 不用 position 判定：容器首次插入时 Univer 可能还没写入 fixed，
		// 若此时跳过，之后没有 style 观察就会漏补偿。id 前缀已足够识别。
		const origin = fenceOrigin(element);
		if (!origin) return;
		const value = `translate(${-origin.x}px, ${-origin.y}px)`;
		// 幂等：值未变就不写，避免无谓的样式抖动。
		if (element.getAttribute(OFFSET_MARKER) === value) return;
		(element as HTMLElement).style.setProperty("transform", value, "important");
		element.setAttribute(OFFSET_MARKER, value);
		tracked.add(element);
	};

	const scan = (root: ParentNode): void => {
		for (const node of root.querySelectorAll('[id^="univer-doc-selection-container-"]')) {
			apply(node);
		}
	};

	scan(container);
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (!(node instanceof Element)) continue;
				apply(node);
				scan(node);
			}
		}
	});
	observer.observe(container, { childList: true, subtree: true });

	// fence 原点随布局变化，重算所有已跟踪的编辑器容器。
	const reapply = (): void => {
		for (const element of tracked) {
			if (!element.isConnected) {
				tracked.delete(element);
				continue;
			}
			const origin = fenceOrigin(element);
			if (!origin) continue;
			const value = `translate(${-origin.x}px, ${-origin.y}px)`;
			if (element.getAttribute(OFFSET_MARKER) === value) continue;
			(element as HTMLElement).style.setProperty("transform", value, "important");
			element.setAttribute(OFFSET_MARKER, value);
		}
	};
	window.addEventListener("resize", reapply);
	const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reapply);
	resizeObserver?.observe(container);

	return () => {
		observer.disconnect();
		window.removeEventListener("resize", reapply);
		resizeObserver?.disconnect();
		for (const element of tracked) {
			(element as HTMLElement).style.removeProperty("transform");
			element.removeAttribute(OFFSET_MARKER);
		}
		tracked.clear();
	};
}

/**
 * Univer Sheets 的挂载壳。
 *
 * 单独成模块，是为了让 `@univerjs/preset-sheets-core` 及其 CSS 只落进这个异步 chunk：
 * SpreadsheetPreview 通过 `import("./univer/editor")` 拿到它，其它格式不会下载这套代码。
 */

const LOCALES = { [LocaleType.ZH_CN]: zhCN, [LocaleType.EN_US]: enUS };

export interface ViewportInfo {
	/** 当前激活工作表 ID。 */
	sheetId: string;
	/** 可见区域左上角的行列索引与像素偏移。 */
	scroll: { sheetViewStartRow: number; sheetViewStartColumn: number; offsetX: number; offsetY: number };
	/** 行号/列号标题栏尺寸（工作表坐标 → 容器坐标的偏移）。 */
	header: { width: number; height: number };
}

export interface UniverEditorHandle {
	/** 导出当前工作簿快照，交给 write-workbook 转 xlsx。 */
	exportSnapshot(): IWorkbookData;
	undo(): void;
	redo(): void;
	setEditable(editable: boolean): void;
	/** 读取当前视口（供图表浮层定位）。 */
	getViewport(): ViewportInfo;
	/** 订阅视口变化（滚动 / 切 sheet），返回退订函数。 */
	onViewportChanged(listener: (viewport: ViewportInfo) => void): () => void;
	/** 通知编辑器宿主容器尺寸已变化；只 resize 画布，不重建工作簿。 */
	notifyResize(): void;
	dispose(): void;
}

export interface MountUniverEditorOptions {
	readonly container: HTMLElement;
	readonly snapshot: Partial<IWorkbookData>;
	/** 宿主语言，zh 开头按简体中文处理。 */
	readonly locale: string;
	readonly dark: boolean;
	readonly editable: boolean;
	/** 数据变更（*.mutation.* 命令）后触发，用于驱动 dirty 状态。 */
	readonly onContentChanged: () => void;
}

/** Mutation 类命令才会改数据；滚动/选区等 operation 不算脏。 */
function isMutatingCommand(id: string | undefined): boolean {
	return typeof id === "string" && id.includes(".mutation.");
}

/** 视口相关命令：滚动、切换 sheet、缩放。 */
function isViewportCommand(id: string | undefined): boolean {
	if (typeof id !== "string") return false;
	return /scroll|activate-sheet|set-active-sheet|zoom/i.test(id);
}

export function mountUniverEditor(options: MountUniverEditorOptions): UniverEditorHandle {
	const language = options.locale.toLowerCase().startsWith("zh") ? LocaleType.ZH_CN : LocaleType.EN_US;
	const { univer, univerAPI } = createUniver({
		locale: language,
		locales: LOCALES,
		darkMode: options.dark,
		presets: [
			UniverSheetsCorePreset({
				container: options.container,
				// 宿主的预览壳已经有文件标题栏，Univer 只保留工具栏 + 公式栏 + 底部表标签。
				header: false,
				toolbar: true,
				formulaBar: true,
				footer: { sheetBar: true, statisticBar: true },
			}),
		],
	});

	const workbook = univerAPI.createWorkbook(options.snapshot);
	workbook.setEditable(options.editable);

	const viewportListeners = new Set<(viewport: ViewportInfo) => void>();

	const readViewport = (): ViewportInfo => {
		const sheet = workbook.getActiveSheet();
		let scroll = { sheetViewStartRow: 0, sheetViewStartColumn: 0, offsetX: 0, offsetY: 0 };
		try {
			// getScrollState 是 Facade 扩展方法，老版本可能没有；失败时用安全默认值。
			const state = sheet.getScrollState?.();
			if (state) {
				scroll = {
					sheetViewStartRow: state.sheetViewStartRow ?? 0,
					sheetViewStartColumn: state.sheetViewStartColumn ?? 0,
					offsetX: state.offsetX ?? 0,
					offsetY: state.offsetY ?? 0,
				};
			}
		} catch {
			// 视口读取失败不应影响编辑。
		}
		// 从 skeleton 读实际标题栏尺寸，避免硬编码导致图表相对网格错位。
		let header = { width: 46, height: 24 };
		try {
			const skeleton = sheet.getSkeleton?.();
			if (skeleton) {
				header = {
					width: skeleton.rowHeaderWidth ?? header.width,
					height: skeleton.columnHeaderHeight ?? header.height,
				};
			}
		} catch {
			// 标题栏读取失败用默认尺寸兜底。
		}
		return { sheetId: sheet.getSheetId(), scroll, header };
	};

	const emitViewport = () => {
		const viewport = readViewport();
		for (const listener of viewportListeners) listener(viewport);
	};

	const commandSubscription = workbook.onCommandExecuted((command) => {
		if (isMutatingCommand(command?.id)) {
			options.onContentChanged();
			// 数据变化后图表缓存可能更新，重算一次视口（不改变滚动）。
			emitViewport();
		} else if (isViewportCommand(command?.id)) {
			emitViewport();
		}
	});

	// 真实容器尺寸变化时通知 Univer 重算画布，但保留选区/滚动。
	let resizeScheduled = false;
	const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
		if (resizeScheduled) return;
		resizeScheduled = true;
		requestAnimationFrame(() => {
			resizeScheduled = false;
			emitViewport();
		});
	});
	resizeObserver?.observe(options.container);

	// Univer 的 portal 容器在 createUniver / 首次渲染后才挂到 body，观察器同时覆盖首次扫描与后续新增。
	const stopObservingPortals = observeUniverPortals();
	// 编辑器容器用视口坐标 + position:fixed，需抵消宿主 layout fence 的包含块偏移，否则 IME 候选窗偏移。
	const stopCompensatingFence = compensateViewportFixedContainers(options.container);

	return {
		exportSnapshot: () => workbook.save(),
		undo: () => {
			workbook.undo();
			emitViewport();
		},
		redo: () => {
			workbook.redo();
			emitViewport();
		},
		setEditable: (editable) => {
			workbook.setEditable(editable);
		},
		getViewport: readViewport,
		onViewportChanged: (listener) => {
			viewportListeners.add(listener);
			listener(readViewport());
			return () => viewportListeners.delete(listener);
		},
		notifyResize: emitViewport,
		dispose: () => {
			// 先摘监听再销毁：Univer 销毁过程中仍会 flush 命令；最后清空容器，
			// 保证暗色切换重挂时不会残留旧实例的 DOM。
			commandSubscription.dispose();
			resizeObserver?.disconnect();
			stopObservingPortals();
			viewportListeners.clear();
			univer.dispose();
			options.container.replaceChildren();
			stopCompensatingFence();
		},
	};
}
