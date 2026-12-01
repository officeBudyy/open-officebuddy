import { SettingsMenuAccountSection as ThemeSettingsMenuAccountSection } from "@astravia-org/theme-ui/sidebar/SettingsMenuAccountSection";
import { useTranslation } from "react-i18next";
import type { SettingsMenuModel } from "./types";

interface SettingsMenuAccountSectionProps {
	model: SettingsMenuModel;
}

export function SettingsMenuAccountSection({ model }: SettingsMenuAccountSectionProps): JSX.Element {
	const { t } = useTranslation("settings");
	return (
		<ThemeSettingsMenuAccountSection
			loggedIn={Boolean(model.user)}
			displayName={model.user?.nickname || model.user?.username || ""}
			avatarUrl={model.user?.avatar || undefined}
			email={model.user?.email || undefined}
			planLabel={model.subscriptionTierName ? t("sidebar.plan") : undefined}
			planName={model.subscriptionTierName}
			balanceLabel={t("sidebar.creditBalance")}
			balanceText={model.creditBalance === null ? t("sidebar.balanceUnavailable") : new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(model.creditBalance)}
			loginLabel={t("sidebar.login")}
			logoutLabel={t("sidebar.logout")}
			onLogin={model.actions.login}
			onLogout={model.actions.logout}
		/>
	);
}
