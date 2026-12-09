import type { LibraryNodeDto, LibraryFileKind } from "@/shared/library-ipc.js";
import { Button } from "@shared/components/ui/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatBytes, kindIcon } from "../lib/library-view";
import type { GeneratedProductFile, GeneratedProductGroup } from "../lib/generated-products";

interface Props {
	groups: GeneratedProductGroup[];
	favoritePaths: string[];
	selectedPath: string | null;
	loading: boolean;
	onRefresh: () => void;
	onSelect: (node: LibraryNodeDto) => void;
	onFavorite: (path: string) => void;
	onImport: (path: string) => void;
	importingPath: string | null;
}

const FILTERS: Array<{ value: "all" | LibraryFileKind; label: string }> = [
	{ value: "all", label: "全部类型" },
	{ value: "html", label: "网站" },
	{ value: "csv", label: "CSV" },
	{ value: "excel", label: "表格" },
	{ value: "code", label: "代码" },
	{ value: "image", label: "图片" },
	{ value: "other", label: "其他" },
];

function relativeTime(timestamp: number): string {
	const elapsed = Math.max(0, Date.now() - timestamp);
	if (elapsed < 60 * 60 * 1000) return `${Math.max(1, Math.round(elapsed / 60000))}分钟前`;
	if (elapsed < 24 * 60 * 60 * 1000) return `${Math.round(elapsed / (60 * 60 * 1000))}小时前`;
	if (elapsed < 7 * 24 * 60 * 60 * 1000) return `${Math.round(elapsed / (24 * 60 * 60 * 1000))}天前`;
	return new Date(timestamp).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function GeneratedProductsList({ groups, favoritePaths, selectedPath, loading, onRefresh, onSelect, onFavorite, onImport, importingPath }: Props): JSX.Element {
	const { t } = useTranslation("common");
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<"all" | LibraryFileKind>("all");
	const [favoritesOnly, setFavoritesOnly] = useState(false);
	const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
	const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());
	const knownGroupIds = useRef<Set<string>>(new Set());
	const knownTaskIds = useRef<Set<string>>(new Set());

	useEffect(() => {
		if (groups.length === 0) return;
		const groupIds = new Set(groups.map((group) => group.id));
		const taskIds = new Set(groups.flatMap((group) => group.tasks.map((task) => task.id)));
		const newestGroup = groups[0];
		const newestTask = newestGroup?.tasks[0];
		setExpandedGroups((previous) => {
			const next = new Set([...previous].filter((id) => groupIds.has(id)));
			for (const id of groupIds) if (!knownGroupIds.current.has(id)) next.add(id);
			if (newestGroup) next.add(newestGroup.id);
			return next;
		});
		setExpandedTasks((previous) => {
			const next = new Set([...previous].filter((id) => taskIds.has(id)));
			for (const id of taskIds) if (!knownTaskIds.current.has(id)) next.add(id);
			if (newestTask) next.add(newestTask.id);
			return next;
		});
		knownGroupIds.current = groupIds;
		knownTaskIds.current = taskIds;
	}, [groups]);

	const visibleGroups = useMemo(() => {
		const normalized = query.trim().toLowerCase();
		return groups
			.map((group) => ({
				...group,
				tasks: group.tasks
					.map((task) => ({
						...task,
						files: task.files.filter((file) => {
							const typeMatches = filter === "all" || file.kind === filter;
							const favoriteMatches = !favoritesOnly || favoritePaths.includes(file.path);
							const queryMatches = !normalized || `${group.name} ${task.name} ${file.name}`.toLowerCase().includes(normalized);
							return typeMatches && favoriteMatches && queryMatches;
						}),
					}))
					.filter((task) => task.files.length > 0),
			}))
			.filter((group) => group.tasks.length > 0);
	}, [favoritePaths, filter, favoritesOnly, groups, query]);

	const nodeFor = (file: GeneratedProductFile): LibraryNodeDto => ({
		id: `product/${file.path}`,
		rootId: "",
		path: file.path,
		name: file.name,
		type: "file",
		kind: file.kind,
		size: file.size,
		mtimeMs: file.modifiedAt,
	});

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex flex-wrap items-center gap-3 border-b p-3">
				<select className="h-9 rounded-md border bg-background px-3 text-sm" value={filter} onChange={(event) => setFilter(event.target.value as "all" | LibraryFileKind)}>
					{FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
				</select>
				<input className="h-9 min-w-56 flex-1 rounded-md border bg-background px-3 text-sm" placeholder={t("library.productSearchPlaceholder")} value={query} onChange={(event) => setQuery(event.target.value)} />
				<label className="flex items-center gap-2 text-sm text-muted-foreground">
					<input type="checkbox" checked={favoritesOnly} onChange={(event) => setFavoritesOnly(event.target.checked)} />
					{t("library.myFavorites")}
				</label>
				<button type="button" className="h-9 rounded-md border px-3 text-sm hover:bg-accent" onClick={onRefresh} disabled={loading} title={t("library.refreshProducts")}>
					<span className="icon-[solar--refresh-linear] mr-1" />{t("library.refreshProducts")}
				</button>
			</div>
			<div className="grid grid-cols-[minmax(360px,1fr)_100px_120px_120px_90px] gap-3 border-b px-4 py-3 text-xs font-medium text-muted-foreground">
				<div>{t("library.productName")}</div><div>{t("library.productType")}</div><div>{t("library.updatedBy")}</div><div>{t("library.updatedAt")}</div><div>{t("library.productSize")}</div>
			</div>
			<div className="min-h-0 flex-1 overflow-auto">
				{loading && groups.length === 0 ? <div className="p-10 text-center text-sm text-muted-foreground">{t("library.loadingProducts")}</div> : visibleGroups.length === 0 ? <div className="p-10 text-center text-sm text-muted-foreground">{t("library.noGeneratedProducts")}</div> : visibleGroups.map((group) => {
					const groupOpen = expandedGroups.has(group.id);
					return <section key={group.id}>
						<button className="flex w-full items-center gap-2 bg-emerald-50/70 px-4 py-3 text-left text-base font-medium text-foreground hover:bg-emerald-100/70" onClick={() => setExpandedGroups((previous) => { const next = new Set(previous); next.has(group.id) ? next.delete(group.id) : next.add(group.id); return next; })}>
							<span>{groupOpen ? "⌄" : "›"}</span><span className="icon-[solar--folder-open-linear]" /><span>{group.name}</span><span className="rounded-full bg-background px-2 py-0.5 text-xs text-muted-foreground">{group.tasks.length} {t("library.tasks")}</span>
						</button>
						{groupOpen ? group.tasks.map((task) => {
							const taskOpen = expandedTasks.has(task.id);
							return <div key={task.id}>
								<button className="flex w-full items-center gap-2 px-8 py-3 text-left font-medium hover:bg-accent/40" onClick={() => setExpandedTasks((previous) => { const next = new Set(previous); next.has(task.id) ? next.delete(task.id) : next.add(task.id); return next; })}>
									<span>{taskOpen ? "⌄" : "›"}</span><span className="icon-[solar--chat-round-line-linear]" /><span className="min-w-0 flex-1 truncate" title={task.name}>{task.name}</span><span className="text-xs text-muted-foreground">{task.files.length} {t("library.files")}</span>
								</button>
								{taskOpen ? task.files.map((file) => <div key={file.path} className={`grid grid-cols-[minmax(360px,1fr)_100px_120px_120px_90px] items-center gap-3 px-12 py-2 text-sm hover:bg-accent/40 ${selectedPath === file.path ? "bg-accent" : ""}`}>
									<div className="flex min-w-0 items-center gap-2">
										<button className="flex min-w-0 items-center gap-3 text-left" onClick={() => onSelect(nodeFor(file))}><span className={kindIcon(file.kind, "file")} /><span className="truncate" title={file.path}>{file.name}</span></button>
										<button className={favoritePaths.includes(file.path) ? "text-amber-500" : "text-muted-foreground"} aria-label={t("library.myFavorites")} onClick={(event) => { event.stopPropagation(); onFavorite(file.path); }}>☆</button>
										{file.kind === "html" ? <Button size="sm" variant="ghost" disabled={importingPath !== null} onClick={() => onImport(file.path)}>{importingPath === file.path ? t("library.importingWorkbench") : t("library.importWorkbench")}</Button> : null}
									</div>
									<div className="text-muted-foreground">{file.kind === "html" ? "网站" : file.kind === "excel" ? "表格" : file.kind === "code" ? "代码" : file.kind === "image" ? "图片" : file.kind === "csv" ? "CSV" : file.kind === "other" ? "文件" : file.kind}</div><div className="text-muted-foreground">{t("library.updatedByMe")}</div><div className="text-muted-foreground">{relativeTime(file.modifiedAt)}</div><div className="text-muted-foreground">{formatBytes(file.size)}</div>
								</div>) : null}
							</div>;
						}) : null}
					</section>;
				})}
			</div>
		</div>
	);
}
