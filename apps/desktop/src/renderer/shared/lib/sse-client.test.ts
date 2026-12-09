import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSEClient } from "./sse-client";

describe("SSE client", () => {
	const fetchMock = vi.fn<typeof fetch>();

	beforeEach(() => {
		fetchMock.mockReset();
		vi.stubGlobal("fetch", fetchMock);
	});

	it("sends the access token as a Bearer header instead of a query parameter", async () => {
		fetchMock.mockResolvedValue(
			new Response(
				'event: connected\ndata: {"status":"ok"}\n\nevent: billing.updated\ndata: {"payload":{"credits":4}}\n\n',
				{ status: 200, headers: { "content-type": "text/event-stream" } },
			),
		);
		const connected = vi.fn();
		const billingUpdated = vi.fn();
		const client = createSSEClient();
		client.on("connected", connected);
		client.on("billing.updated", billingUpdated);

		client.connect("https://api.example.test/api/v1", "access-token");
		await vi.waitFor(() => expect(connected).toHaveBeenCalledWith({ status: "ok" }));
		await vi.waitFor(() => expect(billingUpdated).toHaveBeenCalledWith({ credits: 4 }));

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, options] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe("https://api.example.test/api/v1/events/stream");
		expect(options).toEqual(
			expect.objectContaining({
				cache: "no-store",
				headers: {
					Accept: "text/event-stream",
					Authorization: "Bearer access-token",
				},
			}),
		);

		client.disconnect();
	});

	it("quietly disables the optional stream when the server returns 404", async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const client = createSSEClient();

		client.connect("https://api.example.test/api/v1", "access-token");
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		await vi.waitFor(() => expect(client.getState()).toBe("disconnected"));
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
		client.disconnect();
	});
});
