import type {
	KnowledgeVersionDiffRowView,
	KnowledgeVersionHistoryDialogViewLabels,
	KnowledgeVersionRelationView,
	KnowledgeVersionRowView,
} from "@astravia-org/theme-ui/knowledge";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface VersionHistoryTarget {
	/** wiki 绝对路径——用于解析 documentId。 */
	wikiPath: string;
	/** 展示用文件名。 */
	name: string;
}

const RELATION_LABELS: Record<string, string> = {
	supersedes: "替代",
	amends: "修订",
	supplements: "补充",
	interprets: "解释",
	revokes: "撤销",
	references: "引用",
	duplicate_candidate: "重复候选",
};

const STATUS_LABELS: Record<string, string> = {
	active: "当前有效",
	superseded: "已被替代",
	expired: "已过期",
	revoked: "已撤销",
	draft: "草稿",
	pending_review: "待确认",
};

/** 政策版本历史对话框的数据与操作。documentId 解析失败时进入 notIndexed 状态。 */
export function useKnowledgeVersionHistoryModel(target: VersionHistoryTarget, onClose: () => void) {
	const { t } = useTranslation(["settings", "common"]);
	const [documentId, setDocumentId] = useState<string | null | undefined>(undefined);
	const [versions, setVersions] = useState<KnowledgeVersionRowView[]>([]);
	const [relations, setRelations] = useState<KnowledgeVersionRelationView[]>([]);
	const [diff, setDiff] = useState<KnowledgeVersionDiffRowView[] | null>(null);
	const [fromId, setFromId] = useState<string | null>(null);
	const [toId, setToId] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setBusy(true);
		setError(null);
		try {
			const resolved = await window.astravia.knowledge.resolveDocumentId(target.wikiPath);
			setDocumentId(resolved);
			if (!resolved) return;
			const [list, rels] = await Promise.all([
				window.astravia.knowledge.listVersions(resolved),
				window.astravia.knowledge.listVersionRelations(resolved),
			]);
			setVersions(
				list.map((version) => ({
					id: version.id,
					versionNo: version.versionNo,
					status: version.status,
					statusLabel: STATUS_LABELS[version.status] ?? version.status,
					revisionLabel: version.revisionLabel,
					effectiveFrom: version.effectiveFrom,
					effectiveTo: version.effectiveTo,
				})),
			);
			const idToLabel = new Map(
				list.map((version) => [version.id, version.revisionLabel ?? `v${version.versionNo}`]),
			);
			setRelations(
				rels.map((relation) => ({
					id: `${relation.versionId}:${relation.relatedVersionId}:${relation.relationType}`,
					label: `${idToLabel.get(relation.versionId) ?? relation.versionId} → ${
						idToLabel.get(relation.relatedVersionId) ?? relation.relatedVersionId
					}`,
					typeLabel: RELATION_LABELS[relation.relationType] ?? relation.relationType,
					note: relation.note,
				})),
			);
			setFromId(null);
			setToId(null);
			setDiff(null);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}, [target.wikiPath]);

	useEffect(() => {
		void load();
	}, [load]);

	const mutate = useCallback(
		async (action: () => Promise<void>) => {
			setBusy(true);
			setError(null);
			try {
				await action();
				await load();
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const onSetCurrent = useCallback(
		(versionId: string) =>
			void mutate(() => window.astravia.knowledge.confirmVersion({ versionId, status: "active" })),
		[mutate],
	);
	const onConfirm = useCallback(
		(versionId: string) =>
			void mutate(() => window.astravia.knowledge.confirmVersion({ versionId, status: "pending_review" })),
		[mutate],
	);
	const onRevoke = useCallback(
		(versionId: string) =>
			void mutate(() => window.astravia.knowledge.confirmVersion({ versionId, status: "revoked" })),
		[mutate],
	);
	const onRestore = useCallback(
		(versionId: string) => void mutate(() => window.astravia.knowledge.restoreVersion({ versionId })),
		[mutate],
	);

	/** 点版本号：先选 from，再选 to，第三次重新从 from 开始。 */
	const onPickCompare = useCallback((versionId: string) => {
		setDiff(null);
		setFromId((prevFrom) => {
			if (prevFrom === null || prevFrom === versionId) {
				setToId(null);
				return versionId;
			}
			setToId(versionId);
			return prevFrom;
		});
	}, []);

	const onRunCompare = useCallback(() => {
		if (!fromId || !toId) return;
		void (async () => {
			setBusy(true);
			setError(null);
			try {
				const result = await window.astravia.knowledge.compareVersions({
					fromVersionId: fromId,
					toVersionId: toId,
				});
				setDiff([
					...result.added.map((heading) => ({ kind: "added" as const, heading })),
					...result.removed.map((heading) => ({ kind: "removed" as const, heading })),
					...result.modified.map((item) => ({
						kind: "modified" as const,
						heading: item.heading,
						before: item.before,
						after: item.after,
					})),
				]);
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				setBusy(false);
			}
		})();
	}, [fromId, toId]);

	const rows = useMemo(
		() =>
			versions.map((version) => ({
				...version,
				compareSlot: version.id === fromId ? ("from" as const) : version.id === toId ? ("to" as const) : undefined,
			})),
		[versions, fromId, toId],
	);

	const labels = useMemo(
		(): KnowledgeVersionHistoryDialogViewLabels => ({
			title: t("kbVersionsTitle", { name: target.name }),
			close: t("common:actions.close"),
			empty: t("kbVersionsEmpty"),
			notIndexed: t("kbVersionsNotIndexed"),
			versionColumn: t("kbVersionsColumnVersion"),
			statusColumn: t("kbVersionsColumnStatus"),
			effectiveColumn: t("kbVersionsColumnEffective"),
			actionsColumn: t("kbVersionsColumnActions"),
			setCurrent: t("kbVersionsSetCurrent"),
			restore: t("kbVersionsRestore"),
			confirm: t("kbVersionsConfirm"),
			revoke: t("kbVersionsRevoke"),
			relationsTitle: t("kbVersionsRelationsTitle"),
			relationsEmpty: t("kbVersionsRelationsEmpty"),
			compareTitle: t("kbVersionsCompareTitle"),
			compareFrom: t("kbVersionsCompareFrom"),
			compareTo: t("kbVersionsCompareTo"),
			compareRun: t("kbVersionsCompareRun"),
			compareEmpty: t("kbVersionsCompareEmpty"),
			diffAdded: t("kbVersionsDiffAdded"),
			diffRemoved: t("kbVersionsDiffRemoved"),
			diffModified: t("kbVersionsDiffModified"),
			diffBefore: t("kbVersionsDiffBefore"),
			diffAfter: t("kbVersionsDiffAfter"),
			selectTwo: t("kbVersionsSelectTwo"),
			noRange: t("kbVersionsNoRange"),
		}),
		[t, target.name],
	);

	return {
		labels,
		rows,
		relations,
		diff,
		notIndexed: documentId === null,
		loading: documentId === undefined || busy,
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
	};
}
