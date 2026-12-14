import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findLinuxBubblewrapBinary, findUnixExecutableOnPath } from "./executables.js";

describe("Linux sandbox executable discovery", () => {
	afterEach(() => vi.unstubAllEnvs());

	it("finds executable bwrap entries without invoking which", async () => {
		const root = await mkdtemp(join(tmpdir(), "officebuddy-bwrap-"));
		try {
			const bin = join(root, "bin");
			await mkdir(bin);
			const bwrap = join(bin, "bwrap");
			await writeFile(bwrap, "", { mode: 0o755 });
			vi.stubEnv("PATH", bin);

			expect(findUnixExecutableOnPath("bwrap")).toBe(bwrap);
			expect(findLinuxBubblewrapBinary()).toEqual({ path: bwrap, backend: "system-bwrap" });
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	it("prefers an explicit executable and supports a bundled path", async () => {
		const root = await mkdtemp(join(tmpdir(), "officebuddy-bwrap-"));
		try {
			const explicit = join(root, "explicit-bwrap");
			const bundled = join(root, "bundled-bwrap");
			await writeFile(explicit, "", { mode: 0o755 });
			await writeFile(bundled, "", { mode: 0o755 });
			vi.stubEnv("PATH", "");

			expect(findLinuxBubblewrapBinary({ explicitPath: explicit, bundledPath: bundled })).toEqual({
				path: explicit,
				backend: "system-bwrap",
			});
			expect(findLinuxBubblewrapBinary({ bundledPath: bundled })).toEqual({
				path: bundled,
				backend: "bundled-bwrap",
			});
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
