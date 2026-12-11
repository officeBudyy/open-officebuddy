import type { JSX } from "react";
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, cn } from "@astravia-org/ui";

export interface KnowledgeVersionRowView {
	readonly id: string;
	readonly versionNo: number;
	readonly status: string;
	readonly statusLabel: string;
	readonly revisionLabel?: string;
	readonly effectiveFrom?: string;
	readonly effectiveTo?: string;
	/** 该版本是否正在参与 compare（from / to）。 */
	readonly compareSlot?: "from" | "to";
}

export interface KnowledgeVersionRelationView {
	readonly id: string;
	readonly label: string;
	readonly typeLabel: string;
	readonly note?: string;
}

export interface KnowledgeVersionDiffRowView {
	readonly kind: "added" | "removed" | "modified";
	readonly heading: string;
	readonly before?: string;
	readonly after?: string;
}

export interface KnowledgeVersionHistoryDialogViewLabels {
	readonly title: string;
	readonly close: string;
	readonly empty: string;
	readonly notIndexed: string;
	readonly versionColumn: string;
	readonly statusColumn: string;
	readonly effectiveColumn: string;
	readonly actionsColumn: string;
	readonly setCurrent: string;
	readonly restore: string;
	readonly confirm: string;
	readonly revoke: string;
	readonly relationsTitle: string;
	readonly relationsEmpty: string;
	readonly compareTitle: string;
	readonly compareFrom: string;
	readonly compareTo: string;
	readonly compareRun: string;
	readonly compareEmpty: string;
	readonly diffAdded: string;
	readonly diffRemoved: string;
	readonly diffModified: string;
	readonly diffBefore: string;
	readonly diffAfter: string;
	readonly selectTwo: string;
	readonly noRange: string;
}

export interface KnowledgeVersionHistoryDialogViewProps {
	readonly title: string;
	readonly versions: readonly KnowledgeVersionRowView[];
	readonly relations: readonly KnowledgeVersionRelationView[];
	readonly diff: readonly KnowledgeVersionDiffRowView[] | null;
	/** documentId 解析失败时为 true：显示「尚未建立索引」提示。 */
	readonly notIndexed: boolean;
	readonly loading: boolean;
	/** 操作失败摘要（脱敏），非空时在顶部显示。 */
	readonly error?: string;
	/** 选为 compare 起点的版本 id。 */
	readonly fromId: string | null;
	/** 选为 compare 终点的版本 id。 */
	readonly toId: string | null;
	readonly onClose: () => void;
	readonly onSetCurrent: (versionId: string) => void;
	readonly onRestore: (versionId: string) => void;
	readonly onConfirm: (versionId: string) => void;
	readonly onRevoke: (versionId: string) => void;
	readonly onPickCompare: (versionId: string) => void;
	readonly onRunCompare: () => void;
	readonly labels: KnowledgeVersionHistoryDialogViewLabels;
}

const STATUS_STYLE: Record<string, string> = {
	active: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
	superseded: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
	expired: "bg-muted text-muted-foreground",
	revoked: "bg-destructive/15 text-destructive",
	draft: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
	pending_review: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
};

