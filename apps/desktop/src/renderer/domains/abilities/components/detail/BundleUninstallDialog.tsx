import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@astravia-org/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AbilityItem, BundleAbility } from "../../types";
import { AbilityIcon } from "../AbilityIcon";

/**
 * bundle 卸载确认：列出将被卸载的成员、依赖影响，并支持逐项取消勾选。
 * bundle 本身无产物，卸载即「批量卸载选中的成员」。
 */
export function BundleUninstallDialog({
	bundle,
	bundles = [],
	open,
	onOpenChange,
	onConfirm,
}: {
	bundle: BundleAbility;
	bundles?: readonly BundleAbility[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onConfirm: (members: AbilityItem[]) => void;
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const removable = bundle.memberItems.filter((member) => member.installed && !member.readonly);
	const removableIds = removable.map((member) => member.id).join(",");
	const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set<string>());

	useEffect(() => {
		if (!open) return;
		setSelected(new Set(removableIds ? removableIds.split(",") : []));
	}, [open, removableIds]);

	const toggle = (id: string): void => {
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	// 同 bundle 内依赖这个成员的其它成员，以及其它 bundle 引用它的成员，都会受影响。
	const stillInstalled = (item: AbilityItem): boolean => item.installed && !selected.has(item.id);
	const dependents = bundle.members
		.filter((declared) =>
			bundle.members.some(
				(source) =>
					selected.has(`${bundle.memberItems.find((item) => item.slug === source.slug)?.id ?? ""}`) &&
					source.required !== false &&
					declared.requires?.some((requirement) => requirement.slug === source.slug),
			),
		)
		.map((declared) => bundle.memberItems.find((item) => item.slug === declared.slug))
		.filter((item): item is AbilityItem => Boolean(item && stillInstalled(item)));
	const impactedBundles = bundles.filter(
		(candidate) =>
			candidate.id !== bundle.id &&
			candidate.memberItems.some((member) => selected.has(member.id) && member.installed),
	);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle>{t("bundle.uninstall.title")}</DialogTitle>
					<DialogDescription>{t("bundle.uninstall.description", { name: bundle.title })}</DialogDescription>
				</DialogHeader>

				{dependents.length > 0 || impactedBundles.length > 0 ? (
					<div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
						{dependents.length > 0
							? t("bundle.uninstall.dependents", { names: dependents.map((item) => item.title).join(", ") })
							: null}
						{impactedBundles.length > 0
							? ` ${t("bundle.uninstall.otherBundles", { names: impactedBundles.map((item) => item.title).join(", ") })}`
							: null}
					</div>
				) : null}

				{removable.length === 0 ? (
					<p className="text-[12px] text-muted-foreground">{t("bundle.uninstall.nothing")}</p>
				) : (
					<ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
						{removable.map((member) => (
							<li key={member.id}>
								<label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/50 px-2.5 py-2 hover:bg-accent/50">
									<input
										type="checkbox"
										className="h-3.5 w-3.5 accent-[var(--primary)]"
										checked={selected.has(member.id)}
										onChange={() => toggle(member.id)}
									/>
									<AbilityIcon
										icon={member.icon}
										type={member.type}
										className="h-8 w-8"
										iconClassName="h-4 w-4"
									/>
									<span className="min-w-0 flex-1 truncate text-[12px] text-foreground">{member.title}</span>
								</label>
							</li>
						))}
					</ul>
				)}

				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						{t("actions.cancel")}
					</Button>
					{removable.length > 1 ? (
						<Button
							variant="outline"
							disabled={removable.length === 0}
							onClick={() => {
								onConfirm(removable);
								onOpenChange(false);
							}}
						>
							{t("bundle.uninstall.all")}
						</Button>
					) : null}
					<Button
						variant="destructive"
						disabled={selected.size === 0}
						onClick={() => {
							onConfirm(removable.filter((member) => selected.has(member.id)));
							onOpenChange(false);
						}}
					>
						{t("bundle.uninstall.confirm", { count: selected.size })}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
