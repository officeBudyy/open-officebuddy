// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { installResizeObserverDiagnosticsFilter } from "./resize-observer-diagnostics";

describe("resize observer diagnostics", () => {
	it("suppresses Chromium's deferred delivery diagnostic", () => {
		const cleanup = installResizeObserverDiagnosticsFilter();
		const event = new ErrorEvent("error", {
			message: "Uncaught ResizeObserver loop completed with undelivered notifications.",
		});
		const preventDefault = vi.spyOn(event, "preventDefault");
		const stopImmediatePropagation = vi.spyOn(event, "stopImmediatePropagation");

		window.dispatchEvent(event);

		expect(preventDefault).toHaveBeenCalledOnce();
		expect(stopImmediatePropagation).toHaveBeenCalledOnce();
		cleanup();
	});

	it("leaves ordinary errors alone", () => {
		const cleanup = installResizeObserverDiagnosticsFilter();
		const event = new ErrorEvent("error", { message: "TypeError: something failed" });
		const preventDefault = vi.spyOn(event, "preventDefault");
		const stopImmediatePropagation = vi.spyOn(event, "stopImmediatePropagation");

		window.dispatchEvent(event);

		expect(preventDefault).not.toHaveBeenCalled();
		expect(stopImmediatePropagation).not.toHaveBeenCalled();
		cleanup();
	});
});
