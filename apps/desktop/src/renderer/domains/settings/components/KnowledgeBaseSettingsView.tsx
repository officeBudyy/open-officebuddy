import { KnowledgeHowItWorksDialog } from "@shared/components/KnowledgeHowItWorksDialog";
import { ModelSelect } from "@shared/components/ModelSelect";
import { Button } from "@shared/components/ui/button";
import { Switch } from "@astravia-org/ui";
import { cn } from "@shared/lib/utils";
import { useMemo, useState } from "react";
import { SettingsAiAssist } from "../ai-assist";
import { SETTINGS_SECTION } from "../registry";
import { MotionSelect, SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";
import type { KnowledgeBaseSettingsModel } from "./useKnowledgeBaseSettingsModel";

export function KnowledgeBaseSettingsView({ model }: { model: KnowledgeBaseSettingsModel }): JSX.Element {
	const [howItWorksOpen, setHowItWorksOpen] = useState(false);
	const btnClass =
		"inline-flex items-center gap-1.5 rounded-md border border-input bg-secondary px-2.5 py-1 text-[12px] text-foreground transition-colors hover:bg-accent disabled:opacity-50";

	const intervalOptions = useMemo(
		() => [
			...model.intervalOptions.map((minutes) => ({
				value: String(minutes),
				label: model.labels.everyNMinutes(minutes),
			})),
			{ value: String(model.neverInterval), label: model.labels.never },
		],
		[model.intervalOptions, model.labels, model.neverInterval],
	);
	const concurrencyOptions = useMemo(
		() =>
			model.agentConcurrencyOptions.map((count) => ({
				value: String(count),
				label: model.labels.parallelN(count),
			})),
		[model.agentConcurrencyOptions, model.labels],
	);

	const stats = model.indexStats;
	const indexDescription = !stats
		? model.labels.indexStatusDesc
		: stats.available
			? model.labels.indexSummary(stats.documents, stats.blocks, stats.vectors, stats.pendingJobs, stats.failedJobs, stats.errors)
			: model.labels.indexFallback(stats.reason ?? "unknown", stats.reasonKind);
	// 向量覆盖率：embedding 已启用但历史块未回填时提示用户补齐。
	const backfillDescription =
		stats?.available && stats.vector && stats.missingVectors > 0
			? model.labels.indexBackfillPending(stats.missingVectors, Math.round(stats.vectorCoverage * 100))
			: model.labels.indexBackfillUpToDate;

	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<div className="mb-6 flex flex-wrap items-center justify-between gap-3">
				<h1 className="text-[20px] font-bold text-foreground">{model.labels.title}</h1>
				<div className="flex flex-wrap items-center gap-2">
					<SettingsAiAssist tabId="knowledge" />
					<button
						type="button"
						onClick={() => setHowItWorksOpen(true)}
						className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<span className="icon-[mdi--lightbulb-on-outline] h-4 w-4" />
						<span>{model.labels.howItWorks}</span>
					</button>
				</div>
			</div>

			<SettingSection
				title={model.labels.sections.processing}
				section={SETTINGS_SECTION["knowledge-processing"]}
				description={model.labels.howItWorksDescription}
			>
				<SettingRow title={model.labels.enable} description={model.labels.enableDescription}>
					<Switch checked={model.enabled} onCheckedChange={model.actions.toggle} />
				</SettingRow>
				<SettingRow title={model.labels.interval} description={model.labels.intervalDescription}>
					<MotionSelect
						value={String(model.interval)}
						onValueChange={model.actions.changeInterval}
						options={intervalOptions}
						disabled={!model.enabled}
						triggerClassName="min-w-[120px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.parallel} description={model.labels.parallelDescription}>
					<MotionSelect
						value={String(model.agentConcurrency)}
						onValueChange={model.actions.changeAgentConcurrency}
						options={concurrencyOptions}
						disabled={!model.enabled}
						triggerClassName="min-w-[120px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.model} description={model.labels.modelDescription} border={false}>
					{/* 不用 flex-wrap + basis-full：会把右侧撑满整行，左侧标题被压成单字竖列 */}
					<div className="flex flex-col items-end gap-1.5">
						<div className="flex items-center gap-2">
							<ModelSelect
								value={model.modelKey || null}
								onChange={(key) => model.actions.changeModel(key ?? "")}
								disabled={!model.enabled}
								placeholder={model.labels.selectModel}
								triggerClassName={cn(
									"h-8 w-[220px] max-w-full rounded-lg border-border bg-card px-2.5 text-[12px] font-medium hover:bg-accent data-[state=open]:bg-accent",
									model.enabled && !model.modelKey && "border-amber-500/50",
								)}
								reasoning={{ value: model.reasoningLevel || undefined, onChange: model.actions.changeReasoning }}
							/>
							<button
								type="button"
								onClick={() => void model.actions.probe()}
								disabled={!model.enabled || model.probing || !model.modelKey}
								className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-secondary px-2.5 py-1 text-[12px] text-foreground transition-colors hover:bg-accent disabled:opacity-50"
							>
								<span>{model.labels.testConnect}</span>
								{model.probing ? (
									<span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />
								) : model.probeResult?.ok ? (
									<span className="icon-[mdi--check] h-3.5 w-3.5 text-green-600 dark:text-green-400" />
								) : model.probeResult && !model.probeResult.ok ? (
									<span className="icon-[mdi--close] h-3.5 w-3.5 text-red-500" />
								) : null}
							</button>
						</div>
						{model.enabled && !model.modelKey && (
							<span className="flex max-w-full items-center gap-1 text-[11px] text-amber-500">
								<span className="icon-[mdi--alert-circle-outline] h-3.5 w-3.5 shrink-0" />
								<span className="truncate">{model.labels.noModelSelected}</span>
							</span>
						)}
					</div>
				</SettingRow>
			</SettingSection>

			<SettingSection
				title={model.labels.embeddingTitle}
				section={SETTINGS_SECTION["knowledge-actions"]}
				description={model.labels.embeddingStatus(model.indexStats?.embedding?.reason)}
			>
				<SettingRow title={model.labels.embeddingEnable} description={model.labels.embeddingPrivacy}>
					<Switch
						checked={model.embedding.enabled}
						onCheckedChange={(checked) => model.actions.changeEmbedding({ enabled: checked })}
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingPrivacyConfirm}>
					<Switch
						checked={model.embedding.privacyConfirmed}
						disabled={!model.embedding.enabled}
						onCheckedChange={(checked) => model.actions.changeEmbedding({ privacyConfirmed: checked })}
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingEndpoint}>
					<input
						type="text"
						value={model.embedding.endpoint}
						disabled={!model.embedding.enabled}
						placeholder="https://example.com/v1/embeddings"
						onChange={(event) => model.actions.changeEmbedding({ endpoint: event.target.value })}
						className="h-8 w-[280px] max-w-full rounded-lg border border-border bg-card px-2.5 text-[12px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingApiKey}>
					<input
						type="password"
						autoComplete="off"
						aria-label={model.labels.embeddingApiKey}
						value={model.embedding.apiKey}
						disabled={!model.embedding.enabled}
						placeholder={model.labels.embeddingApiKeyPlaceholder}
						onChange={(event) => model.actions.changeEmbedding({ apiKey: event.target.value })}
						className="h-8 w-[280px] max-w-full rounded-lg border border-border bg-card px-2.5 text-[12px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingModel}>
					<input
						type="text"
						value={model.embedding.model}
						disabled={!model.embedding.enabled}
						placeholder="text-embedding-3-small"
						onChange={(event) => model.actions.changeEmbedding({ model: event.target.value })}
						className="h-8 w-[220px] max-w-full rounded-lg border border-border bg-card px-2.5 text-[12px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingDimension} border={false}>
					<input
						type="number"
						min={1}
						value={model.embedding.dimension}
						disabled={!model.embedding.enabled}
						onChange={(event) => model.actions.changeEmbedding({ dimension: Number(event.target.value) || 1024 })}
						className="h-8 w-[100px] rounded-lg border border-border bg-card px-2.5 text-[12px]"
					/>
				</SettingRow>
				<SettingRow title={model.labels.embeddingTestConnection} border={false}>
					<div className="flex flex-col items-end gap-1.5">
						<Button
							variant="outline"
							size="sm"
							onClick={() => void model.actions.testEmbeddingConnection()}
							disabled={!model.embedding.enabled || model.embeddingProbing}
							className="text-[12px]"
						>
							<span>{model.embeddingProbing ? model.labels.embeddingTesting : model.labels.embeddingTestConnection}</span>
							{model.embeddingProbing && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
						</Button>
						{model.embeddingProbeResult && (
							<span className={model.embeddingProbeResult.ok ? "text-[11px] text-emerald-400" : "max-w-[280px] text-right text-[11px] text-destructive"}>
								{model.embeddingProbeResult.ok
									? model.labels.embeddingTestOk(model.embeddingProbeResult.dimension)
									: model.labels.embeddingTestFailed(model.embeddingProbeResult.message)}
							</span>
						)}
					</div>
				</SettingRow>
			</SettingSection>

			{model.duplicates.length > 0 && (
				<SettingSection
					title={model.labels.duplicatesTitle}
					section={SETTINGS_SECTION["knowledge-actions"]}
					description={model.labels.duplicatesDescription}
				>
					{model.duplicates.map((candidate) => (
						<SettingRow
							key={`${candidate.documentId}:${candidate.relatedDocumentId}`}
							title={`${candidate.title} / ${candidate.relatedTitle}`}
							description={candidate.decision === "pending" ? candidate.sourcePath : candidate.decision}
						>
							<div className="flex gap-1.5">
								<button type="button" className={btnClass} onClick={() => void model.actions.resolveDuplicate(candidate, "merge")}>
									{model.labels.duplicateMerge}
								</button>
								<button type="button" className={btnClass} onClick={() => void model.actions.resolveDuplicate(candidate, "independent")}>
									{model.labels.duplicateIndependent}
								</button>
								<button type="button" className={btnClass} onClick={() => void model.actions.resolveDuplicate(candidate, "copy")}>
									{model.labels.duplicateCopy}
								</button>
							</div>
						</SettingRow>
					))}
				</SettingSection>
			)}

			<SettingSection
				title={model.labels.sections.actions}
				section={SETTINGS_SECTION["knowledge-actions"]}
				description={model.status ?? undefined}
			>
				<SettingRow title={model.labels.processNow} description={model.labels.processNowDescription}>
					<button
						type="button"
						onClick={() => void model.actions.scan()}
						disabled={!model.enabled || !model.modelKey || model.busy !== null}
						className={btnClass}
					>
						<span>{model.labels.processNowButton}</span>
						{model.busy === "scan" && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
					</button>
				</SettingRow>
				<SettingRow title={model.labels.retryFailed} description={model.labels.retryFailedDescription}>
					<button
						type="button"
						onClick={() => void model.actions.retryFailed()}
						disabled={!model.enabled || !model.modelKey || model.busy !== null}
						className={btnClass}
					>
						<span>{model.labels.retryFailedButton}</span>
						{model.busy === "retry" && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
					</button>
				</SettingRow>
				<SettingRow title={model.labels.records} description={model.labels.recordsDescription}>
					<button type="button" onClick={() => void model.actions.openRecords()} className={btnClass}>
						<span>{model.labels.viewRecords}</span>
					</button>
				</SettingRow>
				<SettingRow title={model.labels.indexStatus} description={indexDescription}>
				<button
					type="button"
					onClick={() => void model.actions.rebuildIndex()}
					disabled={model.busy !== null}
					className={btnClass}
				>
					<span>{model.labels.indexRebuild}</span>
					{model.busy === "index" && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
				</button>
			</SettingRow>
			<SettingRow title={model.labels.indexPath} description={stats?.databasePath ?? model.labels.indexStatusDesc ?? ""}>
				<button
					type="button"
					onClick={() => void model.actions.openIndexFolder()}
					disabled={!stats?.databasePath}
					className={btnClass}
				>
					<span className="icon-[mdi--folder-open-outline] h-3.5 w-3.5" />
					<span>{model.labels.indexOpenFolder}</span>
				</button>
			</SettingRow>
			{model.embedding.enabled && (
				<SettingRow title={model.labels.indexBackfillVectors} description={backfillDescription}>
					<button
						type="button"
						onClick={() => void model.actions.backfillVectors()}
						disabled={model.busy !== null}
						className={btnClass}
					>
						<span>{model.labels.indexBackfillVectors}</span>
						{model.busy === "index" && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
					</button>
				</SettingRow>
			)}
			<SettingRow title={model.labels.indexRetryFailures} description={model.labels.indexStatusDesc}>
				<button
					type="button"
					onClick={() => void model.actions.retryIndexFailures()}
					disabled={model.busy !== null}
					className={btnClass}
				>
					<span>{model.labels.indexRetryFailures}</span>
				</button>
			</SettingRow>
			<SettingRow title={model.labels.indexCleanOrphans} description={model.labels.indexStatusDesc}>
				<button
					type="button"
					onClick={() => void model.actions.cleanupOrphanedIndex()}
					disabled={model.busy !== null}
					className={btnClass}
				>
					<span>{model.labels.indexCleanOrphans}</span>
				</button>
			</SettingRow>
			<SettingRow title={model.labels.indexRestore} description={model.labels.indexBackups(model.indexBackups.length)}>
				<button
					type="button"
					disabled={model.indexBackups.length === 0 || model.busy !== null}
					onClick={() => {
						const newest = model.indexBackups[0];
						if (newest) void model.actions.restoreIndexBackup(newest.name);
					}}
					className={btnClass}
				>
					<span>{model.labels.indexRestoreButton}</span>
				</button>
			</SettingRow>
			{model.indexFailures.length > 0 && (
				<div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
					<p className="text-[12px] font-medium text-amber-600 dark:text-amber-400">
						{model.labels.indexFailures(model.indexFailures.length)}
					</p>
					<p className="mt-0.5 text-[11px] text-muted-foreground">{model.labels.indexFailuresDesc}</p>
					<ul className="mt-2 space-y-1.5">
						{model.indexFailures.map((failure) => (
							<li
								key={`${failure.documentId}:${failure.jobId}`}
								className="flex items-center justify-between gap-2 text-[11px]"
							>
								<span className="min-w-0 truncate text-muted-foreground" title={failure.errorMessage ?? undefined}>
									{failure.createdAt.replace("T", " ").slice(0, 19)} · {failure.documentId} · {failure.errorMessage}
								</span>
								<button
									type="button"
									onClick={() => void model.actions.reindexDocument(failure.documentId)}
									disabled={model.busy !== null}
									className={cn(btnClass, "shrink-0")}
								>
									<span>{model.labels.indexReindexOne}</span>
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
			<SettingRow title={model.labels.clearWiki} description={model.labels.clearWikiDescription} border={false}>
					<button
						type="button"
						onClick={model.actions.clearWiki}
						disabled={model.busy !== null}
						className="inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[12px] text-red-500 transition-colors hover:bg-red-500/20 disabled:opacity-50"
					>
						<span className="icon-[mdi--trash-can-outline] h-3.5 w-3.5" />
						<span>{model.labels.clearWikiButton}</span>
						{model.busy === "clear" && <span className="icon-[mdi--loading] h-3.5 w-3.5 animate-spin" />}
					</button>
				</SettingRow>
			</SettingSection>

			<KnowledgeHowItWorksDialog open={howItWorksOpen} onClose={() => setHowItWorksOpen(false)} />
		</div>
	);
}
