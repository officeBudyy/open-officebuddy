import type {
	KnowledgeDuplicateCandidateDto,
	KnowledgeEmbeddingTestResult,
	KnowledgeIndexFailureDto,
	KnowledgeIndexStatsDto,
} from "@preload/api-types/knowledge";
import {
	activityPanelOpenAtom,
	confirmDialogAtom,
	knowledgeBaseEnabledAtom,
	knowledgeRetrievalActiveAtom,
	type SessionInfo,
} from "@shared/store/atoms";
import { useNavigate } from "@tanstack/react-router";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";

export type KnowledgeBusyState = "scan" | "clear" | "retry" | "index" | null;

export interface EmbeddingSettings {
	enabled: boolean;
	provider: "http";
	model: string;
	endpoint: string;
	apiKey: string;
	dimension: number;
	privacyConfirmed: boolean;
}

export interface KnowledgeProbeResult {
	msg: string;
	ok: boolean;
}

export interface KnowledgeBaseSettingsModel {
	actions: {
		changeEmbedding: (patch: Partial<EmbeddingSettings>) => void;
		changeAgentConcurrency: (value: string) => void;
		changeInterval: (value: string) => void;
		changeModel: (value: string) => void;
		changeReasoning: (level: string) => void;
		clearWiki: () => void;
		openRecords: () => Promise<void>;
		probe: () => Promise<void>;
		rebuildIndex: () => Promise<void>;
		backfillVectors: () => Promise<void>;
		reindexDocument: (documentId: string) => Promise<void>;
		openIndexFolder: () => Promise<void>;
		testEmbeddingConnection: () => Promise<void>;
		retryIndexFailures: () => Promise<void>;
		cleanupOrphanedIndex: () => Promise<void>;
		retryFailed: () => Promise<void>;
		resolveDuplicate: (
			candidate: KnowledgeDuplicateCandidateDto,
			resolution: "merge" | "independent" | "copy",
		) => Promise<void>;
		restoreIndexBackup: (name: string) => Promise<void>;
		scan: () => Promise<void>;
		toggle: (checked: boolean) => void;
	};
	agentConcurrency: number;
	agentConcurrencyOptions: number[];
	busy: KnowledgeBusyState;
	duplicates: KnowledgeDuplicateCandidateDto[];
	indexBackups: Array<{ name: string; bytes: number; createdAt: string }>;
	indexFailures: KnowledgeIndexFailureDto[];

	embedding: EmbeddingSettings;
	embeddingProbeResult: KnowledgeEmbeddingTestResult | null;
	embeddingProbing: boolean;
	enabled: boolean;
	interval: number;
	indexStats: KnowledgeIndexStatsDto | null;
	intervalOptions: number[];
	labels: KnowledgeBaseSettingsLabels;
	modelKey: string;
	neverInterval: number;
	probeResult: KnowledgeProbeResult | null;
	probing: boolean;
	reasoningLevel: string;
	status: string | null;
}

