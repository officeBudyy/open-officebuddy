// @vitest-environment jsdom
import { SettingsMenuAccountSection } from "@astravia-org/theme-ui/sidebar/SettingsMenuAccountSection";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

describe("SettingsMenuAccountSection", () => {
	it("shows the signed-in identity and credit balance, and signs out", async () => {
		const onLogout = vi.fn();
		render(<SettingsMenuAccountSection
			loggedIn
			displayName="刘伟鹏"
			email="liuweipeng@example.com"
			balanceLabel="积分余额"
			balanceText="100"
			loginLabel="登录"
			logoutLabel="退出登录"
			onLogin={vi.fn()}
			onLogout={onLogout}
		/>);

		expect(screen.getByText("刘伟鹏")).toBeTruthy();
		expect(screen.getByText("100")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "登录" })).toBeNull();
		await userEvent.click(screen.getByRole("button", { name: "退出登录" }));
		expect(onLogout).toHaveBeenCalledOnce();
	});
});
