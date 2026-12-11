import { KnowledgeVersionHistoryDialogView } from "@astravia-org/theme-ui/knowledge";
import { useKnowledgeVersionHistoryModel, type VersionHistoryTarget } from "../hooks/useKnowledgeVersionHistoryModel";

interface KnowledgeVersionHistoryDialogProps {
	target: VersionHistoryTarget;
	onClose: () => void;
}

/** 政策版本历史对话框：host 负责数据加载与 i18n，view 只负责展示。 */
export function KnowledgeVersionHistoryDialog({
	target,
	onClose,
}: KnowledgeVersionHistoryDialogProps): JSX.Element {
	const model = useKnowledgeVersionHistoryModel(target, onClose);

	return (
		<KnowledgeVersionHistoryDialogView
			title={model.labels.title}
			versions={model.rows}
			relations={model.relations}
			diff={model.diff}
			notIndexed={model.notIndexed}
			loading={model.loading}
			error={model.error ?? undefined}
			fromId={model.fromId}
			toId={model.toId}
			onClose={onClose}
			onSetCurrent={model.onSetCurrent}
			onRestore={model.onRestore}
			onConfirm={model.onConfirm}
			onRevoke={model.onRevoke}
			onPickCompare={model.onPickCompare}
			onRunCompare={model.onRunCompare}
			labels={model.labels}
		/>
	);
}
