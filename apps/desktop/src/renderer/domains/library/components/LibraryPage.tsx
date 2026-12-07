import { Button } from "@shared/components/ui/button";
import { Input } from "@shared/components/ui/input";
import type {
	LibraryNodeDto,
	LibraryRootDto,
	LibrarySearchHitDto,
	LibraryStateDto,
	LibraryWorkbenchSessionDto,
} from "@/shared/library-ipc.js";
import type { FilePreviewContext } from "@astravia-org/theme-ui/file-preview";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CsvTableEditor } from "./CsvTableEditor";
import { FilePreviewView } from "@/renderer/domains/file-preview/components/FilePreviewView";
import { GenerateWorkbenchDialog } from "./GenerateWorkbenchDialog";
import { GeneratedProductsList } from "./GeneratedProductsList";
import { LibraryTree } from "./LibraryTree";
import { WorkbenchFrame } from "./WorkbenchFrame";
import { kindIcon, kindFromPath } from "../lib/library-view";
import { loadGeneratedProducts, type GeneratedProductGroup } from "../lib/generated-products";

const EMPTY_STATE: LibraryStateDto = { roots: [], recentPaths: [], favoritePaths: [] };

type LibrarySection = "recent" | "products" | "materials";

function sectionIcon(section: LibrarySection): string {
	switch (section) {
		case "recent":
			return "icon-[solar--history-linear]";
		case "products":
			return "icon-[solar--widget-5-linear]";
		case "materials":
			return "icon-[solar--folder-with-files-linear]";
	}
}

