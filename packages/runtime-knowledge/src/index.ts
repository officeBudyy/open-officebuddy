export type {
	DuplicateCandidate,
	DuplicateResolution,
	EmbeddingProvider,
	IndexCleanupResult,
	IndexStats,
	IndexSyncResult,
	KnowledgeSearchHit,
	KnowledgeSearchInput,
	PolicyMetadata,
	RetryableIndexFailure,
	VectorBackfillOptions,
	VectorBackfillResult,
	VersionDiff,
	VersionRelation,
	VersionStatus,
} from "@astravia/runtime-knowledge-index";
export { createHttpEmbeddingProvider } from "@astravia/runtime-knowledge-index";
export { rebuildManifest, rebuildTagsIndex, type WikiPageRef } from "./domain/derived-indexes.js";
export {
	type ParsedWikiPage,
	parseWikiPage,
	serializeWikiPage,
	validateWikiFrontmatter,
	WikiFrontmatterError,
} from "./domain/frontmatter.js";
export { buildIndexMap } from "./domain/index-map.js";
export { resolveUpsert, type UpsertDecision, type UpsertInput, type UpsertLookup } from "./domain/page-upsert.js";
export { POLICY_METADATA_FILE, policyMetadataPath, readPolicyMetadata } from "./domain/policy-metadata.js";
export {
	type AttemptedFile,
	applyQuarantine,
	attemptedFiles,
	clearFailures,
	EMPTY_FAILURES,
	type FailureEntry,
	type FailuresRecord,
	KB_MAX_PROCESSING_ATTEMPTS,
	quarantinedPaths,
	reconcileFailures,
} from "./domain/processing-failures.js";
export {
	type AddedChange,
	type ChangedChange,
	type DeletedChange,
	diffNeedsProcessing,
	diffRaws,
	isEmptyDiff,
	type MovedChange,
	type OrphanPlan,
	planOrphans,
	type RawsDiff,
} from "./domain/raw-diff.js";
export { filterByTags, type TaggedPage, type TagQuery } from "./domain/tag-filter.js";
export * from "./domain/types.js";
export { type BatchPlanOptions, planProcessingBatches } from "./processing/batch-planner.js";
export {
	finalizeRound,
	type PreparedRound,
	prepareRound,
	type RebuildResult,
	rebuildAllCaches,
	reconcileRoundFailures,
} from "./processing/ingest-round.js";
export { buildProcessingPrompt } from "./processing/processing-prompt.js";
export { type FilteredPage, listAvailableTags, queryByTags, type TagCount } from "./query/knowledge-query.js";
export {
	backfillKnowledgeVectors,
	buildKnowledgeAnswerContext,
	cleanOrphanedKnowledgeIndexes,
	compareKnowledgeVersions,
	confirmKnowledgeVersion,
	getKnowledgeIndexStatsFor,
	type KnowledgeQueryResult,
	listKnowledgeDuplicateCandidates,
	listKnowledgeIndexBackups,
	listKnowledgeIndexFailuresFor,
	listKnowledgeVersionRelations,
	listKnowledgeVersions,
	queryKnowledge,
	rebuildKnowledgeIndexes,
	recoverKnowledgeIndexJobs,
	reindexKnowledgeDocument,
	resolveKnowledgeDuplicate,
	restoreKnowledgeIndex,
	restoreKnowledgeVersion,
	retryFailedKnowledgeIndexes,
	syncKnowledgeIndexes,
} from "./query/knowledge-search.js";
export {
	deleteWikiPage,
	ensureKnowledgeDirs,
	failuresPath,
	generatePageId,
	hashContent,
	indexesDir,
	indexMapPath,
	isKnowledgeInternalArtifact,
	manifestPath,
	processingRecordsCwd,
	pruneEmptyWikiDirs,
	rawsDir,
	rawsExists,
	readFailures,
	readManifest,
	readTagsIndex,
	readWikiDocumentId,
	type ScannedWikiPage,
	scanRaws,
	scanWikiPages,
	tagsPath,
	type WikiScanResult,
	wikiDir,
	writeFailures,
	writeIndexMap,
	writeManifest,
	writeTagsIndex,
	writeWikiPage,
} from "./storage/file-knowledge-store.js";
export {
	createKnowledgePageWriter,
	type KnowledgePageWriter,
	type WritePageRequest,
	type WritePageResult,
	writeKnowledgePage,
} from "./writer/knowledge-page-writer.js";
