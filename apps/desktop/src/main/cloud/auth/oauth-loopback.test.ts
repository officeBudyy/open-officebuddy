import { describe, expect, it, vi } from "vitest";

vi.mock("../../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() }),
}));
vi.mock("../../i18n/index.js", () => ({
	getAppLanguage: () => "zh",
	mainT: (key: string) =>
		({
			"oauthLoopback.title": "授权已完成",
			"oauthLoopback.description": "正在返回 officeBuddy，请在应用中查看登录状态。",
			"oauthLoopback.closeHint": "如果此页面没有自动关闭，可直接关闭此标签页。",
		})[key] ?? key,
}));

const { ensureLoopbackCallbackUrl, setLoopbackCallbackHandler } = await import("./oauth-loopback.js");

describe("oauth loopback callback", () => {
	it("把 loopback 回调归一化成 astravia:// 形式交给 handler", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		expect(callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);

		const response = await fetch(`${callbackUrl}?state=s1&access_token=t1&refresh_token=r1`);
		expect(response.status).toBe(200);
		expect(response.url).toBe(`${new URL(callbackUrl).origin}/oauth/complete`);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");
		const html = await response.text();
		expect(html).toContain("授权已完成");
		expect(html).toContain("window.close()");
		expect(html).not.toContain("t1");
		expect(html).not.toContain("r1");

		expect(received).toEqual(["astravia://oauth/callback?state=s1&access_token=t1&refresh_token=r1"]);
	});

	it("完成页不会再次触发 OAuth 回调", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));
		const callbackUrl = await ensureLoopbackCallbackUrl();
		const response = await fetch(`${new URL(callbackUrl).origin}/oauth/complete`);
		expect(response.status).toBe(200);
		expect(received).toEqual([]);
	});

	it("复用同一个端口", async () => {
		const first = await ensureLoopbackCallbackUrl();
		expect(await ensureLoopbackCallbackUrl()).toBe(first);
	});

	it("忽略非回调路径", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		const origin = new URL(callbackUrl).origin;
		const response = await fetch(`${origin}/favicon.ico`);
		expect(response.status).toBe(404);
		await response.text();

		expect(received).toEqual([]);
	});
});
