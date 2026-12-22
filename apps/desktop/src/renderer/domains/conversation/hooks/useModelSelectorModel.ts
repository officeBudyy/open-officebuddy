import type { ModelSelectorViewProps } from "@astravia-org/theme-ui/chat";
import { fmtMultiplier } from "@astravia-org/theme-ui/shared/MultiplierTag";
import { resolveReasoning } from "@shared/components/ModelSelect/resolveReasoning";
import { type ModelOption, useModelOptions } from "@shared/components/ModelSelect/useModelOptions";
import {
	activeSessionAtom,
	modelSupportsImagesAtom,
	reasoningByModelAtom,
	SELECTED_MODEL_STORAGE_KEY,
	selectedModelAtom,
} from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

export interface ModelSelectorModel {
	empty: boolean;
	viewProps: ModelSelectorViewProps;
}

export interface ModelSelectorScope {
	readonly modelKey: string | null;
	readonly reasoning?: string;
	readonly onModelSelect: (modelKey: string, defaultReasoning?: string) => void;
	readonly onReasoningSelect: (reasoning: string) => void;
}

export function persistSelectedModel(key: string): void {
	try {
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, key);
	} catch {
		// ignore persistence errors (private mode / quota)
	}
}

/** options 尚未加载（如远程 catalog）时，用 modelKey 拼一个最小 option 供触发器展示。 */
function fallbackOptionFromKey(key: string): ModelOption {
	const slash = key.indexOf("/");
	const provider = slash > 0 ? key.slice(0, slash) : key;
	const modelId = slash > 0 ? key.slice(slash + 1) : key;
	return {
		provider,
		modelId,
		displayName: modelId,
		key,
	};
}

/**
 * Combined chat model + reasoning-level picker. Reasoning is per-model: each model remembers
 * its last-chosen level (reasoningByModelAtom) and the value rides the prompt.
 */
