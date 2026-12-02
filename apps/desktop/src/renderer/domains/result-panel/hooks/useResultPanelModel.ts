import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { useCallback, useEffect, useMemo, useState } from "react";
import { deriveSessionArtifacts } from "../artifact-projection";
import { RESULT_PANEL_SELECTION_STORAGE_PREFIX } from "../constants";
import type { ResultFile, ResultFileKind, ResultFileKindFilter, ResultPanelView } from "../types";

function readPersistedSelection(workspaceId: string): string | null {
	try {
		return localStorage.getItem(`${RESULT_PANEL_SELECTION_STORAGE_PREFIX}${workspaceId}`);
	} catch {
		return null;
	}
}

export interface UseResultPanelModelOptions {
	readonly messages: readonly ChatConversationItem[];
	readonly cwd: string | null;
	readonly workspaceId: string;
}

function matchesKind(file: { extension: string; kind: ResultFileKind }, filter: ResultFileKindFilter): boolean {
	if (filter === "all") return true;
	// 无扩展名文件只在「全部」里出现，避免 other 桶被无后缀文件淹没。
	return file.extension !== "" && file.kind === filter;
}

/**
 * 结果区状态机：产物推导、三视图切换、搜索/类型筛选、选中与恢复。
 *
 * 选中的文件按 workspaceId 持久化（重新打开会话仍回到上次看的文件）；
 * 恢复后文件已不在本轮产物里时不自动清空，由视图层显示「文件已不存在」提示，
 * 避免把用户正在看的文件悄悄换掉。
 */
export function useResultPanelModel({ messages, cwd, workspaceId }: UseResultPanelModelOptions) {
	const [view, setView] = useState<ResultPanelView>("artifacts");
	const [kindFilter, setKindFilter] = useState<ResultFileKindFilter>("all");
	const [search, setSearch] = useState("");
	const [selectedPath, setSelectedPath] = useState<string | null>(() => readPersistedSelection(workspaceId));

	useEffect(() => {
		setSelectedPath(readPersistedSelection(workspaceId));
	}, [workspaceId]);

	const artifacts = useMemo(() => deriveSessionArtifacts(messages, cwd), [messages, cwd]);

	const selectFile = useCallback(
		(path: string) => {
			setSelectedPath(path);
			try {
				localStorage.setItem(`${RESULT_PANEL_SELECTION_STORAGE_PREFIX}${workspaceId}`, path);
			} catch {
				// ignore quota / private mode
			}
		},
		[workspaceId],
	);

	const clearSelection = useCallback(() => {
		setSelectedPath(null);
		try {
			localStorage.removeItem(`${RESULT_PANEL_SELECTION_STORAGE_PREFIX}${workspaceId}`);
		} catch {
			// ignore quota / private mode
		}
	}, [workspaceId]);

	const filteredArtifacts = useMemo(() => {
		const keyword = search.trim().toLowerCase();
		return artifacts.filter((file) => {
			if (!matchesKind(file, kindFilter)) return false;
			if (keyword === "") return true;
			return file.name.toLowerCase().includes(keyword) || file.path.toLowerCase().includes(keyword);
		});
	}, [artifacts, kindFilter, search]);

	const selectedFile = useMemo(
		() => artifacts.find((file) => file.path === selectedPath) ?? null,
		[artifacts, selectedPath],
	);

	const selectionMissing = selectedPath !== null && selectedFile === null;

	const previewItems = useMemo(
		() => filteredArtifacts.map((file) => ({ name: file.name, path: file.path })),
		[filteredArtifacts],
	);
	const previewIndex = previewItems.findIndex((item) => item.path === selectedPath);

	return {
		view,
		setView,
		search,
		setSearch,
		kindFilter,
		setKindFilter,
		artifacts,
		filteredArtifacts,
		selectedPath,
		selectedFile,
		selectionMissing,
		selectFile,
		clearSelection,
		previewItems,
		previewIndex,
	} as const;
}

export function countByChange(artifacts: readonly ResultFile[]): { added: number; modified: number } {
	let added = 0;
	let modified = 0;
	for (const file of artifacts) {
		if (file.change === "added") added += 1;
		else modified += 1;
	}
	return { added, modified };
}
