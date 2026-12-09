/**
 * Bundle v2 的纯逻辑层：成员依赖展开、安装顺序、状态派生。
 * 不碰 IPC、不碰 React；主进程和渲染层都能用同一套语义做判断。
 */
import type { AbilityMember, BundleMemberRequirement } from "@shared/lib/api";
import type { AbilityItem, BundleAbility } from "../types";

export type BundleStatus = "uninstalled" | "partial" | "installed" | "needs_setup" | "ready" | "degraded";

export type BundlePlanIssueReason = "missing" | "conflict" | "incompatible" | "cycle";

export interface BundlePlanIssue {
	/** `${type}:${slug}`；整体性问题（如 bundle 自身版本）用 `bundle:${slug}`。 */
	id: string;
	reason: BundlePlanIssueReason;
	message: string;
}

export interface BundleInstallPlan {
	/** 依赖在前、使用者在后的安装顺序；已安装且无需更新的成员不在其中。 */
	members: AbilityItem[];
	/** 必选成员（含用户勾选触发补齐的成员）id。 */
	requiredIds: string[];
	optionalIds: string[];
	setupGroups: string[];
	issues: BundlePlanIssue[];
}

function memberKey(type: string, slug: string): string {
	return `${type}:${slug}`;
}

/** v1 bundle 的成员全部可选；required 语义只在 configVersion >= 2 时生效。 */
export function isRequiredMember(bundle: BundleAbility, declaration: AbilityMember): boolean {
	return (bundle.market?.configVersion ?? 1) >= 2 && declaration.required !== false;
}

function resolveMember(
	bundle: BundleAbility,
	catalog: readonly AbilityItem[] | undefined,
	requirement: BundleMemberRequirement,
): AbilityItem | undefined {
	const local = bundle.memberItems.find((item) => item.type === requirement.type && item.slug === requirement.slug);
	if (local) return local;
	return catalog?.find((item) => item.type === requirement.type && item.slug === requirement.slug);
}

/** 声明版本不低于 bundle 协议时才算兼容；旧包补上 v2 字段后不会静默降级。 */
export function isMemberCompatible(bundle: BundleAbility, member: AbilityItem): boolean {
	const bundleConfigVersion = bundle.market?.configVersion ?? 1;
	const memberConfigVersion = member.market?.configVersion ?? 1;
	return memberConfigVersion <= Math.max(bundleConfigVersion, 1);
}

function satisfies(item: AbilityItem): boolean {
	return item.readonly || (item.installed && !item.needsUpdate);
}

/**
 * 展开 selected（未传则按 installPolicy 决定全集）的依赖闭包，并拓扑排序。
 * 必选成员永远补齐；找不到成员或发生循环时记录 issue，不抛异常，方便 UI 显示具体成员。
 */
export function planBundleInstall(
	bundle: BundleAbility,
	catalog: readonly AbilityItem[] = [],
	selectedIds?: ReadonlySet<string>,
): BundleInstallPlan {
	const issues: BundlePlanIssue[] = [];
	const declared: AbilityMember[] = bundle.members ?? [];
	const selected = selectedIds ?? new Set<string>();
	// v1 包没有 installPolicy：保留原来的「用户勾选哪些装哪些」语义。
	const policy =
		bundle.market?.config?.installPolicy ?? ((bundle.market?.configVersion ?? 1) >= 2 ? "all" : "selection");
	const requiredIds: string[] = [];
	const optionalIds: string[] = [];

	const seeds: AbilityItem[] = [];
	for (const declaration of declared) {
		const resolved = bundle.memberItems.find(
			(item) => item.type === declaration.type && item.slug === declaration.slug,
		);
		if (!resolved) {
			issues.push({
				id: memberKey(declaration.type, declaration.slug),
				reason: "missing",
				message: `Bundle member not found: ${declaration.slug}`,
			});
			continue;
		}
		const required = isRequiredMember(bundle, declaration);
		const chosen =
			required ||
			(policy === "selection" ? selected.has(resolved.id) : policy === "all" || selected.has(resolved.id));
		if (required) requiredIds.push(resolved.id);
		else optionalIds.push(resolved.id);
		if (chosen) seeds.push(resolved);
	}

	const ordered: AbilityItem[] = [];
	const state = new Map<string, "visiting" | "done">();
	const visit = (item: AbilityItem, declaration?: AbilityMember): void => {
		const key = item.id;
		if (state.get(key) === "done") return;
		if (state.get(key) === "visiting") {
			issues.push({ id: key, reason: "cycle", message: `Bundle dependency cycle: ${item.slug}` });
			return;
		}
		state.set(key, "visiting");
		if (item.installConflictIds?.length) {
			issues.push({ id: key, reason: "conflict", message: `Bundle member source conflict: ${item.slug}` });
		}
		if (!isMemberCompatible(bundle, item)) {
			issues.push({ id: key, reason: "incompatible", message: `Bundle member version incompatible: ${item.slug}` });
		}
		for (const requirement of declaration?.requires ?? []) {
			const dependency = resolveMember(bundle, catalog, requirement);
			if (!dependency) {
				issues.push({
					id: memberKey(requirement.type, requirement.slug),
					reason: "missing",
					message: `Bundle dependency not found: ${requirement.slug}`,
				});
				continue;
			}
			const depDeclaration =
				declared.find((entry) => entry.slug === requirement.slug && entry.type === requirement.type) ??
				(null as AbilityMember | null);
			visit(dependency, depDeclaration ?? undefined);
		}
		state.set(key, "done");
		if (!satisfies(item)) ordered.push(item);
	};
	for (const item of seeds) {
		const declaration = declared.find((entry) => entry.slug === item.slug && entry.type === item.type);
		visit(item, declaration);
	}

	const setupGroups = [
		...new Set(declared.map((entry) => entry.setupGroup).filter((value): value is string => !!value)),
	];
	return {
		members: ordered,
		requiredIds: [...new Set(requiredIds)],
		optionalIds: [...new Set(optionalIds)].filter((id) => !requiredIds.includes(id)),
		setupGroups,
		issues,
	};
}

/** Bundle 本身没有产物：状态全部由成员的安装、授权和版本情况派生。 */
export function deriveBundleStatus(bundle: BundleAbility, issues: readonly BundlePlanIssue[] = []): BundleStatus {
	const declared = bundle.members ?? [];
	if (declared.length === 0) return "uninstalled";
	if (
		issues.some((issue) => issue.reason === "conflict" || issue.reason === "incompatible" || issue.reason === "cycle")
	) {
		return "degraded";
	}
	const members = bundle.memberItems;
	if (members.length !== declared.length || issues.some((issue) => issue.reason === "missing")) {
		return members.some((item) => item.installed) ? "partial" : "uninstalled";
	}
	if (members.every((item) => !item.installed && !item.readonly)) return "uninstalled";
	if (members.some((item) => !item.installed && !item.readonly)) return "partial";
	if (issues.some((issue) => issue.reason === "missing")) return "degraded";
	if (members.some((item) => item.installed && item.setupRequired)) return "needs_setup";
	if (members.some((item) => item.installed && item.needsUpdate)) return "degraded";
	if (members.some((item) => item.installed && !item.enabled)) return "installed";
	return "ready";
}
