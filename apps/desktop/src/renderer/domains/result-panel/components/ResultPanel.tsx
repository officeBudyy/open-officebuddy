import { useEffect } from "react";
import { FilePreviewView } from "@domains/file-preview/components/FilePreviewView";
import { SegmentedControl } from "@astravia-org/theme-ui/shared";
import { useTranslation } from "react-i18next";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { cn } from "@shared/lib/utils";
import { countByChange, useResultPanelModel } from "../hooks/useResultPanelModel";
import { useResultPanelWidth } from "../hooks/useResultPanelWidth";
import { useWorkspaceFilesModel, type WorkspaceFilesState } from "../hooks/useWorkspaceFilesModel";
import type { ResultFile, ResultFileKindFilter, ResultPanelView, ResultWorkspaceFile } from "../types";
import { ResultFileRow, type ResultFileRowLabels, toArtifactRowProps, toWorkspaceRowProps } from "./ResultFileRow";

export interface ResultPanelProps {
	readonly messages: readonly ChatConversationItem[];
	readonly cwd: string | null;
	readonly workspaceId: string;
	/** 窄屏模式下面板占满整列，隐藏拖拽手柄并显示「返回对话」。 */
	readonly narrow: boolean;
	readonly onClose: () => void;
}

/** 动态传给 t() 的键必须是字面量联合，i18next 的严格类型键检查才能通过。 */
type ResultPanelLabelKey =
	| "resultPanel.views.artifacts"
	| "resultPanel.views.workspace"
	| "resultPanel.views.changes"
	| "resultPanel.kind.all"
	| "resultPanel.kind.document"
	| "resultPanel.kind.spreadsheet"
	| "resultPanel.kind.presentation"
	| "resultPanel.kind.image"
	| "resultPanel.kind.text"
	| "resultPanel.kind.other";

const VIEW_ITEMS: ReadonlyArray<{ value: ResultPanelView; labelKey: ResultPanelLabelKey }> = [
	{ value: "artifacts", labelKey: "resultPanel.views.artifacts" },
	{ value: "workspace", labelKey: "resultPanel.views.workspace" },
	{ value: "changes", labelKey: "resultPanel.views.changes" },
];

const KIND_FILTER_ITEMS: ReadonlyArray<{ value: ResultFileKindFilter; labelKey: ResultPanelLabelKey }> = [
	{ value: "all", labelKey: "resultPanel.kind.all" },
	{ value: "document", labelKey: "resultPanel.kind.document" },
	{ value: "spreadsheet", labelKey: "resultPanel.kind.spreadsheet" },
	{ value: "presentation", labelKey: "resultPanel.kind.presentation" },
	{ value: "image", labelKey: "resultPanel.kind.image" },
	{ value: "text", labelKey: "resultPanel.kind.text" },
	{ value: "other", labelKey: "resultPanel.kind.other" },
];

/**
 * 结果区：本任务产物 / 工作区文件 / 本次变更 三个视图 + 嵌入预览。
 *
 * 只读投影：这里不持有任何写文件能力；预览复用 file-preview 域的
 * FilePreviewView（Office 格式由 office-viewer 插件接管），与全局预览、
 * 文件树预览走同一套渲染链路，不复制 Office 渲染逻辑。
 */
