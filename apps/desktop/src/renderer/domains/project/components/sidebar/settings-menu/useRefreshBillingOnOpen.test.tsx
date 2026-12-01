// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchCredits } = vi.hoisted(() => ({
	fetchCredits: vi.fn(async () => ({ balance: 87.5, default_model_id: "deepseek-flash" })),
}));
vi.mock("@shared/lib/api", () => ({ fetchCredits }));

import { authTokenAtom, creditBalanceAtom } from "@shared/store/auth-atoms";
import { useRefreshBillingOnOpen } from "./useSettingsMenuModel";

describe("useRefreshBillingOnOpen", () => {
	beforeEach(() => {
		fetchCredits.mockClear();
		Reflect.set(window, "astravia", {
			subscription: { getStatus: vi.fn(async () => ({ status: null })) },
		});
	});

	it("refreshes the signed-in user's credit balance when the menu opens", async () => {
		const store = createStore();
		store.set(authTokenAtom, "access-token");
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
		const { result } = renderHook(() => useRefreshBillingOnOpen(), { wrapper });

		act(() => result.current(true, true));
		await waitFor(() => expect(store.get(creditBalanceAtom)).toBe(87.5));
		expect(fetchCredits).toHaveBeenCalledWith("access-token");
	});

	it("does not fetch credits for a signed-out account", () => {
		const store = createStore();
		const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
		const { result } = renderHook(() => useRefreshBillingOnOpen(), { wrapper });

		act(() => result.current(true, false));
		expect(fetchCredits).not.toHaveBeenCalled();
	});
});
