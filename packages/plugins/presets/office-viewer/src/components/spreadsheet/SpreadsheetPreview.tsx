import {
	type PluginFilePreviewProps,
	type PluginWorkbookSaveResult,
	usePluginShortcutScope,
	useTranslation,
} from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { getPluginCtx } from "../../plugin-context";
import { fetchFileBytes } from "../../utils/file";
import { ErrorState, LoadingState, type LoadState } from "../PreviewState";
import { ChartOverlay, buildGeometry, useViewport } from "./charts/ChartOverlay";
import { readWorkbookModel } from "./workbook/read-workbook";
import { patchWorkbook } from "./workbook/patch-workbook";
import { canSaveInPlace, INITIAL_SAVE_STATE, isBusy, isDirty, reduceSaveState, saveResultToAction, type SaveAction } from "./workbook/save-state";
import type { WorkbookModel, WorkbookSnapshot } from "./workbook/types";
import { writeWorkbookModel } from "./workbook/write-workbook";

/**
 * .xlsx 预览 = Univer Sheets 编辑器（值/公式/样式/合并/冻结/多表真实编辑）+ OOXML 图表浮层。
 *
 * 保存链路：Univer 快照 → patchWorkbook（在原始 xlsx 上只替换单元格，保留图表/绘图/样式）
 * → file.saveWorkbookBytes（宿主受控端口：revision 冲突检查 + 原子写盘）。
 * 没有原始字节（legacy / 解析降级）时退回整份重建 writeWorkbookModel，并禁止覆盖。
 *
 * Univer 体积大，通过 `import("./univer/editor")` 拆到异步 chunk：只有表格预览
 * 真正渲染时才加载这套代码与样式。
 */

type UniverHandle = import("./univer/editor").UniverEditorHandle;
type UniverModule = typeof import("./univer/editor");

