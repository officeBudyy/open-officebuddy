import { describe, expect, it } from "vitest";
import { isSshTransportFailureExitCode } from "./process-runner.js";

describe("SSH transport failure exit codes", () => {
	it("recognizes OpenSSH 255 and Windows -1 representations", () => {
		expect(isSshTransportFailureExitCode(255)).toBe(true);
		expect(isSshTransportFailureExitCode(-1)).toBe(true);
		expect(isSshTransportFailureExitCode(0xffff_ffff)).toBe(true);
	});

	it("does not classify remote command failures as transport failures", () => {
		for (const code of [0, 1, 2, 127, 254]) expect(isSshTransportFailureExitCode(code)).toBe(false);
		expect(isSshTransportFailureExitCode(null)).toBe(false);
	});
});