interface KnowledgeBaseSettingsLabels {
	duplicatesTitle: string;
	duplicatesDescription: string;
	duplicateMerge: string;
	duplicateIndependent: string;
	duplicateCopy: string;
	embeddingDimension: string;
	embeddingApiKey: string;
	embeddingApiKeyPlaceholder: string;
	embeddingTestConnection: string;
	embeddingTesting: string;
	embeddingTestOk: (dimension?: number) => string;
	embeddingTestFailed: (message: string) => string;
	embeddingEnable: string;
	embeddingEndpoint: string;
	embeddingModel: string;
	embeddingPrivacy: string;
	embeddingPrivacyConfirm: string;
	embeddingStatus: (reason?: string) => string;
	embeddingTitle: string;
	clearWiki: string;
	clearWikiButton: string;
	clearWikiDescription: string;
	enable: string;
	enableDescription: string;
	everyNMinutes: (minutes: number) => string;
	howItWorks: string;
	howItWorksDescription: string;
	indexFailed: (msg: string) => string;
	indexFallback: (reason: string, reasonKind?: string) => string;
	indexRebuild: string;
	indexRebuilt: (documents: number, blocks: number) => string;
	indexRebuilding: string;
	indexBackfillVectors: string;
	indexBackfillPending: (missing: number, percent: number) => string;
	indexBackfillUpToDate: string;
	indexBackfillRunning: string;
	indexRetryFailures: string;
	indexRetryResult: (attempted: number, succeeded: number, failed: number) => string;
	indexCleanOrphans: string;
	indexCleanResult: (blocks: number, ftsRows: number) => string;
	indexRestore: string;
	indexRestoreButton: string;
	indexBackups: (count: number) => string;
	indexFailures: (count: number) => string;
	indexFailuresDesc: string;
	indexReindexOne: string;
	indexReindexOneDone: string;
	indexPath: string;
	indexOpenFolder: string;
	indexStatus: string;
	indexStatusDesc: string;
	indexSummary: (
		documents: number,
		blocks: number,
		vectors: number,
		pendingJobs: number,
		failedJobs: number,
		errors: number,
	) => string;
	interval: string;
	intervalDescription: string;
	model: string;
	modelDescription: string;
	never: string;
	noModelSelected: string;
	parallel: string;
	parallelDescription: string;
	parallelN: (count: number) => string;
	processNow: string;
	processNowButton: string;
	processNowDescription: string;
	records: string;
	recordsDescription: string;
	retryFailed: string;
	retryFailedButton: string;
	retryFailedDescription: string;
	sections: {
		actions: string;
		processing: string;
	};
	selectModel: string;
	testConnect: string;
	title: string;
	viewRecords: string;
}

const POLL_INTERVALS = [3, 5, 10, 30];
const NEVER_INTERVAL = 0;
const AGENT_CONCURRENCY_OPTIONS = [1, 2, 3, 4, 6, 8];