export function SpreadsheetPreview({ file }: PluginFilePreviewProps): JSX.Element {
	const { t, locale } = useTranslation();
	const [status, setStatus] = useState<LoadState>("loading");
	const [model, setModel] = useState<WorkbookModel | null>(null);
	const [save, dispatch] = useSaveState();
	const [saveAsOpen, setSaveAsOpen] = useState(false);
	const [dark, setDark] = useState(isHostDark());
	// editorReady 只由挂载成功/卸载驱动，不再由 dirty 状态或内容变化触发，避免重挂丢失视口。
	const [editorReady, setEditorReady] = useState(false);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const editorRef = useRef<UniverHandle | null>(null);
	const snapshotRef = useRef<WorkbookSnapshot | null>(null);

	// 读取文件 + 记录打开时指纹，作为写回的 expectedRevision。
	useEffect(() => {
		let cancelled = false;
		setStatus("loading");
		setModel(null);
		setEditorReady(false);
		snapshotRef.current = null;
		dispatch({ type: "reset" });
		void (async () => {
			try {
				const bytes = await fetchFileBytes(file);
				const nextModel = await readWorkbookModel(new Uint8Array(bytes));
				if (cancelled) return;
				setModel(nextModel);
				snapshotRef.current = nextModel.snapshot;
				setStatus("ready");
				dispatch({ type: "loaded", revision: await sha256Hex(bytes) });
			} catch (error) {
				if (cancelled) return;
				setStatus("error");
				dispatch({ type: "load-failed", message: error instanceof Error ? error.message : String(error) });
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [file, dispatch]);

	// 跟随宿主明暗模式。Univer 的 darkMode 是创建期配置，所以变化时重挂（用最新快照续上编辑）。
	useEffect(() => {
		const root = document.documentElement;
		const observer = new MutationObserver(() => setDark(isHostDark()));
		observer.observe(root, { attributes: true, attributeFilter: ["data-mode", "class"] });
		return () => observer.disconnect();
	}, []);

	// 挂载/卸载 Univer。依赖只包含"身份"变化（文件、语言、主题），
	// 内容变化只更新 ref 与 dirty，绝不重建实例。
	useEffect(() => {
		if (status !== "ready" || !model) return;
		let cancelled = false;
		let handle: UniverHandle | null = null;
		void (async () => {
			try {
				const mod: UniverModule = await import("./univer/editor");
				if (cancelled || !containerRef.current) return;
				handle = mod.mountUniverEditor({
					container: containerRef.current,
					snapshot: (snapshotRef.current ?? model.snapshot) as Parameters<UniverModule["mountUniverEditor"]>[0]["snapshot"],
					locale,
					dark,
					editable: model.format === "xlsx" && !model.features.includes("stylesDropped"),
					onContentChanged: () => {
						// 变更即固化快照：保存与重挂都以最新内容为准。不触发任何 React 重挂。
						snapshotRef.current = handle?.exportSnapshot() ?? snapshotRef.current;
						dispatch({ type: "changed" });
					},
				});
				if (cancelled) {
					handle.dispose();
					return;
				}
				editorRef.current = handle;
				setEditorReady(true);
			} catch (error) {
				console.warn("[office-viewer] Univer 挂载失败", error);
				if (!cancelled) setStatus("error");
			}
		})();
		return () => {
			cancelled = true;
			editorRef.current = null;
			setEditorReady(false);
			handle?.dispose();
		};
	}, [status, model, locale, dark, dispatch]);

	// 宿主容器真实尺寸变化时通知编辑器重算画布，保留选区/滚动。
	useEffect(() => {
		const container = containerRef.current;
		if (!container || typeof ResizeObserver === "undefined") return;
		let frame = 0;
		const observer = new ResizeObserver(() => {
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				editorRef.current?.notifyResize();
			});
		});
		observer.observe(container);
		return () => {
			observer.disconnect();
			if (frame) cancelAnimationFrame(frame);
		};
	}, [status]);

	const saveWorkbook = useCallback(async (mode: "overwrite" | "saveAs", fileName?: string): Promise<void> => {
		const editor = editorRef.current;
		if (!editor || !file.saveWorkbookBytes || !save.revision) return;
		// stylesDropped（SheetJS 兼容读）意味着样式已经丢失，原位覆盖会把丢样式的结果写回源文件；
		// 这种文件只允许另存为副本。
		if (mode === "overwrite" && (!canSaveInPlace(save) || model?.features.includes("stylesDropped"))) return;
		dispatch({ type: "save-started" });
		try {
			const snapshot = editor.exportSnapshot();
			snapshotRef.current = snapshot;
			// 有原始字节就走保真补丁：图表/drawing/样式等部件原样保留。
			const bytes = model?.originalBytes
				? patchWorkbook(model.originalBytes, snapshot).bytes
				: await writeWorkbookModel(snapshot);
			const result = await file.saveWorkbookBytes(bytes, { expectedRevision: save.revision, mode, fileName });
			dispatch(saveResultToAction(result, { now: Date.now() }));
			if (result.status === "conflict") warnConflict(result.message);
		} catch (error) {
			dispatch({ type: "save-failed", message: error instanceof Error ? error.message : String(error) });
		}
	}, [file, save.revision, model, dispatch]);

	// mod+s 走宿主快捷键作用域栈（禁止裸 keydown）。
	const registerShortcutScope = useMemo(() => {
		try {
			const { ui } = getPluginCtx();
			return ui.registerShortcutScope.bind(ui);
		} catch {
			return null;
		}
	}, []);
	usePluginShortcutScope(registerShortcutScope, {
		id: "spreadsheet-save",
		kind: "surface",
		enabled: () => status === "ready" && isDirty(save) && !isBusy(save) && Boolean(file.saveWorkbookBytes),
		bindings: [
			{
				key: "mod+s",
				run: () => {
					void saveWorkbook("overwrite");
				},
			},
		],
	});

	const writable = Boolean(
		file.saveWorkbookBytes &&
			save.revision &&
			canSaveInPlace(save) &&
			model?.format === "xlsx" &&
			!model.features.includes("stylesDropped"),
	);
	const unsupported = model?.features ?? [];

	const geometry = useMemo(
		() => buildGeometry((model?.snapshot.sheets ?? {}) as Parameters<typeof buildGeometry>[0]),
		[model],
	);
	const viewport = useViewport(editorRef, editorReady);

	return (
		<div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--background)]">
			{status === "ready" && (
				<div className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-1.5 text-[12px]">
					<span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]" role="status">
						{save.message ??
							(unsupported.length > 0
								? t("spreadsheet.unsupportedFeatures", { features: formatFeatures(unsupported, t) })
								: file.saveWorkbookBytes
									? null
									: t("spreadsheet.editUnsupportedHost")) ??
							t("spreadsheet.univerHint")}
					</span>
					{file.saveWorkbookBytes && isDirty(save) && (
						<Button
							type="button"
							variant="outline"
							size="xs"
							disabled={isBusy(save) || !save.revision}
							onClick={() => setSaveAsOpen(true)}
						>
							{t("spreadsheet.saveAs")}
						</Button>
					)}
					<Button
						type="button"
						variant="primary"
						size="xs"
						disabled={!writable || !isDirty(save) || isBusy(save)}
						onClick={() => void saveWorkbook("overwrite")}
					>
						{isBusy(save) ? t("spreadsheet.saving") : t("spreadsheet.saveAll")}
					</Button>
				</div>
			)}
			{status === "ready" && (
				<div className="univer-container relative min-h-0 min-w-0 w-full flex-1" data-testid="univer-container">
					<div ref={containerRef} className="absolute inset-0" />
					{editorReady && model && (
						<ChartOverlay charts={model.charts} viewport={viewport} geometry={geometry} dark={dark} />
					)}
				</div>
			)}
			{saveAsOpen && (
				<SaveAsDialog
					defaultName={suggestSaveAsName(file.name)}
					busy={isBusy(save)}
					onSubmit={(name) => {
						setSaveAsOpen(false);
						void saveWorkbook("saveAs", name);
					}}
					onCancel={() => setSaveAsOpen(false)}
					t={t}
				/>
			)}
			{status === "loading" && (
				<div className="absolute inset-0 bg-[var(--background)]">
					<LoadingState />
				</div>
			)}
			{status === "error" && (
				<div className="absolute inset-0 bg-[var(--background)]">
					<ErrorState message={save.message ?? t("spreadsheet.error")} />
				</div>
			)}
		</div>
	);
}

