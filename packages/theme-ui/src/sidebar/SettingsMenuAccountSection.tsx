import type { JSX } from "react";
import { SettingsMenuActionButton } from "./SettingsMenuActionButton";

export interface SettingsMenuAccountSectionProps {
	loggedIn: boolean;
	displayName?: string;
	avatarUrl?: string;
	email?: string;
	planLabel?: string;
	planName?: string;
	balanceLabel?: string;
	balanceText?: string;
	loginLabel: string;
	logoutLabel: string;
	onLogin: () => void;
	onLogout: () => void;
}

export function SettingsMenuAccountSection({
	loggedIn,
	displayName,
	avatarUrl,
	email,
	planLabel,
	planName,
	balanceLabel,
	balanceText,
	loginLabel,
	logoutLabel,
	onLogin,
	onLogout,
}: SettingsMenuAccountSectionProps): JSX.Element {
	if (loggedIn) {
		return (
			<div>
				<div className="mx-2 my-2 flex min-w-0 items-center gap-2.5">
				{avatarUrl ? <img src={avatarUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" /> : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-[15px] text-foreground">{displayName?.slice(0, 1)}</span>}
				<div className="min-w-0">
					<div className="truncate text-[13px] font-medium text-foreground">{displayName}</div>
					{email && <div className="truncate text-[11px] text-muted-foreground">{email}</div>}
				</div>
				</div>
				{balanceLabel && <div className="mx-2 my-2 rounded-lg bg-accent/50 px-3 py-2">
					{planLabel && planName && <div className="flex justify-between gap-2 text-[11px] text-muted-foreground"><span>{planLabel}</span><span className="truncate">{planName}</span></div>}
					<div className="flex items-center justify-between gap-2 text-[12px]"><span className="text-muted-foreground">{balanceLabel}</span><span className="font-semibold tabular-nums text-foreground">{balanceText}</span></div>
				</div>}
				<SettingsMenuActionButton icon="icon-[solar--logout-2-linear]" onClick={onLogout}>
					{logoutLabel}
				</SettingsMenuActionButton>
			</div>
		);
	}

	return (
		<SettingsMenuActionButton icon="icon-[solar--login-2-linear]" onClick={onLogin}>
			{loginLabel}
		</SettingsMenuActionButton>
	);
}