export function useModelSelectorModel({
	updateActiveSession = true,
	scope,
}: {
	readonly updateActiveSession?: boolean;
	readonly scope?: ModelSelectorScope;
} = {}): ModelSelectorModel {
	const { t } = useTranslation("common");
	const [globalSelectedModel, setSelectedModel] = useAtom(selectedModelAtom);
	const [reasoningByModel, setReasoningByModel] = useAtom(reasoningByModelAtom);
	const selectedModel = scope ? scope.modelKey : globalSelectedModel;
	const activeSession = useAtomValue(activeSessionAtom);
	const setModelSupportsImages = useSetAtom(modelSupportsImagesAtom);
	const { options, grouped, defaultKey, iconFor, labelFor } = useModelOptions();

	const catalogOption = useMemo(() => options.find((m) => m.key === selectedModel) ?? null, [options, selectedModel]);
	// 有 key 但 catalog 未就绪时仍展示 modelId，避免闪「选择模型」。
	const selectedOption = useMemo(() => {
		if (catalogOption) return catalogOption;
		if (selectedModel) return fallbackOptionFromKey(selectedModel);
		return null;
	}, [catalogOption, selectedModel]);
	// 推理档位只认 catalog 中的真实配置，fallback option 不参与 resolve。
	const resolved = useMemo(() => resolveReasoning(catalogOption), [catalogOption]);

	const menuLevels = useMemo(() => {
		if (!resolved) return [];
		// Responses sends "off" as "none"; only advertise it if the model allows it.
		if (catalogOption?.api === "openai-responses" && catalogOption.reasoningLevels?.length) {
			return resolved.levels;
		}
		if (resolved.levels.includes("none")) {
			return ["none", ...resolved.levels.filter((l) => l !== "none" && l !== "off")];
		}
		return ["off", ...resolved.levels.filter((l) => l !== "off")];
	}, [catalogOption, resolved]);

	const currentLevel = useMemo(() => {
		if (!selectedModel || !resolved) return undefined;
		const remembered = scope ? scope.reasoning : reasoningByModel[selectedModel];
		if (remembered && menuLevels.includes(remembered)) return remembered;
		if (remembered === "off" && menuLevels.includes("none")) return "none";
		if (remembered === "none" && menuLevels.includes("off")) return "off";
		return resolved.default;
	}, [selectedModel, resolved, reasoningByModel, menuLevels, scope]);

	const levelLabel = useCallback(
		(value: string) => t(`modelSelect.reasoningLevel.${value}`, { defaultValue: value }),
		[t],
	);

	// Auto-apply the configured default model when nothing is selected yet.
	useEffect(() => {
		if (!selectedModel && defaultKey) {
			if (scope) {
				const defaultReasoning = resolveReasoning(options.find((option) => option.key === defaultKey))?.default;
				scope.onModelSelect(defaultKey, defaultReasoning);
			} else {
				setSelectedModel(defaultKey);
				persistSelectedModel(defaultKey);
			}
		}
	}, [selectedModel, defaultKey, setSelectedModel, scope, options]);

	// Keep image-support flag in sync with the resolved catalog selection only.
	useEffect(() => {
		if (options.length === 0) return;
		setModelSupportsImages(catalogOption?.supportsImage ?? false);
	}, [options.length, catalogOption, setModelSupportsImages]);

	// Keep the value read by the prompt sender valid after the model's available levels change.
	useEffect(() => {
		if (scope || !selectedModel || !currentLevel) return;
		if (reasoningByModel[selectedModel] !== currentLevel) {
			setReasoningByModel({ ...reasoningByModel, [selectedModel]: currentLevel });
		}
	}, [selectedModel, currentLevel, reasoningByModel, setReasoningByModel, scope]);

	const handleModelSelect = useCallback(
		(key: string) => {
			if (scope) {
				const defaultReasoning = resolveReasoning(options.find((option) => option.key === key))?.default;
				scope.onModelSelect(key, defaultReasoning);
			}
			// 用户手动选择的就是“上次使用的模型”，无论在哪个输入框选的都记为全局新会话偏好；
			// 否则 scoped 选择不落全局，刷新后普通输入框会回到一个早已不可用的旧模型。
			// 已有会话另写 session settings。
			setSelectedModel(key);
			persistSelectedModel(key);
			if (!scope && updateActiveSession && activeSession?.runtimeId) {
				void window.astravia.session.updateSettings(activeSession.runtimeId, { modelKey: key });
			}
		},
		[setSelectedModel, activeSession, updateActiveSession, scope, options],
	);

	/**
	 * 计费倍率标的文案。视图只负责渲染，倍率口径与「免费」措辞留在宿主——
	 * 插件复用同一个视图时不会连带继承宿主的计费文案。
	 */
	const multiplierLabelFor = useCallback(
		(option: { key: string }): string | undefined => {
			const multiplier = options.find((candidate) => candidate.key === option.key)?.multiplier;
			if (!multiplier) return undefined;
			return multiplier.input === 0 && multiplier.output === 0
				? t("modelSelect.free")
				: t("modelSelect.multiplier", { value: fmtMultiplier(multiplier.input) });
		},
		[options, t],
	);

	// 打开模型菜单时按 TTL 后台重校验目录，服务端增删模型无需重启即可看到。
	const handleOpenChange = useCallback((open: boolean) => {
		if (open) void modelCatalog.revalidate();
	}, []);

	const handleReasoningSelect = useCallback(
		(value: string) => {
			if (!selectedModel) return;
			if (scope) scope.onReasoningSelect(value);
			else setReasoningByModel({ ...reasoningByModel, [selectedModel]: value });
		},
		[selectedModel, reasoningByModel, setReasoningByModel, scope],
	);

	return {
		// 已有选中 key 时即使 options 还在加载也展示触发器，避免空白/占位闪烁。
		empty: options.length === 0 && !selectedModel,
		viewProps: {
			currentLevel,
			defaultKey,
			groups: [...grouped.entries()].map(([provider, models]) => ({
				icon: iconFor(provider),
				label: labelFor(provider),
				models,
				provider,
			})),
			labels: {
				clearSearch: t("modelSelect.clearSearch"),
				multiplierLabel: multiplierLabelFor,
				cloudOnly: t("modelSelect.cloudOnly"),
				defaultBadge: t("modelSelect.defaultBadge"),
				levelLabel,
				modelHeader: t("modelSelect.modelHeader"),
				noResults: t("modelSelect.noResults"),
				noResultsHint: t("modelSelect.noResultsHint"),
				placeholder: t("modelSelect.placeholder"),
				reasoningHeader: t("modelSelect.reasoningHeader"),
				searchPlaceholder: t("modelSelect.searchPlaceholder"),
				visionBadge: t("modelSelect.visionBadge"),
			},
			menuLevels,
			onModelSelect: handleModelSelect,
			onOpenChange: handleOpenChange,
			onReasoningSelect: handleReasoningSelect,
			selectedModel: selectedModel ?? undefined,
			selectedOption,
		},
	};
}
