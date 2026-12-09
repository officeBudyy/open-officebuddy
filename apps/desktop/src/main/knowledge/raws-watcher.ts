/**
 * raws 目录文件监听：用户直接在 Finder/文件管理器里删除（或移动、重命名）原始文件后，
 * 立即清理对应派生 Wiki 并同步 SQLite 索引，不等下一轮轮询（开发计划第 4 步）。
 *
 * 设计要点：
 * - fs.watch 的事件名不可靠（macOS 删除常只报父目录的 rename），故事件只当作
 *   「raws 有变化」的信号；真正动作是与磁盘对账：找出 source_path 已不存在的 wiki 页删除。
 * - 对账走 runKnowledgeMaintenance（中止在跑的加工轮并独占执行），与 LLM 加工轮互斥，
 *   避免监听清理与加工轮同时改 wiki。
 * - 事件风暴 debounce；对账执行中到达的事件合并为一次补跑，不叠加排队。
 * - 对账本身开销很小：只对每个 wiki 页 frontmatter 引用的源文件做存在性检查，不读 raws 内容。
 * - SQLite 同步失败不阻塞（与应用内删除同策略）：Wiki 已删除，索引下次轮询会对账。
 */

import { type FSWatcher, watch } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import * as knowledge from "@astravia/runtime-knowledge";
import { getAppLogger } from "../logger.js";
import { getKnowledgeRoot } from "./knowledge-layout.js";
import { isKnowledgeProcessing, runKnowledgeMaintenance } from "./poller.js";

const log = getAppLogger("kb-raws-watcher");

/** 事件风暴去抖：Finder 拖废纸篓会连发多个事件，合并成一次对账。 */
const DEBOUNCE_MS = 800;
/** 加工轮进行中时延后对账：不抢占在跑的 LLM 轮次（abort 会浪费整轮），等它收尾。 */
const DEFER_MS = 3000;

let watcher: FSWatcher | undefined;
let debounceTimer: NodeJS.Timeout | undefined;
let reconciling = false;
let reconcileQueued = false;
let deferTimer: NodeJS.Timeout | undefined;

/** 源文件（raws/<kb>/<rel>）在磁盘上是否仍存在。 */
async function sourceExists(root: string, sourcePath: string): Promise<boolean> {
	try {
		await access(join(root, "raws", sourcePath));
		return true;
	} catch {
		return false;
	}
}

/**
 * 与磁盘对账：删除 source_path 已不存在的 wiki 页（Finder 删除/移动/重命名的文件），
 * 压缩空目录、重建内存缓存，再同步 SQLite 索引。走维护互斥执行。
 */
export async function reconcileDeletedSources(): Promise<{ deleted: number }> {
	return runKnowledgeMaintenance(async (root) => {
		const { pages } = await knowledge.scanWikiPages(root);
		const orphanPages: knowledge.ScannedWikiPage[] = [];
		for (const page of pages) {
			if (!(await sourceExists(root, page.frontmatter.source_path))) orphanPages.push(page);
		}
		if (orphanPages.length === 0) return { deleted: 0 };
		for (const page of orphanPages) await knowledge.deleteWikiPage(root, page.path);
		await knowledge.pruneEmptyWikiDirs(root);
		await knowledge.rebuildAllCaches(root);
		// 索引失败不阻塞清理：wiki 已删除，下一轮同步会再次对账。
		try {
			const { getKnowledgeEmbeddingProvider } = await import("./embedding-provider.js");
			await knowledge.syncKnowledgeIndexes(root, {
				embeddingProvider: await getKnowledgeEmbeddingProvider(),
			});
		} catch (error) {
			log.warn(`knowledge index sync after external delete degraded: ${safeError(error)}`);
		}
		log.info(`external delete reconciled: removed ${orphanPages.length} orphaned wiki page(s)`);
		return { deleted: orphanPages.length };
	});
}

/** 事件入口：去抖合并后触发一次对账；供 watcher 回调与测试使用。 */
export function requestRawsReconcile(): void {
	if (debounceTimer) clearTimeout(debounceTimer);
	debounceTimer = setTimeout(() => {
		debounceTimer = undefined;
		void runReconcile();
	}, DEBOUNCE_MS);
}

async function runReconcile(): Promise<void> {
	if (reconciling) {
		// 对账执行中的新事件合并为一次补跑，避免叠加排队。
		reconcileQueued = true;
		return;
	}
	if (isKnowledgeProcessing()) {
		// 加工轮正在进行：不抢占（abort 会浪费整轮 LLM），延后到它收尾后再对账。
		if (deferTimer) clearTimeout(deferTimer);
		deferTimer = setTimeout(() => {
			deferTimer = undefined;
			void runReconcile();
		}, DEFER_MS);
		return;
	}
	reconciling = true;
	try {
		await reconcileDeletedSources();
	} catch (error) {
		// 对账失败留给下一轮轮询兜底（孤儿 wiki 下轮仍会被回收）。
		log.warn(`raws delete reconcile failed: ${safeError(error)}`);
	} finally {
		reconciling = false;
		if (reconcileQueued) {
			reconcileQueued = false;
			requestRawsReconcile();
		}
	}
}

/** 日志脱敏：与 poller 同规则（截断 240 字符，抹除本机路径与文件名）。 */
function safeError(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	const flattened = raw.replace(/\s+/g, " ").trim();
	const withoutPaths = flattened
		.replace(/[A-Za-z]:\\[^\s"']+/g, "<win-path>")
		.replace(/(?:\/Users\/|\/home\/)[^\s"']+/g, "<home-path>")
		.replace(/(?:\\\\|[A-Za-z]:)?[^\s"']{0,80}\.(?:pdf|docx?|xlsx?|pptx?|md|txt)(?:\b|$)/gi, "<file>");
	return withoutPaths.length > 240 ? `${withoutPaths.slice(0, 240)}…` : withoutPaths;
}

/** 启动 raws 目录监听（幂等；重复调用先关旧实例）。目录不存在则先确保创建。 */
export async function startRawsWatcher(): Promise<void> {
	await stopRawsWatcher();
	try {
		const root = getKnowledgeRoot();
		const raws = knowledge.rawsDir(root);
		await knowledge.ensureKnowledgeDirs(root);
		watcher = watch(raws, { recursive: true }, (_eventType, _filename) => {
			requestRawsReconcile();
		});
		watcher.on("error", (error) => {
			log.warn(`raws watcher error: ${safeError(error)}`);
		});
		log.info("raws watcher started");
	} catch (error) {
		// 监听失败不阻塞知识库：下一轮轮询仍会对账孤儿 wiki。
		log.warn(`raws watcher failed to start: ${safeError(error)}`);
	}
}

/** 停止监听并取消未触发的对账（幂等）。 */
export async function stopRawsWatcher(): Promise<void> {
	if (debounceTimer) {
		clearTimeout(debounceTimer);
		debounceTimer = undefined;
	}
	if (deferTimer) {
		clearTimeout(deferTimer);
		deferTimer = undefined;
	}
	const current = watcher;
	watcher = undefined;
	if (current) {
		await new Promise<void>((resolve) => {
			current.close();
			resolve();
		});
	}
}
