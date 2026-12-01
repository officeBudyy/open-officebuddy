// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
	Reflect.set(window, "astravia", {
		settings: { getServerUrl: vi.fn(async () => "http://server.example/api/v1") },
	});
});

describe("enterprise account API", () => {
	it("maps /me's UUID profile into the desktop user and reads credits", async () => {
		fetchMock
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						code: 0,
						message: "",
						data: { deploy_mode: "enterprise" },
					}),
				),
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						code: 0,
						message: "",
						data: {
							user_id: "82a2dbf1-0191-42fb-b9f6-a33256cd7001",
							display_name: "刘伟鹏",
							email: "liuweipeng@example.com",
							avatar_url: "https://example.com/avatar.png",
						},
					}),
				),
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						code: 0,
						message: "",
						data: { balance: 100, default_model_id: "deepseek-flash" },
					}),
				),
			);
		const { fetchCurrentUser, fetchCredits } = await import("./api");
		const user = await fetchCurrentUser("access-token");
		const credits = await fetchCredits("access-token");

		expect(fetchMock).toHaveBeenNthCalledWith(1, "http://server.example/api/v1/info", undefined);
		expect(fetchMock).toHaveBeenNthCalledWith(2, "http://server.example/api/v1/me", {
			headers: { Authorization: "Bearer access-token" },
		});
		expect(user).toMatchObject({
			id: "82a2dbf1-0191-42fb-b9f6-a33256cd7001",
			username: "liuweipeng",
			nickname: "刘伟鹏",
		});
		expect(fetchMock).toHaveBeenNthCalledWith(3, "http://server.example/api/v1/credits/me", {
			headers: { Authorization: "Bearer access-token" },
		});
		expect(credits.balance).toBe(100);
	});

	it("keeps the legacy profile endpoint for personal mode", async () => {
		const legacyUser = { id: 7, username: "legacy", nickname: "Legacy", avatar: "" };
		fetchMock
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						code: 0,
						message: "",
						data: { deploy_mode: "personal" },
					}),
				),
			)
			.mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, message: "", data: legacyUser })));
		const { fetchCurrentUser } = await import("./api");
		await expect(fetchCurrentUser("access-token")).resolves.toEqual(legacyUser);
		expect(fetchMock).toHaveBeenNthCalledWith(2, "http://server.example/api/v1/users/me", {
			headers: { Authorization: "Bearer access-token" },
		});
	});
});
