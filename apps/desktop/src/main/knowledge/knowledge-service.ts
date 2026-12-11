import {
	backfillKnowledgeVectors,
	cleanOrphanedKnowledgeIndexes,
	compareKnowledgeVersions,
	confirmKnowledgeVersion,
	getKnowledgeIndexStatsFor,
	type KnowledgeSearchInput,
	listKnowledgeDuplicateCandidates,
	listKnowledgeIndexBackups,
	listKnowledgeIndexFailuresFor,
	listKnowledgeVersionRelations,
	listKnowledgeVersions,
	queryKnowledge,
	readWikiDocumentId,
	rebuildKnowledgeIndexes,
	recoverKnowledgeIndexJobs,
	reindexKnowledgeDocument,
	resolveKnowledgeDuplicate,
	restoreKnowledgeIndex,
	restoreKnowledgeVersion,
	retryFailedKnowledgeIndexes,
	syncKnowledgeIndexes,
} from "@astravia/runtime-knowledge";
import {
	recordKnowledgeBaseClearWiki,
	recordKnowledgeBaseFilesAdded,
	recordKnowledgeBaseFilesDeleted,
	recordKnowledgeBaseManualScan,
	recordKnowledgeBaseRetryFailed,
} from "../app-monitor/app-monitor-service.js";
import {
	type KnowledgeBaseConfig,
	normalizeKnowledgeBase,
	readDesktopConfig,
	updateDesktopConfig,
} from "../config/desktop-config-store.js";
import { getAppLogger } from "../logger.js";
import { getEmbeddingStatus, getKnowledgeEmbeddingProvider } from "./embedding-provider.js";
import { getKnowledgeRoot } from "./knowledge-layout.js";
import {
	isKnowledgeProcessing,
	reloadKnowledgePoller,
	retryFailedKnowledge,
	runKnowledgeRound,
	scheduleKnowledgeBaseCurrentSnapshot,
} from "./poller.js";
import {
	addFilesToKnowledgeBase,
	createKnowledgeBase,
	deleteKnowledgeBase,
	deleteKnowledgeEntry,
	listKnowledgeBases,
	listKnowledgeDir,
	renameKnowledgeBase,
	renameKnowledgeEntry,
} from "./raws-fs.js";
import { getKnowledgeFileStatuses } from "./status.js";
import { clearAllWiki, clearProcessingRecords, deleteWikiForEntries } from "./wiki-ops.js";

const log = getAppLogger("knowledge-service");