/** 本地资料库主页：目录树 + 搜索 + 多格式预览 + 工作台 + CSV 编辑。 */
export function LibraryPage(): JSX.Element {
	const { t } = useTranslation("common");
	const [state, setState] = useState<LibraryStateDto>(EMPTY_STATE);
	const [section, setSection] = useState<LibrarySection>("materials");
	const [selected, setSelected] = useState<LibraryNodeDto | null>(null);
	const [session, setSession] = useState<LibraryWorkbenchSessionDto | null>(null);
	const [query, setQuery] = useState("");
	const [hits, setHits] = useState<LibrarySearchHitDto[]>([]);
	const [selectedForGenerate, setSelectedForGenerate] = useState<LibraryNodeDto[]>([]);
	const [generateOpen, setGenerateOpen] = useState(false);
	const [refreshToken, setRefreshToken] = useState(0);
	const [error, setError] = useState("");
	const [productGroups, setProductGroups] = useState<GeneratedProductGroup[]>([]);
	const [productsLoading, setProductsLoading] = useState(false);
	const [materialsMenuOpen, setMaterialsMenuOpen] = useState(false);
	const [materialsRootMenuOpen, setMaterialsRootMenuOpen] = useState(false);
	const [newFolderOpen, setNewFolderOpen] = useState(false);
	const [newFolderName, setNewFolderName] = useState("");
	const [newFolderError, setNewFolderError] = useState("");
	const [newFolderBusy, setNewFolderBusy] = useState(false);

	const reloadState = useCallback((): void => {
		void window.astravia.library
			.state()
			.then(setState)
			.catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
	}, []);

	const reloadProducts = useCallback(async (): Promise<void> => {
		setProductsLoading(true);
		try {
			setProductGroups(await loadGeneratedProducts());
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setProductsLoading(false);
		}
	}, []);

	useEffect(() => {
		reloadState();
		void reloadProducts();
		return window.astravia.library.onChanged(() => {
			reloadState();
			setRefreshToken((token) => token + 1);
		});
	}, [reloadProducts, reloadState]);

	// 历史对话生成文件通常发生在会话目录中；会话列表变化时同步刷新“本地产物”。
	useEffect(() => {
		return window.astravia.session.onSessionsChanged(() => {
			reloadState();
			void reloadProducts();
			setRefreshToken((token) => token + 1);
		});
	}, [reloadProducts, reloadState]);

	useEffect(() => {
		if (!query.trim()) {
			setHits([]);
			return;
		}
		let alive = true;
		const timer = setTimeout(() => {
			void window.astravia.library
				.search(query)
				.then((result) => {
					if (alive) setHits(result);
				})
				.catch((reason: unknown) => {
					if (alive) setError(reason instanceof Error ? reason.message : String(reason));
				});
		}, 250);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [query]);

	useEffect(() => {
		return () => {
			if (session) void window.astravia.library.closeWorkbench(session.token);
		};
	}, [session]);

	const select = async (node: LibraryNodeDto): Promise<void> => {
		setSelected(node);
		setError("");
		try {
			// 产品文件来自历史会话项目，不一定属于已配置的“我的资料”目录；
			// 先让主进程刷新一次会话项目根，随后 recordOpen/openWorkbench 才能通过路径校验。
			if (section === "products") await window.astravia.library.state();
			await window.astravia.library.recordOpen(node.path);
			if (session) {
				await window.astravia.library.closeWorkbench(session.token);
				setSession(null);
			}
			if (node.kind === "html" && !node.missing) {
				setSession(await window.astravia.library.openWorkbench(node.path));
			}
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		}
	};

	const closeSelection = (): void => {
		setSelected(null);
		setError("");
		if (session) {
			void window.astravia.library.closeWorkbench(session.token);
			setSession(null);
		}
	};

	const changeSection = (next: LibrarySection): void => {
		setSection(next);
		setSelected(null);
		setMaterialsMenuOpen(false);
		setMaterialsRootMenuOpen(false);
		if (session) {
			void window.astravia.library.closeWorkbench(session.token);
			setSession(null);
		}
	};

	const onHit = (hit: LibrarySearchHitDto): void => {
		void select({
			id: `${hit.rootId}/${hit.path}`,
			rootId: hit.rootId,
			path: hit.path,
			name: hit.name,
			type: "file",
			kind: hit.kind,
		});
	};

	const materialsRoot = state.roots.find((root) => root.id === state.myMaterialsRootId) ?? state.roots[0];
	const materialsRoots = useMemo(() => (materialsRoot ? [materialsRoot] : []), [materialsRoot]);

	const chooseMaterialsFolder = (): void => {
		setMaterialsMenuOpen(false);
		setMaterialsRootMenuOpen(false);
		void window.astravia.library.pickRoot().then(() => {
			reloadState();
			setRefreshToken((token) => token + 1);
		});
	};

	const openNewFolderDialog = (): void => {
		setMaterialsMenuOpen(false);
		if (!materialsRoot) {
			chooseMaterialsFolder();
			return;
		}
		setNewFolderName("");
		setNewFolderError("");
		setNewFolderOpen(true);
	};

	const createMaterialsFolder = (): void => {
		if (!materialsRoot) return;
		const trimmed = newFolderName.trim();
		if (!trimmed) {
			setNewFolderError(t("library.newFolderPrompt"));
			return;
		}
		if (trimmed === "." || trimmed === ".." || /[\\/]/.test(trimmed)) {
			setNewFolderError(t("library.invalidFolderName"));
			return;
		}
		setNewFolderBusy(true);
		void window.astravia.library
			.createDirectory(materialsRoot.id, trimmed)
			.then(() => {
				setNewFolderOpen(false);
				setNewFolderName("");
				reloadState();
				setRefreshToken((token) => token + 1);
			})
			.catch((reason: unknown) => setNewFolderError(reason instanceof Error ? reason.message : String(reason)))
			.finally(() => setNewFolderBusy(false));
	};

	return (
		<div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
			<div className="flex min-h-0 flex-1">
				{!selected ? <aside className="flex w-48 shrink-0 flex-col border-r bg-muted/20 p-2">
					<div className="px-2 pb-2 text-xs font-semibold text-muted-foreground">{t("library.sections")}</div>
					{([
						["recent", "library.recent"],
						["products", "library.products"],
						["materials", "library.myMaterials"],
					] as const).map(([value, label]) => (
						<button
							key={value}
							className={`flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${section === value ? "bg-accent font-medium text-accent-foreground" : "hover:bg-accent/60"}`}
							onClick={() => changeSection(value)}
						>
							<span className={`${sectionIcon(value)} text-base`} />
							<span>{t(label)}</span>
						</button>
					))}
					{section === "materials" ? (
						<>
							<div className="mt-3 flex min-h-0 flex-1 flex-col border-t pt-3">
								<div className="relative flex items-center gap-2 px-2 pb-2">
									<span className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground" title={materialsRoot?.path}>
										{t("library.myMaterials")}
									</span>
									{materialsRoot ? (
										<div className="relative">
											<button
												type="button"
												className="flex h-7 w-7 items-center justify-center rounded-md text-lg text-muted-foreground hover:bg-accent hover:text-foreground"
												title={t("library.newFolder")}
												onClick={() => setMaterialsMenuOpen((open) => !open)}
											>
												<span className="icon-[solar--add-square-linear] h-4 w-4" />
											</button>
											{materialsMenuOpen ? (
												<div className="absolute right-0 top-8 z-50 w-36 rounded-md border bg-popover p-1 text-sm shadow-lg">
													<button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent" onClick={openNewFolderDialog}>
														<span className="icon-[solar--add-folder-linear] h-4 w-4" />
														{t("library.newFolder")}
													</button>
												</div>
											) : null}
										</div>
									) : null}
								</div>
							{materialsRoot ? (
								<LibraryTree
									roots={materialsRoots}
									recentPaths={[]}
									favoritePaths={state.favoritePaths}
									selectedPath={null}
									refreshToken={refreshToken}
									hideSectionHeader
									hideRootRow
									showRecent={false}
									onSelect={(node) => void select(node)}
									onChanged={reloadState}
									onRefresh={() => setRefreshToken((token) => token + 1)}
								/>
							) : (
								<button className="rounded px-2 py-2 text-left text-sm text-muted-foreground hover:bg-accent/60" onClick={chooseMaterialsFolder}>
									{t("library.setMaterialsFolder")}
								</button>
							)}
							</div>
							<div className="mt-auto flex items-start gap-1 border-t px-2 pt-3 text-[11px] leading-relaxed text-muted-foreground">
								<span className="min-w-0 flex-1 break-all" title={materialsRoot?.path}>
									{materialsRoot?.path ?? t("library.materialsFolderUnset")}
								</span>
								{materialsRoot ? (
									<div className="relative shrink-0">
										<button
											type="button"
											className="flex h-6 w-7 items-center justify-center rounded text-base text-muted-foreground hover:bg-accent hover:text-foreground"
											title={t("library.switchMaterialsFolder")}
											onClick={() => setMaterialsRootMenuOpen((open) => !open)}
										>
											⋯
										</button>
										{materialsRootMenuOpen ? (
											<div className="absolute bottom-7 right-0 z-50 w-44 rounded-md border bg-popover p-1 text-sm shadow-lg">
												<button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent" onClick={chooseMaterialsFolder}>
													<span className="icon-[solar--folder-open-linear] h-4 w-4" />
													{t("library.switchMaterialsFolder")}
												</button>
											</div>
										) : null}
									</div>
								) : null}
							</div>
						</>
					) : null}
				</aside> : null}
				{!selected && section === "recent" ? <aside className="w-80 shrink-0 overflow-hidden border-r">
					{query.trim() ? (
						<div className="h-full overflow-auto p-2">
							<div className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
								{t("library.searchResults", { count: hits.length })}
							</div>
							{hits.map((hit) => (
								<button
									key={hit.path}
									className="block w-full rounded px-2 py-2 text-left hover:bg-accent/60"
									onClick={() => onHit(hit)}
								>
									<div className="truncate text-sm">{hit.name}</div>
									<div className="truncate text-[11px] text-muted-foreground">
										{hit.parentPath || "/"}
										{hit.workbenchName ? ` · ${hit.workbenchName}` : ""}
									</div>
									{hit.snippet ? (
										<div className="truncate text-[11px] text-muted-foreground">{hit.snippet}</div>
									) : null}
								</button>
							))}
						</div>
					) : section === "recent" ? (
						<div className="h-full overflow-auto p-2">
							<div className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">{t("library.recent")}</div>
							{state.recentPaths.length === 0 ? (
								<div className="px-2 py-8 text-center text-xs text-muted-foreground">{t("library.noRecent")}</div>
							) : (
								state.recentPaths.map((path) => {
									const root = state.roots.find((entry) => path === entry.path || path.startsWith(`${entry.path}/`) || path.startsWith(`${entry.path}\\`));
									const node: LibraryNodeDto = {
										id: `recent/${path}`,
										rootId: root?.id ?? "",
										path,
										name: path.split(/[\\/]/).pop() ?? path,
										type: "file",
										kind: kindFromPath(path),
									};
									return (
										<button key={path} className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-accent/60" onClick={() => void select(node)}>
											<span className={kindIcon(node.kind, node.type)} />
											<span className="min-w-0 flex-1 truncate">{node.name}</span>
										</button>
									);
								})
							)}
						</div>
					) : null}
					</aside> : null}
				<main className="min-w-0 flex-1 overflow-hidden">
					{error ? (
						<div className="m-4 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>
					) : null}
					{selected ? (
						<div className="flex h-full min-h-0 flex-col">
							<div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
								<Button size="sm" variant="ghost" onClick={closeSelection}>
									<span className="icon-[solar--arrow-left-linear] h-4 w-4" />
									{t("library.backToLibrary")}
								</Button>
								<span className="min-w-0 flex-1 truncate text-sm font-medium">{selected.name}</span>
							</div>
							<div className="min-h-0 flex-1 overflow-hidden">
								{session ? (
									<div className="h-full min-h-0">
										<WorkbenchFrame session={session} />
									</div>
								) : selected.kind === "csv" && !selected.missing ? (
									<CsvTableEditor path={selected.path} />
								) : (
									<div className="h-full min-h-0">
										<FilePreviewView
											ctx={
												{
													items: [{ name: selected.name, path: selected.path }],
													index: 0,
												} satisfies FilePreviewContext
											}
											onClose={closeSelection}
											canPrev={false}
											canNext={false}
										/>
									</div>
								)}
							</div>
						</div>
					) : section === "products" ? (
						<GeneratedProductsList
							groups={productGroups}
							favoritePaths={state.favoritePaths}
							selectedPath={null}
							loading={productsLoading}
							onSelect={(node) => void select(node)}
							onFavorite={(path) => {
								void window.astravia.library.toggleFavorite(path).then(reloadState).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
							}}
						/>
					) : section === "recent" && !selected ? (
						<div className="h-full overflow-auto p-8">
							<div className="mb-6 flex items-start justify-between">
								<div>
									<h2 className="text-xl font-semibold">{t("library.recent")}</h2>
									<p className="mt-1 text-sm text-muted-foreground">{t("library.recentPageHint")}</p>
								</div>
								<span className="icon-[solar--history-linear] text-3xl text-muted-foreground" />
							</div>
							{state.recentPaths.length === 0 ? (
								<div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{t("library.noRecent")}</div>
							) : (
								<div className="grid max-w-3xl gap-2 sm:grid-cols-2">
									{state.recentPaths.map((path) => {
										const root = state.roots.find((entry) => path === entry.path || path.startsWith(`${entry.path}/`) || path.startsWith(`${entry.path}\\`));
										const node: LibraryNodeDto = {
											id: `recent/${path}`,
											rootId: root?.id ?? "",
											path,
											name: path.split(/[\\/]/).pop() ?? path,
											type: "file",
											kind: kindFromPath(path),
										};
										return (
											<button key={path} className="flex items-center gap-3 rounded-lg border p-4 text-left hover:bg-accent/60" onClick={() => void select(node)}>
												<span className={`${kindIcon(node.kind, node.type)} text-xl`} />
												<span className="min-w-0">
													<span className="block truncate text-sm font-medium">{node.name}</span>
													<span className="mt-1 block truncate text-xs text-muted-foreground">{path}</span>
												</span>
											</button>
										);
									})}
								</div>
							)}
						</div>
					) : query.trim() ? (
						<div className="h-full overflow-auto p-6">
							<div className="mb-3 text-sm font-semibold">{t("library.searchResults", { count: hits.length })}</div>
							<div className="space-y-1">
								{hits.map((hit) => (
									<button key={`${hit.rootId}/${hit.path}`} className="flex w-full items-start gap-3 rounded-md px-3 py-2 text-left hover:bg-accent/60" onClick={() => onHit(hit)}>
										<span className={`${kindIcon(hit.kind, "file")} mt-0.5 text-base`} />
										<span className="min-w-0">
											<span className="block truncate text-sm">{hit.name}</span>
											<span className="block truncate text-xs text-muted-foreground">{hit.parentPath || "/"}{hit.snippet ? ` · ${hit.snippet}` : ""}</span>
										</span>
									</button>
								))}
							</div>
						</div>
					) : (
						<div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
							<span className="icon-[solar--folder-with-files-linear] text-4xl" />
							<p className="text-sm">{materialsRoot ? t("library.emptyHint") : t("library.setupMaterialsHint")}</p>
							{!materialsRoot ? (
								<Button
									size="sm"
									onClick={() =>
										void window.astravia.library.pickRoot().then(() => {
											reloadState();
											setRefreshToken((token) => token + 1);
										})
								}
								>
									{t("library.setMaterialsFolder")}
								</Button>
							) : null}
						</div>
					)}
				</main>
			</div>
			<GenerateWorkbenchDialog
				roots={materialsRoots as LibraryRootDto[]}
				selected={selectedForGenerate}
				defaultOpen={generateOpen}
				onClose={() => setGenerateOpen(false)}
			/>
			{newFolderOpen ? (
				<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
					<div className="w-full max-w-sm space-y-4 rounded-lg border bg-background p-5 shadow-xl">
						<div>
							<h2 className="text-lg font-semibold">{t("library.newFolder")}</h2>
							<p className="mt-1 text-sm text-muted-foreground">{t("library.newFolderPrompt")}</p>
						</div>
						<Input
							autoFocus
							value={newFolderName}
							onChange={(event) => {
								setNewFolderName(event.target.value);
								setNewFolderError("");
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter") createMaterialsFolder();
								if (event.key === "Escape" && !newFolderBusy) setNewFolderOpen(false);
							}}
						/>
						{newFolderError ? <div className="text-xs text-destructive">{newFolderError}</div> : null}
						<div className="flex justify-end gap-2">
							<Button variant="ghost" onClick={() => setNewFolderOpen(false)} disabled={newFolderBusy}>
								{t("library.cancel")}
							</Button>
							<Button onClick={createMaterialsFolder} disabled={newFolderBusy}>
								{t("library.newFolder")}
							</Button>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
