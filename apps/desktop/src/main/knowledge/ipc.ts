/**
 * 知识库相关 IPC：
 * - 手动「立即整理」（起一轮加工）、保存设置后重载轮询器。
 * - raws ↔ UI 的读（list/tree）与写（增删改，走特权互斥写）。
 * 缓存重建无需手动触发——由加工轮收尾与轮询器启动自愈自动完成。
 */

import { ipcMain } from "electron";
import { getKnowledgeService } from "./knowledge-service.js";

const CHANNELS = {
	SCAN_NOW: "astravia:kb:scan-now",
	RETRY_FAILED: "astravia:kb:retry-failed",
	RELOAD: "astravia:kb:reload",
	IS_PROCESSING: "astravia:kb:is-processing",
	LIST: "astravia:kb:list",
	LIST_DIR: "astravia:kb:list-dir",
	STATUSES: "astravia:kb:statuses",
	ADD_FILES: "astravia:kb:add-files",
	DELETE_ENTRY: "astravia:kb:delete-entry",
	RENAME_ENTRY: "astravia:kb:rename-entry",
	CREATE: "astravia:kb:create",
	DELETE: "astravia:kb:delete",
	RENAME: "astravia:kb:rename",
	CLEAR_WIKI: "astravia:kb:clear-wiki",
	CLEAR_RECORDS: "astravia:kb:clear-records",
	DELETE_WIKI: "astravia:kb:delete-wiki",
	INDEX_STATS: "astravia:kb:index-stats",
	EMBEDDING_TEST: "astravia:kb:embedding-test",
	INDEX_REBUILD: "astravia:kb:index-rebuild",
	INDEX_BACKFILL_VECTORS: "astravia:kb:index-backfill-vectors",
	INDEX_REINDEX_DOCUMENT: "astravia:kb:index-reindex-document",
	INDEX_FAILURES: "astravia:kb:index-failures",
	INDEX_RETRY_FAILURES: "astravia:kb:index-retry-failures",
	INDEX_CLEAN_ORPHANS: "astravia:kb:index-clean-orphans",
	INDEX_BACKUPS: "astravia:kb:index-backups",
	INDEX_RESTORE: "astravia:kb:index-restore",
	DUPLICATES: "astravia:kb:duplicates",
	DUPLICATE_RESOLVE: "astravia:kb:duplicate-resolve",
	RESOLVE_DOCUMENT_ID: "astravia:kb:resolve-document-id",
	VERSIONS: "astravia:kb:versions",
	VERSION_RELATIONS: "astravia:kb:version-relations",
	VERSION_CONFIRM: "astravia:kb:version-confirm",
	VERSION_RESTORE: "astravia:kb:version-restore",
	VERSION_COMPARE: "astravia:kb:version-compare",
	SEARCH: "astravia:kb:search",
} as const;

export function registerKnowledgeIpc(): void {
	const service = getKnowledgeService();
	ipcMain.handle(CHANNELS.SCAN_NOW, () => service.scanNow());
	ipcMain.handle(CHANNELS.RETRY_FAILED, () => service.retryFailed());
	ipcMain.handle(CHANNELS.RELOAD, () => service.reload());
	ipcMain.handle(CHANNELS.IS_PROCESSING, () => service.isProcessing());
	ipcMain.handle(CHANNELS.LIST, () => service.listBases());
	ipcMain.handle(CHANNELS.LIST_DIR, (_e, kbId: string, relPath: string) => service.listDirectory(kbId, relPath ?? ""));
	ipcMain.handle(CHANNELS.STATUSES, () => service.listFileStatuses());
	ipcMain.handle(CHANNELS.ADD_FILES, (_e, kbId: string, sourcePaths: string[], move: boolean) =>
		service.addFiles(kbId, sourcePaths, move),
	);
	ipcMain.handle(CHANNELS.DELETE_ENTRY, (_e, kbId: string, relPath: string) => service.deleteEntry(kbId, relPath));
	ipcMain.handle(CHANNELS.RENAME_ENTRY, (_e, kbId: string, relPath: string, newName: string) =>
		service.renameEntry(kbId, relPath, newName),
	);
	ipcMain.handle(CHANNELS.CREATE, (_e, name: string) => service.createBase(name));
	ipcMain.handle(CHANNELS.DELETE, (_e, name: string) => service.deleteBase(name));
	ipcMain.handle(CHANNELS.RENAME, (_e, oldName: string, newName: string) => service.renameBase(oldName, newName));
	ipcMain.handle(CHANNELS.CLEAR_WIKI, () => service.clearWiki());
	ipcMain.handle(CHANNELS.CLEAR_RECORDS, () => service.clearRecords());
	ipcMain.handle(CHANNELS.DELETE_WIKI, (_e, kbId: string, relPaths: string[]) => service.deleteWiki(kbId, relPaths));
	ipcMain.handle(CHANNELS.INDEX_STATS, () => service.indexStats());
	ipcMain.handle(CHANNELS.EMBEDDING_TEST, () => service.testEmbeddingConnection());
	ipcMain.handle(CHANNELS.INDEX_REBUILD, () => service.rebuildIndex());
	ipcMain.handle(CHANNELS.INDEX_BACKFILL_VECTORS, () => service.backfillVectors());
	ipcMain.handle(CHANNELS.INDEX_REINDEX_DOCUMENT, (_e, documentId: string) => service.reindexDocument(documentId));
	ipcMain.handle(CHANNELS.INDEX_FAILURES, () => service.listIndexFailures());
	ipcMain.handle(CHANNELS.INDEX_RETRY_FAILURES, () => service.retryIndexFailures());
	ipcMain.handle(CHANNELS.INDEX_CLEAN_ORPHANS, () => service.cleanupOrphanedIndex());
	ipcMain.handle(CHANNELS.INDEX_BACKUPS, () => service.listIndexBackups());
	ipcMain.handle(CHANNELS.INDEX_RESTORE, (_e, name: string) => service.restoreIndex(name));
	ipcMain.handle(CHANNELS.DUPLICATES, () => service.listDuplicates());
	ipcMain.handle(CHANNELS.DUPLICATE_RESOLVE, (_e, payload) => service.resolveDuplicate(payload));
	ipcMain.handle(CHANNELS.RESOLVE_DOCUMENT_ID, (_e, wikiPath: string) => service.resolveDocumentId(wikiPath));
	ipcMain.handle(CHANNELS.VERSIONS, (_e, documentId: string) => service.listVersions(documentId));
	ipcMain.handle(CHANNELS.VERSION_RELATIONS, (_e, documentId: string) => service.listVersionRelations(documentId));
	ipcMain.handle(CHANNELS.VERSION_CONFIRM, (_e, payload) => service.confirmVersion(payload));
	ipcMain.handle(CHANNELS.VERSION_RESTORE, (_e, payload) => service.restoreVersion(payload));
	ipcMain.handle(CHANNELS.VERSION_COMPARE, (_e, payload) => service.compareVersions(payload));
	ipcMain.handle(CHANNELS.SEARCH, (_e, input) => service.search(input));
}

export function unregisterKnowledgeIpc(): void {
	for (const channel of Object.values(CHANNELS)) ipcMain.removeHandler(channel);
}