/** 政策版本历史：状态、生效范围、关系链与条款级 compare。 */
export function KnowledgeVersionHistoryDialogView({
	title,
	versions,
	relations,
	diff,
	notIndexed,
	loading,
	error,
	fromId,
	toId,
	onClose,
	onSetCurrent,
	onRestore,
	onConfirm,
	onRevoke,
	onPickCompare,
	onRunCompare,
	labels,
}: KnowledgeVersionHistoryDialogViewProps): JSX.Element {
	const isActive = (status: string) => status === "active";
	const canCompare = fromId !== null && toId !== null && fromId !== toId;

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="flex max-h-[85vh] max-w-[720px] flex-col overflow-hidden">
				<DialogHeader>
					<DialogTitle className="truncate">{title}</DialogTitle>
				</DialogHeader>

				<div className="min-h-0 flex-1 overflow-y-auto py-1">
					{error && (
						<div className="mb-3 flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
							<span className="icon-[mdi--alert-circle-outline] mt-0.5 h-4 w-4 shrink-0" />
							<span className="min-w-0 break-words">{error}</span>
						</div>
					)}
					{loading ? (
						<div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
							<span className="icon-[mdi--loading] h-5 w-5 animate-spin" />
						</div>
					) : notIndexed ? (
						<div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
							<span className="icon-[mdi--database-off] h-9 w-9 text-muted-foreground/50" />
							<p className="text-[13px] text-muted-foreground">{labels.notIndexed}</p>
						</div>
					) : versions.length === 0 ? (
						<div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
							<span className="icon-[mdi--history] h-9 w-9 text-muted-foreground/50" />
							<p className="text-[13px] text-muted-foreground">{labels.empty}</p>
						</div>
					) : (
						<div className="flex flex-col gap-5">
							{/* 版本列表 */}
							<div className="overflow-hidden rounded-lg border border-border/60">
								<table className="w-full table-fixed text-left text-[12px]">
									<thead className="bg-foreground/[0.03] text-muted-foreground">
										<tr>
											<th className="w-24 px-3 py-2 font-medium">{labels.versionColumn}</th>
											<th className="w-28 px-3 py-2 font-medium">{labels.statusColumn}</th>
											<th className="px-3 py-2 font-medium">{labels.effectiveColumn}</th>
											<th className="w-40 px-3 py-2 font-medium">{labels.actionsColumn}</th>
										</tr>
									</thead>
									<tbody>
										{versions.map((version) => (
											<tr
												key={version.id}
												className={cn(
													"border-t border-border/50",
													version.compareSlot && "bg-primary/[0.06]",
												)}
											>
												<td className="px-3 py-2 align-top">
													<button
														type="button"
														onClick={() => onPickCompare(version.id)}
														title={labels.compareTitle}
														className={cn(
															"inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-primary/10",
															version.compareSlot === "from" && "bg-sky-500/15 text-sky-600 dark:text-sky-400",
															version.compareSlot === "to" && "bg-violet-500/15 text-violet-600 dark:text-violet-400",
														)}
													>
														<span className="icon-[mdi--compare-horizontal] h-3.5 w-3.5" />
														{version.revisionLabel ?? `v${version.versionNo}`}
													</button>
												</td>
												<td className="px-3 py-2 align-top">
													<span
														className={cn(
															"inline-flex rounded px-1.5 py-0.5 text-[11px]",
															STATUS_STYLE[version.status] ?? "bg-muted text-muted-foreground",
														)}
													>
														{version.statusLabel}
													</span>
												</td>
												<td className="px-3 py-2 align-top text-muted-foreground">
													{version.effectiveFrom || version.effectiveTo
														? `${version.effectiveFrom ?? "…"} → ${version.effectiveTo ?? "…"}`
														: labels.noRange}
												</td>
												<td className="px-3 py-2 align-top">
													<div className="flex flex-wrap gap-1">
														{!isActive(version.status) && (
															<button
																type="button"
																onClick={() => onSetCurrent(version.id)}
																className="rounded px-1.5 py-0.5 text-[11px] text-primary hover:bg-primary/10"
															>
																{labels.setCurrent}
															</button>
														)}
														<button
															type="button"
															onClick={() => onRestore(version.id)}
															className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-foreground/5"
														>
															{labels.restore}
														</button>
														{version.status === "draft" && (
															<button
																type="button"
																onClick={() => onConfirm(version.id)}
																className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-foreground/5"
															>
																{labels.confirm}
															</button>
														)}
														{isActive(version.status) && (
															<button
																type="button"
																onClick={() => onRevoke(version.id)}
																className="rounded px-1.5 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
															>
																{labels.revoke}
															</button>
														)}
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>

							{/* 关系链 */}
							<section>
								<h3 className="mb-2 text-[12px] font-semibold text-foreground/90">{labels.relationsTitle}</h3>
								{relations.length === 0 ? (
									<p className="text-[12px] text-muted-foreground/70">{labels.relationsEmpty}</p>
								) : (
									<ul className="flex flex-col gap-1">
										{relations.map((relation) => (
											<li
												key={relation.id}
												className="flex items-center gap-2 rounded-md bg-foreground/[0.03] px-2.5 py-1.5 text-[12px]"
											>
												<span className="icon-[mdi--link-variant] h-4 w-4 shrink-0 text-muted-foreground/60" />
												<span className="truncate text-foreground/85">{relation.label}</span>
												<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
													{relation.typeLabel}
												</span>
												{relation.note && (
													<span className="truncate text-[11px] text-muted-foreground/60">
														{relation.note}
													</span>
												)}
											</li>
										))}
									</ul>
								)}
							</section>

							{/* 版本比较 */}
							<section>
								<div className="mb-2 flex items-center gap-2">
									<h3 className="text-[12px] font-semibold text-foreground/90">{labels.compareTitle}</h3>
									<span className="text-[11px] text-muted-foreground/60">
										{canCompare
											? `${labels.compareFrom}: ${fromId} · ${labels.compareTo}: ${toId}`
											: labels.selectTwo}
									</span>
									<Button variant="ghost" size="sm" disabled={!canCompare} onClick={onRunCompare}>
										{labels.compareRun}
									</Button>
								</div>
								{diff && (
									<div className="overflow-hidden rounded-lg border border-border/60">
										{diff.length === 0 ? (
											<p className="px-3 py-3 text-[12px] text-muted-foreground">{labels.compareEmpty}</p>
										) : (
											<div className="divide-y divide-border/50">
												{diff.map((row, index) => (
													<div key={`${row.kind}-${row.heading}-${index}`} className="px-3 py-2">
														<div className="mb-1 flex items-center gap-2">
															<span
																className={cn(
																	"rounded px-1.5 py-0.5 text-[10px]",
																	row.kind === "added" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
																	row.kind === "removed" && "bg-destructive/15 text-destructive",
																	row.kind === "modified" && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
																)}
															>
																{row.kind === "added"
																	? labels.diffAdded
																	: row.kind === "removed"
																		? labels.diffRemoved
																		: labels.diffModified}
															</span>
															<span className="truncate text-[12px] font-medium text-foreground/85">
																{row.heading}
															</span>
														</div>
														{row.before !== undefined && (
															<p className="whitespace-pre-wrap text-[11px] leading-4 text-muted-foreground/70">
																{labels.diffBefore}: {row.before}
															</p>
														)}
														{row.after !== undefined && (
															<p className="whitespace-pre-wrap text-[11px] leading-4 text-muted-foreground/70">
																{labels.diffAfter}: {row.after}
															</p>
														)}
													</div>
												))}
											</div>
										)}
									</div>
								)}
							</section>
						</div>
					)}
				</div>

				<DialogFooter className="shrink-0">
					<Button variant="ghost" onClick={onClose}>
						{labels.close}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
