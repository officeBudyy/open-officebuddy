import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@astravia-org/ui";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { isRequiredMember, planBundleInstall } from "../../lib/bundle-plan";
import type { AbilityItem, BundleAbility } from "../../types";
import { AbilityIcon } from "../AbilityIcon";

/** 角色与依赖都是声明信息，不参与安装判定；必选/授权状态才影响勾选。 */
function dependencyLabel(bundle: BundleAbility, slug: string, prefix: string): string {
	const names = bundle.members
		.filter((member) => member.requires?.some((requirement) => requirement.slug === slug))
		.map((member) => bundle.memberItems.find((item) => item.slug === member.slug)?.title ?? member.slug);
	return names.length ? `${prefix} ${names.join(", ")}` : "";
}

export function BundleInstallDialog({
	bundle,
	open,
	onOpenChange,
	onConfirm,
	failureIds = [],
}: {
	bundle: BundleAbility;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onConfirm: (members: AbilityItem[], options?: { keepPartial?: boolean }) => void;
	failureIds?: readonly string[];
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const rows = useMemo(
		() =>
			bundle.members.map((declared) => ({
				declared,
				resolved: bundle.memberItems.find(
					(candidate) => candidate.type === declared.type && candidate.slug === declared.slug,
				),
			})),
		[bundle.members, bundle.memberItems],
	);
	const selectable = rows
		.map(({ resolved }) => resolved)
		.filter(
			(member): member is AbilityItem =>
				Boolean(member && !member.readonly && (!member.installed || member.needsUpdate)),
		);
	const requiredIds = new Set(
		rows
			.filter(({ declared }) => isRequiredMember(bundle, declared))
			.map(({ resolved }) => resolved?.id)
			.filter((id): id is string => Boolean(id)),
	);
	const selectableIds = selectable.map((member) => member.id).join(",");
	const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set<string>());

	useEffect(() => {
		if (!open) return;
		setSelected(new Set(selectableIds ? selectableIds.split(",") : []));
	}, [open, selectableIds]);

	const toggle = (id: string): void => {
		setSelected((previous) => {
			const next = new Set(previous);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const confirm = (keepPartial: boolean): void => {
		const chosen = new Set([...selected, ...requiredIds]);
		const members = planBundleInstall(bundle, bundle.memberItems, chosen).members;
		onConfirm(members, { keepPartial });
		onOpenChange(false);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-lg">
				<DialogHeader>
					<DialogTitle>{t("bundle.install.title")}</DialogTitle>
					<DialogDescription>{t("bundle.install.description", { name: bundle.title })}</DialogDescription>
				</DialogHeader>

				{failureIds.length > 0 ? (
					<div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
						{t("bundle.install.failed", {
							names: failureIds
								.map((id) => bundle.memberItems.find((item) => item.id === id)?.title ?? id)
								.join(", "),
						})}
					</div>
				) : null}

				{rows.length === 0 ? (
					<p className="text-[12px] text-muted-foreground">{t("bundle.install.nothing")}</p>
				) : (
					<ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
						{rows.map(({ declared, resolved }) => {
							const required = isRequiredMember(bundle, declared);
							const canSelect = Boolean(
								resolved && !resolved.readonly && (!resolved.installed || resolved.needsUpdate),
							);
							const checked = required || !canSelect || selected.has(resolved?.id ?? "");
							const id = resolved?.id ?? `${declared.type}:${declared.slug}`;
							const dependency = dependencyLabel(bundle, declared.slug, t("bundle.dependencyOf"));
							const failed = failureIds.includes(id);
							return (
								<li key={id}>
									<label className="flex items-start gap-3 rounded-lg border border-border/50 px-2.5 py-2 has-[:enabled]:cursor-pointer has-[:enabled]:hover:bg-accent/50">
										<input
											type="checkbox"
											className="mt-1 h-3.5 w-3.5 accent-[var(--primary)]"
											checked={checked}
											disabled={required || !canSelect}
											onChange={() => resolved && toggle(resolved.id)}
										/>
										<AbilityIcon
											icon={resolved?.icon ?? declared.icon}
											type={declared.type}
											className="h-8 w-8"
											iconClassName="h-4 w-4"
										/>
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-1.5">
												<p className="truncate text-[12px] text-foreground">
													{resolved?.title || declared.name || declared.slug}
												</p>
												{declared.role ? (
													<span className="rounded-full bg-accent/60 px-1.5 py-0.5 text-[10px] text-muted-foreground/80">
														{t(`bundle.role.${declared.role}`)}
													</span>
												) : null}
												{required ? (
													<span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
														{t("bundle.required")}
													</span>
												) : null}
												{declared.setupGroup ? (
													<span className="rounded-full bg-accent/60 px-1.5 py-0.5 text-[10px] text-muted-foreground/80">
														{t("bundle.setupGroup", { name: declared.setupGroup })}
													</span>
												) : null}
											</div>
											<p className="text-[10px] text-muted-foreground/70">
												{!resolved
													? t("bundle.missing")
													: resolved.needsUpdate
														? t("status.updateAvailable")
														: resolved.installed || resolved.readonly
															? t("bundle.memberInstalled")
															: t("bundle.memberNotInstalled")}
												{dependency ? ` · ${dependency}` : ""}
												{resolved?.setupRequired ? ` · ${t("bundle.needsSetup")}` : ""}
												{failed ? ` · ${t("bundle.failed")}` : ""}
											</p>
										</div>
									</label>
								</li>
							);
						})}
					</ul>
				)}

				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						{t("actions.cancel")}
					</Button>
					{failureIds.length > 0 ? (
						<Button variant="outline" onClick={() => confirm(true)}>
							{t("bundle.install.continue")}
						</Button>
					) : null}
					<Button
						variant="primary"
						disabled={selected.size === 0 && requiredIds.size === 0}
						onClick={() => confirm(false)}
					>
						{t("bundle.install.confirm", {
							count: new Set([...selected, ...requiredIds]).size,
						})}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
