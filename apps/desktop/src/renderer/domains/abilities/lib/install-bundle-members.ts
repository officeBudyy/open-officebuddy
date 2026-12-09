import type { AbilityItem } from "../types";

export type InstallOutcome = "installed" | "needs-setup" | "skipped";

export interface BundleInstallFailure {
	item: AbilityItem;
	error: unknown;
}

export interface BundleInstallResult {
	installedCount: number;
	/** 装完仍需用户完成授权/填密钥的成员；不再因它们中断后续安装。 */
	setupItems: AbilityItem[];
	/** @deprecated 兼容旧调用方；等价于 setupItems[0]。 */
	setupItem?: AbilityItem;
	failed: BundleInstallFailure[];
	/** 本次真正尝试且成功的成员 id；「继续安装」时用于确认进度。 */
	completedIds: string[];
	status: "completed" | "partial" | "rolled-back";
}

export interface BundleInstallOptions {
	/** 失败时回滚本次已安装的成员；未提供则保留成功部分并进入 partial。 */
	onRollback?: (item: AbilityItem) => Promise<void>;
	/** true = 明确选择保留成功部分（继续安装 / 重试时常用）。 */
	keepPartial?: boolean;
}

/**
 * Bundle 安装执行器：预检查交给 planner，这里只负责顺序执行、授权不中断、
 * 失败回滚以及可继续安装的状态返回。
 */
export async function installSelectedBundleMembers(
	members: AbilityItem[],
	installOne: (item: AbilityItem) => Promise<InstallOutcome>,
	options: BundleInstallOptions = {},
): Promise<BundleInstallResult> {
	const seen = new Set<string>();
	const setupItems: AbilityItem[] = [];
	const failed: BundleInstallFailure[] = [];
	const completedIds: string[] = [];
	const installedThisRun: AbilityItem[] = [];

	for (const member of members) {
		if (seen.has(member.id)) continue;
		seen.add(member.id);
		if (member.readonly || (member.installed && !member.needsUpdate)) continue;
		try {
			const outcome = await installOne(member);
			if (outcome === "needs-setup") {
				setupItems.push(member);
				continue;
			}
			if (outcome === "installed") {
				installedThisRun.push(member);
				completedIds.push(member.id);
			}
		} catch (error: unknown) {
			failed.push({ item: member, error });
		}
	}

	if (failed.length > 0 && options.onRollback && !options.keepPartial) {
		for (const item of [...installedThisRun].reverse()) {
			try {
				await options.onRollback(item);
			} catch {
				// 回滚失败不能覆盖原始错误；上层仍能看到 failed 明细并用 partial 状态继续。
			}
		}
		return {
			installedCount: 0,
			setupItems,
			setupItem: setupItems[0],
			failed,
			completedIds: [],
			status: "rolled-back",
		};
	}

	return {
		installedCount: installedThisRun.length,
		setupItems,
		setupItem: setupItems[0],
		failed,
		completedIds,
		status: failed.length > 0 ? "partial" : "completed",
	};
}