function warnConflict(message: string): void {
	try {
		getPluginCtx().ui.notify({ message, variant: "warning" });
	} catch {
		// 状态条已有同样的文案，notify 不可用不影响主流程。
	}
}

interface SaveAsDialogProps {
	defaultName: string;
	busy: boolean;
	onSubmit: (name: string) => void;
	onCancel: () => void;
	t: (key: string, params?: Record<string, string | number>) => string;
}

function SaveAsDialog({ defaultName, busy, onSubmit, onCancel, t }: SaveAsDialogProps): JSX.Element {
	const [name, setName] = useState(defaultName);
	return (
		<div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30" role="dialog" aria-modal="true">
			<div className="w-80 rounded-lg border border-[var(--border)] bg-[var(--background)] p-4 shadow-lg">
				<p className="mb-1 text-[13px] font-medium">{t("spreadsheet.saveAsTitle")}</p>
				<p className="mb-2 text-[12px] text-[var(--muted-foreground)]">{t("spreadsheet.saveAsHint")}</p>
				<input
					className="mb-3 w-full rounded-md border border-[var(--border)] bg-transparent px-2 py-1.5 text-[13px] outline-none focus:border-[var(--primary)]"
					value={name}
					autoFocus
					onChange={(event) => setName(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && name.trim()) onSubmit(name.trim());
						if (event.key === "Escape") onCancel();
					}}
				/>
				<div className="flex justify-end gap-2">
					<Button type="button" variant="ghost" size="xs" onClick={onCancel}>
						{t("spreadsheet.cancel")}
					</Button>
					<Button
						type="button"
						variant="primary"
						size="xs"
						disabled={busy || !name.trim()}
						onClick={() => onSubmit(name.trim())}
					>
						{t("spreadsheet.saveAsConfirm")}
					</Button>
				</div>
			</div>
		</div>
	);
}

/** 另存为默认名：原名-副本.xlsx，绝不默认覆盖原文件。 */
export function suggestSaveAsName(name: string): string {
	const dot = name.lastIndexOf(".");
	const base = dot > 0 ? name.slice(0, dot) : name;
	return `${base}-副本.xlsx`;
}

const FEATURE_KEYS: Record<string, string> = {
	macros: "macros",
	externalLinks: "externalLinks",
	charts: "charts",
	images: "images",
	comments: "comments",
	pivotTables: "pivotTables",
	tables: "tables",
	conditionalFormatting: "conditionalFormatting",
	dataValidation: "dataValidation",
	definedNames: "definedNames",
	printSettings: "printSettings",
	richText: "richText",
	hyperlinks: "hyperlinks",
	stylesDropped: "stylesDropped",
};

function formatFeatures(features: readonly string[], t: (key: string, params?: Record<string, string | number>) => string): string {
	return features.map((feature) => t(`spreadsheet.feature.${FEATURE_KEYS[feature] ?? feature}`)).join("、");
}

function isHostDark(): boolean {
	return document.documentElement.dataset.mode === "dark";
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type SaveDispatch = (action: SaveAction | { type: "reset" }) => void;

function useSaveState(): [typeof INITIAL_SAVE_STATE, SaveDispatch] {
	const [state, setState] = useState(INITIAL_SAVE_STATE);
	const dispatchRef = useRef<SaveDispatch | null>(null);
	dispatchRef.current ??= (action) => {
		if (action.type === "reset") {
			setState(INITIAL_SAVE_STATE);
			return;
		}
		setState((current) => reduceSaveState(current, action));
	};
	return [state, dispatchRef.current];
}
