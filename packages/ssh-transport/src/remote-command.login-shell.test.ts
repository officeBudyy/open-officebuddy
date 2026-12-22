import { describe, expect, it } from "vitest";
import { buildRemoteCommand, wrapForLoginShell } from "./remote-command.js";

describe("remote commands with non-POSIX login shells", () => {
	it("selects /bin/sh for csh and tcsh accounts", () => {
		const command = buildRemoteCommand("echo hi");
		expect(command).toContain("xcsh | xtcsh) l=/bin/sh");
		expect(command).toContain('exec "$l" -l -c "$1"');
		expect(command).not.toContain(`\${SHELL:-/bin/sh}`);
	});

	it("uses printf octal encoding for multiline and history-sensitive commands", () => {
		const wrapped = wrapForLoginShell("echo one\necho two!");
		expect(wrapped).toContain("printf");
		expect(wrapped).toContain("eval");
		expect(wrapped).not.toContain("\n");
		expect(wrapped).toContain("\\012");
	});
});