export function ResultPanel({ messages, cwd, workspaceId, narrow, onClose }: ResultPanelProps): JSX.Element {
	const { t } = useTranslation("chat");
	const model = useResultPanelModel({ messages, cwd, workspaceId });
	const width = useResultPanelWidth();
	const workspace = useWorkspaceFilesModel(cwd, model.kindFilter, model.search);

	// Escape 只收起预览、不关结果区：与全局预览的 Esc 语义一致，也不打断输入草稿。
	useEffect(() => {
		if (model.selectedPath === null) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") model.clearSelection();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [model.clearSelection, model.selectedPath]);

	const labels: ResultFileRowLabels = {
		running: t("resultPanel.status.running"),
		done: t("resultPanel.status.done"),
		failed: t("resultPanel.status.failed"),
		added: t("resultPanel.change.added"),
		modified: t("resultPanel.change.modified"),
	};

	const viewItems = VIEW_ITEMS.map((item) => ({ key: item.value, label: t(item.labelKey) }));
	const changes = countByChange(model.artifacts);
	const showPreview = model.previewItems.length > 0 && model.previewIndex >= 0;

	return (
		<aside
			className={cn(
				"flex h-full min-w-0 shrink-0 flex-col border-l border-border bg-background",
				narrow && "w-full flex-1 border-l-0",
			)}
			style={narrow ? undefined : { width: width.widthPx }}
		>
			{!narrow ? (
				<div
					role="separator"
					aria-orientation="vertical"
					className="-ml-1 h-full w-1 shrink-0 cursor-col-resize transition-colors hover:bg-border"
					onPointerDown={width.onResizeStart}
					onPointerMove={width.onResizeMove}
					onPointerUp={width.onResizeEnd}
					data-testid="result-panel-resize-handle"
				/>
			) : null}
			<div className="flex h-full min-w-0 flex-1 flex-col">
				<div className="flex items-center gap-2 border-b border-border px-3 py-2">
					<SegmentedControl
						items={viewItems}
						value={model.view}
						onChange={(next) => model.setView(next)}
						className="min-w-0 flex-1"
					/>
					<button
						type="button"
						onClick={onClose}
						title={narrow ? t("resultPanel.backToChat") : t("resultPanel.close")}
						aria-label={narrow ? t("resultPanel.backToChat") : t("resultPanel.close")}
						className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<span className="icon-[solar--close-circle-linear] h-4 w-4" />
					</button>
				</div>
				<div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
					<input
						type="search"
						value={model.search}
						onChange={(event) => model.setSearch(event.target.value)}
						placeholder={t("resultPanel.searchPlaceholder")}
						className="h-7 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-[12px] outline-none placeholder:text-muted-foreground focus:border-primary"
					/>
					<select
						value={model.kindFilter}
						onChange={(event) => model.setKindFilter(event.target.value as ResultFileKindFilter)}
						aria-label={t("resultPanel.kind.all")}
						className="h-7 shrink-0 rounded-md border border-border bg-transparent px-1 text-[12px]"
					>
						{KIND_FILTER_ITEMS.map((item) => (
							<option key={item.value} value={item.value}>
								{t(item.labelKey)}
							</option>
						))}
					</select>
				</div>
				{model.view === "changes" ? (
					<div className="border-b border-border px-3 py-1 text-[11px] text-muted-foreground">
						{t("resultPanel.changesSummary", { added: changes.added, modified: changes.modified })}
					</div>
				) : null}
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="min-h-0 flex-1 overflow-y-auto p-1.5">
						{model.view === "workspace" ? (
							<WorkspaceList
								state={workspace.state}
								files={workspace.files}
								model={model}
								labels={labels}
							/>
						) : (
							<ArtifactList model={model} labels={labels} />
						)}
					</div>
					{showPreview ? (
						<div className="flex h-[55%] min-h-0 shrink-0 flex-col border-t border-border">
							<FilePreviewView
								ctx={{ items: model.previewItems, index: model.previewIndex }}
								onClose={model.clearSelection}
								canPrev={model.previewIndex > 0}
								canNext={model.previewIndex < model.previewItems.length - 1}
								onPrev={() => {
									const previous = model.previewItems[model.previewIndex - 1];
									if (previous !== undefined) model.selectFile(previous.path);
								}}
								onNext={() => {
									const next = model.previewItems[model.previewIndex + 1];
									if (next !== undefined) model.selectFile(next.path);
								}}
							/>
						</div>
					) : null}
					{model.selectionMissing ? (
						<div className="border-t border-border px-3 py-1.5 text-[11px] text-destructive">
							{t("resultPanel.missingFile")}
						</div>
					) : null}
				</div>
			</div>
		</aside>
	);
}

interface ListModel {
	readonly view: ResultPanelView;
	readonly filteredArtifacts: readonly ResultFile[];
	readonly selectedPath: string | null;
	readonly selectFile: (path: string) => void;
}

function ArtifactList({ model, labels }: { model: ListModel; labels: ResultFileRowLabels }): JSX.Element {
	const { t } = useTranslation("chat");
	if (model.filteredArtifacts.length === 0) {
		return (
			<EmptyHint
				text={
					model.view === "changes" ? t("resultPanel.empty.changes") : t("resultPanel.empty.artifacts")
				}
			/>
		);
	}
	return (
		<>
			{model.filteredArtifacts.map((file) => (
				<ResultFileRow
					key={file.path}
					{...toArtifactRowProps(file)}
					selected={model.selectedPath === file.path}
					onClick={() => model.selectFile(file.path)}
					labels={labels}
				/>
			))}
		</>
	);
}

function WorkspaceList({
	state,
	files,
	model,
	labels,
}: {
	state: WorkspaceFilesState;
	files: readonly ResultWorkspaceFile[];
	model: ListModel;
	labels: ResultFileRowLabels;
}): JSX.Element {
	const { t } = useTranslation("chat");
	if (state === "noWorkspace") return <EmptyHint text={t("resultPanel.noWorkspace")} />;
	if (state === "loading") return <EmptyHint text={t("resultPanel.loading")} />;
	if (state === "error") return <EmptyHint text={t("resultPanel.loadError")} />;
	if (files.length === 0) return <EmptyHint text={t("resultPanel.empty.workspace")} />;
	return (
		<>
			{files.map((file) => (
				<ResultFileRow
					key={file.path}
					{...toWorkspaceRowProps(file)}
					selected={model.selectedPath === file.path}
					onClick={() => model.selectFile(file.path)}
					labels={labels}
				/>
			))}
		</>
	);
}

function EmptyHint({ text }: { text: string }): JSX.Element {
	return <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">{text}</p>;
}