/** 日志脱敏：错误详情可能含绝对路径或正文片段，只保留摘要。 */
function redactLogError(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	const flattened = raw.replace(/\s+/g, " ").trim();
	const redacted = flattened
		.replace(/[A-Za-z]:\\[^\s"']+/g, "<win-path>")
		.replace(/(?:\/Users\/|\/home\/)[^\s"']+/g, "<home-path>");
	return redacted.length > 240 ? `${redacted.slice(0, 240)}…` : redacted;
}

export interface KnowledgeProcessingUpdate {
	readonly enabled?: boolean;
	readonly pollIntervalMinutes?: number;
	readonly processingModelKey?: string | null;
	readonly processingModelReasoningLevel?: string | null;
	readonly agentConcurrency?: number;
	readonly ocrConcurrency?: number;
}

export class KnowledgeService {
	async scanNow(): Promise<{ skipped: boolean; reason?: "no-model" }> {
		log.info("manual scan triggered");
		recordKnowledgeBaseManualScan();
		const kb = (await readDesktopConfig()).knowledgeBase;
		return runKnowledgeRound(kb?.processingModelKey, kb?.agentConcurrency ?? 3, kb?.processingModelReasoningLevel);
	}

	async retryFailed(): Promise<{ skipped: boolean; reason?: "no-model" }> {
		log.info("retry failed knowledge triggered");
		recordKnowledgeBaseRetryFailed();
		const kb = (await readDesktopConfig()).knowledgeBase;
		return retryFailedKnowledge(kb?.processingModelKey, kb?.agentConcurrency ?? 3, kb?.processingModelReasoningLevel);
	}

	async reload(): Promise<void> {
		await reloadKnowledgePoller();
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	isProcessing(): boolean {
		return isKnowledgeProcessing();
	}

	listBases(): ReturnType<typeof listKnowledgeBases> {
		return listKnowledgeBases();
	}

	listDirectory(kbId: string, relPath: string): ReturnType<typeof listKnowledgeDir> {
		return listKnowledgeDir(kbId, relPath);
	}

	listFileStatuses(): ReturnType<typeof getKnowledgeFileStatuses> {
		return getKnowledgeFileStatuses();
	}

	async addFiles(kbId: string, sourcePaths: string[], move: boolean): Promise<void> {
		await addFilesToKnowledgeBase(kbId, sourcePaths, move);
		recordKnowledgeBaseFilesAdded(sourcePaths.length);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async deleteEntry(kbId: string, relPath: string): Promise<void> {
		await deleteKnowledgeEntry(kbId, relPath);
		// 删除原始文件后立即清理派生 Wiki，并同步 SQLite；不等下一轮加工的孤儿回收。
		await deleteWikiForEntries(kbId, [relPath]);
		try {
			await syncKnowledgeIndexes(getKnowledgeRoot(), {
				embeddingProvider: await getKnowledgeEmbeddingProvider(),
			});
		} catch (error) {
			// 原始文件和 Wiki 已经删除；索引失败不应阻塞删除，下一次轮询会再次对账。
			log.warn(`knowledge index sync after delete failed: ${redactLogError(error)}`);
		}
		recordKnowledgeBaseFilesDeleted(1);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async renameEntry(kbId: string, relPath: string, newName: string): Promise<void> {
		await renameKnowledgeEntry(kbId, relPath, newName);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async createBase(name: string): Promise<void> {
		await createKnowledgeBase(name);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async deleteBase(name: string): Promise<void> {
		await deleteKnowledgeBase(name);
		// 删除整个知识库目录时，同步删除该库派生出的 Wiki 和 SQLite 记录。
		await deleteWikiForEntries(name, [""]);
		try {
			await syncKnowledgeIndexes(getKnowledgeRoot(), {
				embeddingProvider: await getKnowledgeEmbeddingProvider(),
			});
		} catch (error) {
			log.warn(`knowledge index sync after delete base failed: ${redactLogError(error)}`);
		}
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async renameBase(oldName: string, newName: string): Promise<void> {
		await renameKnowledgeBase(oldName, newName);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async clearWiki(): Promise<void> {
		log.info("clear all wiki triggered");
		await clearAllWiki();
		recordKnowledgeBaseClearWiki();
		try {
			await syncKnowledgeIndexes(getKnowledgeRoot(), {
				embeddingProvider: await getKnowledgeEmbeddingProvider(),
			});
		} catch (error) {
			log.warn(`knowledge index sync after clearWiki failed: ${redactLogError(error)}`);
		}
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	/** 索引状态：文档/块/向量数量、失败任务与降级原因。 */
	async indexStats() {
		const [stats, embedding] = await Promise.all([
			getKnowledgeIndexStatsFor(getKnowledgeRoot()),
			getEmbeddingStatus(),
		]);
		return { ...stats, embedding };
	}

	/** 用固定短文本探测 embedding 服务，不写入知识库或向量索引。 */
	async testEmbeddingConnection(): Promise<{ ok: boolean; message: string; dimension?: number }> {
		const provider = await getKnowledgeEmbeddingProvider();
		if (!provider) {
			const status = await getEmbeddingStatus();
			return { ok: false, message: status.reason ?? "embedding 未配置" };
		}
		try {
			const vectors = await provider.embed(["OfficeBuddy embedding connectivity test"]);
			const vector = vectors[0];
			if (!vector) return { ok: false, message: "embedding 服务未返回向量" };
			if (vector.length !== provider.dimension) {
				return {
					ok: false,
					message: `返回向量维度 ${vector.length} 与配置的 ${provider.dimension} 不一致`,
				};
			}
			return { ok: true, message: "embedding 连接成功", dimension: vector.length };
		} catch (error) {
			return { ok: false, message: redactLogError(error) };
		}
	}

	/** 从 raws/wiki 全量重建索引（先备份旧库）。 */
	async rebuildIndex() {
		const result = await rebuildKnowledgeIndexes(getKnowledgeRoot(), {
			embeddingProvider: await getKnowledgeEmbeddingProvider(),
		});
		scheduleKnowledgeBaseCurrentSnapshot();
		return result;
	}

	/** 为历史内容块补齐当前模型的向量（embedding 新启用或模型切换后使用）。 */
	async backfillVectors() {
		const provider = await getKnowledgeEmbeddingProvider();
		if (!provider) {
			const status = await getEmbeddingStatus();
			return {
				ok: false as const,
				missing: 0,
				embedded: 0,
				remaining: 0,
				error: status.reason ?? "embedding 未配置",
			};
		}
		try {
			const result = await backfillKnowledgeVectors(getKnowledgeRoot(), { embeddingProvider: provider });
			scheduleKnowledgeBaseCurrentSnapshot();
			log.info(
				`knowledge vector backfill done: missing=${result.missing} embedded=${result.embedded} remaining=${result.remaining}`,
			);
			return { ok: true as const, ...result };
		} catch (error) {
			log.warn(`knowledge vector backfill failed: ${redactLogError(error)}`);
			return { ok: false as const, missing: 0, embedded: 0, remaining: 0, error: redactLogError(error) };
		}
	}
	/** 从 wiki 原文重建单个文档的索引。 */
	async reindexDocument(documentId: string) {
		const result = await reindexKnowledgeDocument(getKnowledgeRoot(), documentId, {
			embeddingProvider: await getKnowledgeEmbeddingProvider(),
		});
		scheduleKnowledgeBaseCurrentSnapshot();
		return result;
	}

	/** 可重试的索引失败任务（按文档去重）。 */
	listIndexFailures() {
		return listKnowledgeIndexFailuresFor(getKnowledgeRoot());
	}

	/** 批量重试失败的索引任务。 */
	async retryIndexFailures() {
		const result = await retryFailedKnowledgeIndexes(getKnowledgeRoot(), {
			embeddingProvider: await getKnowledgeEmbeddingProvider(),
		});
		scheduleKnowledgeBaseCurrentSnapshot();
		return result;
	}

	/** 清理孤立索引记录。 */
	async cleanupOrphanedIndex() {
		const result = await cleanOrphanedKnowledgeIndexes(getKnowledgeRoot());
		scheduleKnowledgeBaseCurrentSnapshot();
		return result;
	}

	/** 索引备份与恢复。 */
	listIndexBackups() {
		return listKnowledgeIndexBackups(getKnowledgeRoot());
	}

	async restoreIndex(name: string) {
		const safety = await restoreKnowledgeIndex(getKnowledgeRoot(), name);
		await recoverKnowledgeIndexJobs(getKnowledgeRoot());
		scheduleKnowledgeBaseCurrentSnapshot();
		return safety;
	}

	/** 重复候选与人工处理。 */
	listDuplicates() {
		return listKnowledgeDuplicateCandidates(getKnowledgeRoot());
	}

	async resolveDuplicate(payload: {
		documentId: string;
		relatedDocumentId: string;
		resolution: "merge" | "independent" | "copy";
		note?: string;
	}) {
		await resolveKnowledgeDuplicate(
			getKnowledgeRoot(),
			payload.documentId,
			payload.relatedDocumentId,
			payload.resolution,
			payload.note,
		);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	/**
	 * 从 wiki 绝对路径解析出 documentId。UI 持有的是文件路径，版本 API 按 documentId 查询；
	 * 解析失败（无 wiki 页/frontmatter 损坏）返回 null，UI 据此显示「尚未建立索引」。
	 */
	async resolveDocumentId(wikiPath: string): Promise<string | null> {
		if (!wikiPath) return null;
		return (await readWikiDocumentId(wikiPath)) ?? null;
	}

	listVersions(documentId: string) {
		return listKnowledgeVersions(getKnowledgeRoot(), documentId);
	}

	listVersionRelations(documentId: string) {
		return listKnowledgeVersionRelations(getKnowledgeRoot(), documentId);
	}

	async confirmVersion(payload: {
		versionId: string;
		status: "draft" | "pending_review" | "active" | "superseded" | "expired" | "revoked";
		note?: string;
	}) {
		await confirmKnowledgeVersion(getKnowledgeRoot(), payload.versionId, payload.status, payload.note);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	async restoreVersion(payload: { versionId: string; note?: string }) {
		await restoreKnowledgeVersion(getKnowledgeRoot(), payload.versionId, payload.note);
		scheduleKnowledgeBaseCurrentSnapshot();
	}

	compareVersions(payload: { fromVersionId: string; toVersionId: string }) {
		return compareKnowledgeVersions(getKnowledgeRoot(), payload.fromVersionId, payload.toVersionId);
	}

	/** 统一检索：索引不可用自动退回标签查询；返回带来源引用的内容块。 */
	async search(input: Omit<KnowledgeSearchInput, "root">) {
		const provider = await getKnowledgeEmbeddingProvider();
		const ftsOnly = !provider;
		// semantic 没有 provider 时不能静默伪装成语义检索：由 provider 缺失时
		// queryKnowledge 降级到 FTS5，并在结果里给出明确说明。
		return queryKnowledge(getKnowledgeRoot(), {
			...input,
			embeddingProvider: provider,
			ftsOnly: input.ftsOnly ?? ftsOnly,
		});
	}

	async clearRecords(): Promise<void> {
		log.info("clear processing records triggered");
		await clearProcessingRecords();
	}

	deleteWiki(kbId: string, relPaths: string[]): Promise<void> {
		return deleteWikiForEntries(kbId, relPaths);
	}

	async getProcessing(): Promise<KnowledgeBaseConfig> {
		return { ...(await readDesktopConfig()).knowledgeBase };
	}

	async setProcessing(data: KnowledgeProcessingUpdate): Promise<KnowledgeBaseConfig> {
		let normalized: KnowledgeBaseConfig = {};
		await updateDesktopConfig((config) => {
			const knowledgeBase = { ...config.knowledgeBase };
			if (data.enabled !== undefined) knowledgeBase.enabled = data.enabled;
			if (data.pollIntervalMinutes !== undefined) knowledgeBase.pollIntervalMinutes = data.pollIntervalMinutes;
			if (data.processingModelKey === null) delete knowledgeBase.processingModelKey;
			else if (data.processingModelKey !== undefined) knowledgeBase.processingModelKey = data.processingModelKey;
			if (data.processingModelReasoningLevel === null) delete knowledgeBase.processingModelReasoningLevel;
			else if (data.processingModelReasoningLevel !== undefined) {
				knowledgeBase.processingModelReasoningLevel = data.processingModelReasoningLevel;
			}
			if (data.agentConcurrency !== undefined) knowledgeBase.agentConcurrency = data.agentConcurrency;
			if (data.ocrConcurrency !== undefined) knowledgeBase.ocrConcurrency = data.ocrConcurrency;
			normalized = normalizeKnowledgeBase(knowledgeBase);
			return { ...config, knowledgeBase: normalized };
		});
		await this.reload();
		return { ...normalized };
	}
}

let instance: KnowledgeService | undefined;

export function getKnowledgeService(): KnowledgeService {
	if (!instance) instance = new KnowledgeService();
	return instance;
}