export function useKnowledgeBaseSettingsModel(): KnowledgeBaseSettingsModel {
	const { t } = useTranslation("settings");
	const navigate = useNavigate();
	const setKnowledgeBaseEnabled = useSetAtom(knowledgeBaseEnabledAtom);
	const setKnowledgeRetrievalActive = useSetAtom(knowledgeRetrievalActiveAtom);
	const setActivityPanelOpen = useSetAtom(activityPanelOpenAtom);
	const confirm = useSetAtom(confirmDialogAtom);
	const [enabled, setEnabled] = useState(true);
	const [embedding, setEmbedding] = useState<EmbeddingSettings>({
		enabled: false,
		provider: "http",
		model: "",
		endpoint: "",
		apiKey: "",
		dimension: 1024,
		privacyConfirmed: false,
	});
	const [interval, setIntervalMinutes] = useState(5);
	const [agentConcurrency, setAgentConcurrency] = useState(3);
	const [modelKey, setModelKey] = useState<string>("");
	const [reasoningLevel, setReasoningLevel] = useState<string>("");
	const [busy, setBusy] = useState<KnowledgeBusyState>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [probing, setProbing] = useState(false);
	const [embeddingProbing, setEmbeddingProbing] = useState(false);
	const [embeddingProbeResult, setEmbeddingProbeResult] = useState<KnowledgeEmbeddingTestResult | null>(null);
	const [probeResult, setProbeResult] = useState<KnowledgeProbeResult | null>(null);
	const [indexStats, setIndexStats] = useState<KnowledgeIndexStatsDto | null>(null);
	const [duplicates, setDuplicates] = useState<KnowledgeDuplicateCandidateDto[]>([]);
	const [indexBackups, setIndexBackups] = useState<Array<{ name: string; bytes: number; createdAt: string }>>([]);
	const [indexFailures, setIndexFailures] = useState<KnowledgeIndexFailureDto[]>([]);

	const loadDuplicates = useCallback(async () => {
		try {
			setDuplicates(await window.astravia.knowledge.listDuplicates());
		} catch {
			setDuplicates([]);
		}
	}, []);

	const loadIndexBackups = useCallback(async () => {
		try {
			setIndexBackups(await window.astravia.knowledge.listIndexBackups());
		} catch {
			setIndexBackups([]);
		}
	}, []);

	const loadIndexFailures = useCallback(async () => {
		try {
			setIndexFailures(await window.astravia.knowledge.listIndexFailures());
		} catch {
			setIndexFailures([]);
		}
	}, []);

	const loadIndexStats = useCallback(async () => {
		try {
			setIndexStats(await window.astravia.knowledge.indexStats());
		} catch {
			setIndexStats(null);
		}
	}, []);

	useEffect(() => {
		void loadIndexStats();
		void loadDuplicates();
		void loadIndexBackups();
		void loadIndexFailures();
		return window.astravia.knowledge.onStatusesChanged(() => {
			void loadIndexStats();
			void loadDuplicates();
			void loadIndexBackups();
			void loadIndexFailures();
		});
	}, [loadIndexStats, loadDuplicates, loadIndexBackups, loadIndexFailures]);

	useEffect(() => {
		void window.astravia.config.get().then((config) => {
			const kb = config.knowledgeBase;
			setEnabled(kb?.enabled === true);
			setIntervalMinutes(kb?.pollIntervalMinutes ?? 5);
			setAgentConcurrency(kb?.agentConcurrency ?? 3);
			setModelKey(kb?.processingModelKey ?? "");
			setReasoningLevel(kb?.processingModelReasoningLevel ?? "");
			const emb = kb?.embedding;
			setEmbedding({
				enabled: emb?.enabled === true,
				provider: "http",
				model: emb?.model ?? "",
				endpoint: emb?.endpoint ?? "",
				apiKey: emb?.apiKey ?? "",
				dimension: emb?.dimension ?? 1024,
				privacyConfirmed: emb?.privacyConfirmed === true,
			});
		});
	}, []);

	const persist = useCallback(
		async (patch: {
			agentConcurrency?: number;
			enabled?: boolean;
			pollIntervalMinutes?: number;
			processingModelKey?: string;
			processingModelReasoningLevel?: string;
			embedding?: EmbeddingSettings;
		}) => {
			await window.astravia.config.set({ knowledgeBase: patch });
			await window.astravia.knowledge.reload();
		},
		[],
	);

	const handleEmbeddingChange = useCallback(
		(patch: Partial<EmbeddingSettings>) => {
			const next = { ...embedding, ...patch };
			setEmbedding(next);
			setEmbeddingProbeResult(null);
			void persist({ embedding: next });
			recordSettingsUsage({ tab: "knowledge", action: "updated", target: "embedding" });
		},
		[embedding, persist],
	);

	const handleRestoreIndexBackup = useCallback(
		async (name: string) => {
			await window.astravia.knowledge.restoreIndex(name);
			await loadIndexStats();
			await loadIndexBackups();
		},
		[loadIndexStats, loadIndexBackups],
	);

	const handleResolveDuplicate = useCallback(
		async (candidate: KnowledgeDuplicateCandidateDto, resolution: "merge" | "independent" | "copy") => {
			await window.astravia.knowledge.resolveDuplicate({
				documentId: candidate.documentId,
				relatedDocumentId: candidate.relatedDocumentId,
				resolution,
			});
			await loadDuplicates();
		},
		[loadDuplicates],
	);

	const handleToggle = useCallback(
		(checked: boolean) => {
			setEnabled(checked);
			setKnowledgeBaseEnabled(checked);
			if (!checked) setKnowledgeRetrievalActive(false);
			void persist({ enabled: checked });
			recordSettingsUsage({ tab: "knowledge", action: checked ? "enabled" : "disabled", target: "processing" });
		},
		[persist, setKnowledgeBaseEnabled, setKnowledgeRetrievalActive],
	);

	const handleInterval = useCallback(
		(value: string) => {
			const minutes = Number(value);
			setIntervalMinutes(minutes);
			void persist({ pollIntervalMinutes: minutes });
			recordSettingsUsage({ tab: "knowledge", action: "changed", target: "poll-interval", value });
		},
		[persist],
	);

	const handleAgentConcurrency = useCallback(
		(value: string) => {
			const count = Number(value);
			setAgentConcurrency(count);
			void persist({ agentConcurrency: count });
			recordSettingsUsage({ tab: "knowledge", action: "changed", target: "agent-concurrency", value });
		},
		[persist],
	);

	const handleModel = useCallback(
		(value: string) => {
			setModelKey(value);
			setProbeResult(null);
			void persist({ processingModelKey: value });
			recordSettingsUsage({ tab: "knowledge", action: value ? "selected" : "reset", target: "processing-model" });
		},
		[persist],
	);

	const handleReasoning = useCallback(
		(level: string) => {
			setReasoningLevel(level);
			void persist({ processingModelReasoningLevel: level });
			recordSettingsUsage({
				tab: "knowledge",
				action: level ? "changed" : "reset",
				target: "reasoning-level",
				value: level,
			});
		},
		[persist],
	);

	const handleProbe = useCallback(async () => {
		const slash = modelKey.indexOf("/");
		if (slash <= 0) {
			setProbeResult({ ok: false, msg: t("kbSelectModelFirst") });
			return;
		}
		setProbing(true);
		setProbeResult(null);
		try {
			const ref = { provider: modelKey.slice(0, slash), model: modelKey.slice(slash + 1) };
			const result = await window.astravia.models.probe(ref);
			setProbeResult({
				ok: result.ok,
				msg: result.ok ? (result.message ?? t("kbTestOk")) : (result.error ?? t("kbTestUnknown")),
			});
			recordSettingsUsage({ tab: "knowledge", action: "tested", target: "processing-model" });
		} finally {
			setProbing(false);
		}
	}, [modelKey, t]);

	const handleEmbeddingProbe = useCallback(async () => {
		setEmbeddingProbing(true);
		setEmbeddingProbeResult(null);
		try {
			const result = await window.astravia.knowledge.testEmbeddingConnection();
			setEmbeddingProbeResult(result);
			recordSettingsUsage({ tab: "knowledge", action: "tested", target: "embedding" });
		} catch (error) {
			setEmbeddingProbeResult({ ok: false, message: error instanceof Error ? error.message : String(error) });
		} finally {
			setEmbeddingProbing(false);
		}
	}, []);

	const handleScan = useCallback(async () => {
		setBusy("scan");
		setStatus(null);
		try {
			const res = await window.astravia.knowledge.scanNow();
			setStatus(
				res.reason === "no-model" ? t("kbNoModelForProcess") : res.skipped ? t("kbNoChanges") : t("kbProcessing"),
			);
			recordSettingsUsage({ tab: "knowledge", action: "scanned", target: "wiki" });
		} catch (err) {
			setStatus(t("kbProcessFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [t]);

	const handleRetryFailed = useCallback(async () => {
		setBusy("retry");
		setStatus(null);
		try {
			const res = await window.astravia.knowledge.retryFailed();
			setStatus(
				res.reason === "no-model" ? t("kbNoModelForProcess") : res.skipped ? t("kbNoChanges") : t("kbProcessing"),
			);
			recordSettingsUsage({ tab: "knowledge", action: "retried", target: "failed-files" });
		} catch (err) {
			setStatus(t("kbProcessFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [t]);

	const handleRebuildIndex = useCallback(async () => {
		setBusy("index");
		setStatus(t("kbIndexRebuilding"));
		try {
			const result = await window.astravia.knowledge.rebuildIndex();
			setStatus(t("kbIndexRebuilt", { documents: result.documents, blocks: result.blocks }));
			await loadIndexStats();
			recordSettingsUsage({ tab: "knowledge", action: "refreshed", target: "search-index" });
		} catch (err) {
			setStatus(t("kbIndexFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [loadIndexStats, t]);

	/** 新启用 embedding 或切换模型后：为历史块补齐当前模型的向量。 */
	const handleBackfillVectors = useCallback(async () => {
		setBusy("index");
		setStatus(t("kbBackfillRunning"));
		try {
			const result = await window.astravia.knowledge.backfillVectors();
			setStatus(
				result.ok
					? result.remaining > 0
						? t("kbBackfillPartial", { embedded: result.embedded, remaining: result.remaining })
						: t("kbBackfillDone", { embedded: result.embedded })
					: t("kbBackfillFailed", { msg: result.error ?? "" }),
			);
			await loadIndexStats();
			recordSettingsUsage({ tab: "knowledge", action: "refreshed", target: "vector-backfill" });
		} catch (err) {
			setStatus(t("kbBackfillFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [loadIndexStats, t]);

	/** 从 wiki 原文重建单个文档的索引（失败详情里的入口）。 */
	const handleReindexDocument = useCallback(
		async (documentId: string) => {
			setBusy("index");
			setStatus(t("kbIndexRebuilding"));
			try {
				await window.astravia.knowledge.reindexDocument(documentId);
				setStatus(t("kbIndexReindexOneDone"));
				await loadIndexStats();
				await loadIndexFailures();
				recordSettingsUsage({ tab: "knowledge", action: "refreshed", target: "index-document" });
			} catch (err) {
				setStatus(t("kbIndexFailed", { msg: err instanceof Error ? err.message : String(err) }));
			} finally {
				setBusy(null);
			}
		},
		[loadIndexFailures, loadIndexStats, t],
	);

	/** 打开索引数据库所在目录（数据库文件可见、可备份）。 */
	const handleOpenIndexFolder = useCallback(async () => {
		const path = indexStats?.databasePath;
		if (!path) return;
		await window.astravia.shell.showItemInFolder(path);
		recordSettingsUsage({ tab: "knowledge", action: "selected", target: "index-folder" });
	}, [indexStats]);

	const handleRetryIndexFailures = useCallback(async () => {
		setBusy("index");
		setStatus(t("kbIndexRebuilding"));
		try {
			const result = await window.astravia.knowledge.retryIndexFailures();
			setStatus(
				t("kbIndexRetryResult", {
					attempted: result.attempted,
					succeeded: result.succeeded,
					failed: result.failed.length,
				}),
			);
			await loadIndexStats();
			recordSettingsUsage({ tab: "knowledge", action: "retried", target: "search-index" });
		} catch (err) {
			setStatus(t("kbIndexFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [loadIndexStats, t]);

	const handleCleanupOrphanedIndex = useCallback(async () => {
		setBusy("index");
		setStatus(t("kbIndexRebuilding"));
		try {
			const result = await window.astravia.knowledge.cleanupOrphanedIndex();
			setStatus(t("kbIndexCleanResult", { blocks: result.blocks, ftsRows: result.ftsRows }));
			await loadIndexStats();
			recordSettingsUsage({ tab: "knowledge", action: "cleared", target: "search-index" });
		} catch (err) {
			setStatus(t("kbIndexFailed", { msg: err instanceof Error ? err.message : String(err) }));
		} finally {
			setBusy(null);
		}
	}, [loadIndexStats, t]);

	const handleClearWiki = useCallback(() => {
		confirm({
			title: t("kbClearWikiTitle"),
			message: t("kbClearWikiMsg"),
			variant: "danger",
			confirmLabel: t("kbClearConfirm"),
			onConfirm: () => {
				void (async () => {
					setBusy("clear");
					setStatus(null);
					try {
						await window.astravia.knowledge.clearWiki();
						setStatus(t("kbCleared"));
						recordSettingsUsage({ tab: "knowledge", action: "cleared", target: "wiki" });
					} catch (err) {
						setStatus(t("kbClearFailed", { msg: err instanceof Error ? err.message : String(err) }));
					} finally {
						setBusy(null);
					}
				})();
			},
		});
	}, [confirm, t]);

	const handleOpenRecords = useCallback(async () => {
		setStatus(null);
		const config = await window.astravia.config.get();
		const cwd = config.knowledgeProcessingCwd;
		const list = cwd ? ((await window.astravia.session.listSessions(cwd)) as SessionInfo[]) : [];
		if (list.length === 0) {
			setStatus(t("kbNoRecords"));
			return;
		}
		setActivityPanelOpen(true);
		void navigate({ to: "/viewer/$path", params: { path: encodeURIComponent(list[0].path) } });
	}, [navigate, setActivityPanelOpen, t]);

	const labels = useMemo<KnowledgeBaseSettingsLabels>(
		() => ({
			duplicatesTitle: t("kbDuplicatesTitle"),
			duplicatesDescription: t("kbDuplicatesDescription"),
			duplicateMerge: t("kbDuplicateMerge"),
			duplicateIndependent: t("kbDuplicateIndependent"),
			duplicateCopy: t("kbDuplicateCopy"),
			embeddingDimension: t("kbEmbeddingDimension"),
			embeddingApiKey: t("kbEmbeddingApiKey"),
			embeddingApiKeyPlaceholder: t("kbEmbeddingApiKeyPlaceholder"),
			embeddingTestConnection: t("kbEmbeddingTestConnection"),
			embeddingTesting: t("kbEmbeddingTesting"),
			embeddingTestOk: (dimension) => t("kbEmbeddingTestOk", { dimension: dimension ?? "?" }),
			embeddingTestFailed: (message) => t("kbEmbeddingTestFailed", { message }),
			embeddingEnable: t("kbEmbeddingEnable"),
			embeddingEndpoint: t("kbEmbeddingEndpoint"),
			embeddingModel: t("kbEmbeddingModel"),
			embeddingPrivacy: t("kbEmbeddingPrivacy"),
			embeddingPrivacyConfirm: t("kbEmbeddingPrivacyConfirm"),
			embeddingStatus: (reason) => t("kbEmbeddingStatus", { reason: reason ?? t("kbEmbeddingStatusReady") }),
			embeddingTitle: t("kbEmbeddingTitle"),
			clearWiki: t("kbClearWiki"),
			clearWikiButton: t("kbClearWikiBtn"),
			clearWikiDescription: t("kbClearWikiDesc"),
			enable: t("kbEnable"),
			enableDescription: t("kbEnableDesc"),
			everyNMinutes: (minutes) => t("kbEveryNMinutes", { m: minutes }),
			howItWorks: t("kbHowItWorks"),
			howItWorksDescription: t("kbHowItWorksDesc"),
			indexFailed: (msg) => t("kbIndexFailed", { msg }),
			indexFallback: (reason, reasonKind) => {
				// 按故障类别给出不同处置建议：损坏可自动重建，原生模块需重装，版本超前需升级。
				switch (reasonKind) {
					case "corrupt":
						return t("kbIndexFallbackCorrupt", { reason });
					case "schema_ahead":
						return t("kbIndexFallbackSchemaAhead", { reason });
					case "native_module":
						return t("kbIndexFallbackNativeModule", { reason });
					case "locked":
						return t("kbIndexFallbackLocked", { reason });
					case "fts5_missing":
						return t("kbIndexFallbackFts5", { reason });
					default:
						return t("kbIndexFallback", { reason });
				}
			},
			indexRebuild: t("kbIndexRebuild"),
			indexBackfillVectors: t("kbIndexBackfillVectors"),
			indexBackfillPending: (missing, percent) => t("kbIndexBackfillPending", { missing, percent }),
			indexBackfillUpToDate: t("kbIndexBackfillUpToDate"),
			indexBackfillRunning: t("kbBackfillRunning"),
			indexRebuilt: (documents, blocks) => t("kbIndexRebuilt", { documents, blocks }),
			indexRebuilding: t("kbIndexRebuilding"),
			indexRetryFailures: t("kbIndexRetryFailures"),
			indexRetryResult: (attempted, succeeded, failed) => t("kbIndexRetryResult", { attempted, succeeded, failed }),
			indexCleanOrphans: t("kbIndexCleanOrphans"),
			indexCleanResult: (blocks, ftsRows) => t("kbIndexCleanResult", { blocks, ftsRows }),
			indexRestore: t("kbIndexRestore"),
			indexRestoreButton: t("kbIndexRestoreButton"),
			indexBackups: (count) => t("kbIndexBackups", { count }),
			indexFailures: (count) => t("kbIndexFailures", { count }),
			indexFailuresDesc: t("kbIndexFailuresDesc"),
			indexReindexOne: t("kbIndexReindexOne"),
			indexReindexOneDone: t("kbIndexReindexOneDone"),
			indexPath: t("kbIndexPath"),
			indexOpenFolder: t("kbIndexOpenFolder"),
			indexStatus: t("kbIndexStatus"),
			indexStatusDesc: t("kbIndexStatusDesc"),
			indexSummary: (documents, blocks, vectors, pendingJobs, failedJobs, errors) =>
				t("kbIndexSummary", { documents, blocks, vectors, pendingJobs, failedJobs, errors }),
			interval: t("kbInterval"),
			intervalDescription: t("kbIntervalDesc"),
			model: t("kbModel"),
			modelDescription: t("kbModelDesc"),
			never: t("kbNever"),
			noModelSelected: t("kbNoModelSelected"),
			parallel: t("kbParallel"),
			parallelDescription: t("kbParallelDesc"),
			parallelN: (count) => t("kbParallelN", { n: count }),
			processNow: t("kbProcessNow"),
			processNowButton: t("kbProcessNowBtn"),
			processNowDescription: t("kbProcessNowDesc"),
			records: t("kbRecords"),
			recordsDescription: t("kbRecordsDesc"),
			retryFailed: t("kbRetryFailed"),
			retryFailedButton: t("kbRetryFailedBtn"),
			retryFailedDescription: t("kbRetryFailedDesc"),
			sections: {
				actions: t(SETTINGS_SECTION["knowledge-actions"].titleKey),
				processing: t(SETTINGS_SECTION["knowledge-processing"].titleKey),
			},
			selectModel: t("kbSelectModel"),
			testConnect: t("kbTestConnect"),
			title: t("kbTitle"),
			viewRecords: t("kbViewRecords"),
		}),
		[t],
	);

	return {
		actions: {
			changeEmbedding: handleEmbeddingChange,
			changeAgentConcurrency: handleAgentConcurrency,
			changeInterval: handleInterval,
			changeModel: handleModel,
			changeReasoning: handleReasoning,
			clearWiki: handleClearWiki,
			openRecords: handleOpenRecords,
			probe: handleProbe,
			rebuildIndex: handleRebuildIndex,
			backfillVectors: handleBackfillVectors,
			reindexDocument: handleReindexDocument,
			openIndexFolder: handleOpenIndexFolder,
			testEmbeddingConnection: handleEmbeddingProbe,
			retryIndexFailures: handleRetryIndexFailures,
			cleanupOrphanedIndex: handleCleanupOrphanedIndex,
			retryFailed: handleRetryFailed,
			resolveDuplicate: handleResolveDuplicate,
			restoreIndexBackup: handleRestoreIndexBackup,
			scan: handleScan,
			toggle: handleToggle,
		},
		agentConcurrency,
		agentConcurrencyOptions: AGENT_CONCURRENCY_OPTIONS,
		busy,
		duplicates,
		embedding,
		embeddingProbeResult,
		embeddingProbing,
		indexBackups,
		indexFailures,
		enabled,
		indexStats,
		interval,
		intervalOptions: POLL_INTERVALS,
		labels,
		modelKey,
		neverInterval: NEVER_INTERVAL,
		probeResult,
		probing,
		reasoningLevel,
		status,
	};
}
