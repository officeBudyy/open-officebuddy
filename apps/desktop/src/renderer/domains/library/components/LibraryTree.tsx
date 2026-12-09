import type { LibraryNodeDto, LibraryRootDto } from "@/shared/library-ipc.js";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatBytes, kindIcon } from "../lib/library-view";

interface Props {
	roots: LibraryRootDto[];
	recentPaths: string[];
	favoritePaths: string[];
	selectedPath: string | null;
	refreshToken: number;
	/** 让同一棵本地资料树以虚拟目录呈现，例如「本地产物」。 */
	rootRelativePaths?: Record<string, string>;
	rootDisplayNames?: Record<string, string>;
	hideSectionHeader?: boolean;
	hideRootRow?: boolean;
	showRecent?: boolean;
	onSelect: (node: LibraryNodeDto) => void;
	onChanged: () => void;
	onRefresh: () => void;
}

interface MenuState {
	x: number;
	y: number;
	node: LibraryNodeDto;
}

function parentDirectory(path: string): string {
	const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
	return index > 0 ? path.slice(0, index) : path;
}

export function LibraryTree({
	roots,
	recentPaths,
	favoritePaths,
	selectedPath,
	refreshToken,
	rootRelativePaths = {},
	rootDisplayNames = {},
	hideSectionHeader = false,
	hideRootRow = false,
	showRecent = false,
	onSelect,
	onChanged,
	onRefresh,
}: Props): JSX.Element {
	const { t } = useTranslation("common");
	const [expanded, setExpanded] = useState<Set<string>>(new Set());
	const [children, setChildren] = useState<Map<string, LibraryNodeDto[]>>(new Map());
	const [menu, setMenu] = useState<MenuState | null>(null);

	useEffect(() => {
		setChildren(new Map());
	}, [refreshToken, roots]);

	const loadChildren = (key: string, rootId: string, relPath: string): void => {
		const root = roots.find((entry) => entry.id === rootId);
		const load = root?.source === "product"
			? window.astravia.library.listProductDirectory(rootId, relPath)
			: window.astravia.library.listDirectory(rootId, relPath);
		void load
			.then((nodes) => {
				setChildren((previous) => {
					const next = new Map(previous);
					next.set(key, nodes);
					return next;
				});
			})
			.catch(() => {
				setChildren((previous) => {
					const next = new Map(previous);
					next.set(key, []);
					return next;
				});
			});
	};

	useEffect(() => {
		if (!hideRootRow) return;
		for (const root of roots) {
			const key = `root-${root.id}`;
			if (!children.has(key)) loadChildren(key, root.id, rootRelativePaths[root.id] ?? "");
		}
	}, [hideRootRow, refreshToken, roots]);

	const toggle = (node: LibraryNodeDto): void => {
		const key = node.id;
		setExpanded((previous) => {
			const next = new Set(previous);
			if (next.has(key)) {
				next.delete(key);
				return next;
			}
			next.add(key);
			if (!children.has(key) && !node.children) loadChildren(key, node.rootId, relativeOf(node));
			return next;
		});
	};

	const runFileAction = async (action: string, node: LibraryNodeDto): Promise<void> => {
		setMenu(null);
		try {
			if (action === "open") onSelect(node);
			if (action === "rename") {
				const dir = parentDirectory(node.path);
				const nextName = window.prompt(t("library.renamePrompt"), node.name);
				if (nextName && nextName !== node.name) {
					await window.astravia.fs.rename(node.path, `${dir}/${nextName}`);
					onChanged();
					onRefresh();
				}
			}
			if (action === "delete") {
				const tables = node.workbench?.tables.filter((table) => !table.missing) ?? [];
				if (window.confirm(t("library.deleteConfirm", { name: node.name }))) {
					if (tables.length === 0 || window.confirm(t("library.deleteWorkbenchConfirm", { count: tables.length }))) {
						await window.astravia.fs.delete(node.path);
						for (const table of tables) await window.astravia.fs.delete(table.path);
						onChanged();
						onRefresh();
					}
				}
			}
		} catch (error) {
			window.alert(error instanceof Error ? error.message : String(error));
		}
	};

	const openNodeMenu = (node: LibraryNodeDto, x: number, y: number): void => {
		setMenu({ x, y, node });
	};

	const renderNode = (node: LibraryNodeDto, depth: number, keyPrefix: string): JSX.Element => {
		const isOpen = expanded.has(node.id);
		const nested = node.children ?? children.get(node.id);
		const hasChildren = node.type === "directory" || Boolean(nested?.length);
		return (
			<div key={`${keyPrefix}-${node.id}`}>
				<div
					className={`group flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-sm hover:bg-accent/60 ${
						selectedPath === node.path ? "bg-accent text-accent-foreground" : ""
					}`}
					style={{ paddingLeft: 8 + depth * 16 }}
					onClick={() => {
						if (node.type === "directory") toggle(node);
						else onSelect(node);
					}}
					onContextMenu={(event) => {
						event.preventDefault();
						openNodeMenu(node, event.clientX, event.clientY);
					}}
				>
					<button
						className={`h-4 w-4 shrink-0 text-xs ${hasChildren ? "" : "invisible"}`}
						onClick={(event) => {
							event.stopPropagation();
							toggle(node);
						}}
					>
						{isOpen ? "▾" : "▸"}
					</button>
					{favoritePaths.includes(node.path) ? <span className="icon-[solar--star-bold] text-amber-500" /> : null}
					<span className={kindIcon(node.kind, node.type)} />
					<span className="min-w-0 flex-1 truncate" title={node.path}>
						{node.name}
					</span>
					<button
						type="button"
						className="invisible flex h-6 w-6 shrink-0 items-center justify-center rounded text-base text-muted-foreground hover:bg-accent hover:text-foreground group-hover:visible"
						title={t("library.fileActions")}
						onClick={(event) => {
							event.stopPropagation();
							const rect = event.currentTarget.getBoundingClientRect();
							openNodeMenu(node, rect.right - 160, rect.bottom + 4);
						}}
					>
						⋯
					</button>
					{node.workbench ? (
						<span className="rounded bg-primary/10 px-1 text-[10px] text-primary">
							{node.workbench.tables.length}
						</span>
					) : null}
					{node.changedExternally || node.missing ? (
						<span className="icon-[solar--refresh-circle-bold] text-xs text-amber-500" />
					) : null}
					<span className="invisible text-[10px] text-muted-foreground group-hover:visible">
						{formatBytes(node.size)}
					</span>
				</div>
				{isOpen && nested
					? nested.map((child, index) => renderNode(child, hideRootRow ? 0 : depth + 1, `${keyPrefix}-${index}`))
					: null}
			</div>
		);
	};

	const recentNodes = useMemo<LibraryNodeDto[]>(() => {
		return recentPaths.slice(0, 8).map((path) => ({
			id: `recent/${path}`,
			rootId: "",
			path,
			name: path.split(/[\\/]/).pop() ?? path,
			type: "file" as const,
		}));
	}, [recentPaths]);

	return (
		<div
			className="relative flex h-full min-h-0 flex-col overflow-auto"
			onClick={() => {
				setMenu(null);
			}}
		>
			{showRecent && recentNodes.length > 0 ? (
				<section className="border-b pb-2">
					<div className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
						{t("library.recent")}
					</div>
					{recentNodes.map((node) => (
						<button
							key={node.id}
							className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent/60"
							onClick={() => onSelect(node)}
						>
							<span className={kindIcon(node.kind, node.type)} />
							<span className="truncate">{node.name}</span>
						</button>
					))}
				</section>
			) : null}
			<section className="py-2">
				{hideSectionHeader ? null : <div className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">{t("library.folders")}</div>}
				{roots.map((root) => {
					const key = `root-${root.id}`;
					const isOpen = hideRootRow || expanded.has(key);
					const nodes = children.get(key) ?? [];
					return (
						<div key={root.id}>
							<div
								className={`${hideRootRow ? "hidden" : "group flex"} cursor-pointer items-center gap-1 rounded px-2 py-1 text-sm font-medium hover:bg-accent/60`}
								onClick={() => {
									setExpanded((previous) => {
										const next = new Set(previous);
										if (next.has(key)) next.delete(key);
										else {
											next.add(key);
											if (!children.has(key)) loadChildren(key, root.id, rootRelativePaths[root.id] ?? "");
										}
										return next;
									});
								}}
							>
								<span className="w-4 text-xs">{isOpen ? "▾" : "▸"}</span>
								<span className="icon-[solar--folder-with-files-linear]" />
								<span className="min-w-0 flex-1 truncate" title={root.path}>{rootDisplayNames[root.id] ?? root.name}</span>
							</div>
							{isOpen ? nodes.map((node, index) => renderNode(node, hideRootRow ? 0 : 1, `${key}-${index}`)) : null}
						</div>
					);
				})}
			</section>
			{menu ? (
				<div
					className="fixed z-50 min-w-40 rounded-md border bg-popover p-1 text-sm shadow-lg"
					style={{ left: menu.x, top: menu.y }}
					onClick={(event) => event.stopPropagation()}
				>
					{[
						["rename", t("library.menuRename")],
						["delete", t("library.menuDelete")],
					].map(([action, label]) => (
						<button
							key={action}
							className={`block w-full rounded px-2 py-1 text-left hover:bg-accent ${
								action === "delete" ? "text-destructive" : ""
							}`}
							onClick={() => void runFileAction(action, menu.node)}
						>
							{label}
						</button>
					))}
				</div>
			) : null}
		</div>
	);
}

/** 节点 id 形如 `<rootId>/<相对路径>`，据此还原目录的相对路径传给 listDirectory。 */
function relativeOf(node: LibraryNodeDto): string {
	return node.id.slice(node.rootId.length + 1);
}
