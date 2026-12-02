import type { FsFileRef } from "@preload/fs-types";
import { useEffect, useMemo, useState } from "react";
import { classifyFileKind } from "../artifact-projection";
import type { ResultFileKind, ResultFileKindFilter, ResultWorkspaceFile } from "../types";

export type WorkspaceFilesState = "noWorkspace" | "loading" | "error" | "ready";

function fileKind(name: string): { kind: ResultFileKind; hasExtension: boolean } {
	const dotIndex = name.lastIndexOf(".");
	const hasExtension = dotIndex > 0;
	return { kind: classifyFileKind(hasExtension ? name.slice(dotIndex + 1).toLowerCase() : ""), hasExtension };
}

/**
 * 「工作区文件」视图的数据源：递归列出会话工作区（跳过隐藏/重型目录，上限由主进程控制），
 * 叠加 git 状态徽标；搜索与类型筛选在渲染进程本地做，不重复请求文件系统。
 */
export function useWorkspaceFilesModel(cwd: string | null, filter: ResultFileKindFilter, search: string) {
	const [state, setState] = useState<WorkspaceFilesState>(cwd === null ? "noWorkspace" : "loading");
	const [entries, setEntries] = useState<readonly FsFileRef[]>([]);
	const [gitStatus, setGitStatus] = useState<Record<string, string>>({});

	useEffect(() => {
		if (cwd === null) {
			setState("noWorkspace");
			setEntries([]);
			setGitStatus({});
			return;
		}
		let cancelled = false;
		setState("loading");
		void (async () => {
			try {
				const [files, status] = await Promise.all([
					window.astravia.fs.listFilesRecursive(cwd),
					window.astravia.fs.gitStatus(cwd).catch(() => ({})),
				]);
				if (cancelled) return;
				setEntries(files);
				setGitStatus(status);
				setState("ready");
			} catch {
				if (cancelled) return;
				setState("error");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [cwd]);

	const files = useMemo<ResultWorkspaceFile[]>(() => {
		const keyword = search.trim().toLowerCase();
		const projected: Array<ResultWorkspaceFile & { hasExtension: boolean }> = entries.map((entry) => {
			const { kind, hasExtension } = fileKind(entry.name);
			return {
				path: entry.path,
				name: entry.name,
				relPath: entry.relPath,
				kind,
				gitStatus: gitStatus[entry.path],
				hasExtension,
			};
		});
		return projected
			.filter((file) => {
				// 无扩展名文件只在「全部」里出现，避免 other 桶被无关文件淹没。
				if (filter !== "all" && (!file.hasExtension || file.kind !== filter)) return false;
				if (keyword === "") return true;
				return file.name.toLowerCase().includes(keyword) || file.relPath.toLowerCase().includes(keyword);
			})
			.sort((left, right) => left.relPath.localeCompare(right.relPath))
			.map(({ hasExtension: _ignored, ...file }) => file);
	}, [entries, filter, gitStatus, search]);

	return { state, files } as const;
}
