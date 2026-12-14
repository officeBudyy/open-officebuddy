import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findSessionReadRoot, setSandboxSessionReadRootResolver } from "../../src/sandbox/sandbox-permissions.js";

afterEach(() => setSandboxSessionReadRootResolver(undefined));

async function makeRoots() {
	const root = await mkdtemp(join(tmpdir(), "openbuddy-read-root-"));
	const sibling = join(root, "sibling");
	await mkdir(join(sibling, "nested"), { recursive: true });
	await writeFile(join(sibling, "nested", "file.md"), "x", "utf8");
	return { root, sibling, cleanup: () => rm(root, { recursive: true, force: true }) };
}

describe("findSessionReadRoot", () => {
	it("returns the root containing a target", async () => {
		const ctx = await makeRoots();
		try {
			setSandboxSessionReadRootResolver((sessionId) => (sessionId === "s1" ? [ctx.sibling] : []));
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBe(ctx.sibling);
		} finally {
			await ctx.cleanup();
		}
	});

	it("fails closed for missing, throwing, or relative resolvers", async () => {
		const ctx = await makeRoots();
		try {
			expect(await findSessionReadRoot("s1", ctx.sibling)).toBeUndefined();
			setSandboxSessionReadRootResolver(() => {
				throw new Error("boom");
			});
			expect(await findSessionReadRoot("s1", ctx.sibling)).toBeUndefined();
			setSandboxSessionReadRootResolver(() => ["relative/sibling"]);
			expect(await findSessionReadRoot("s1", join(ctx.sibling, "nested", "file.md"))).toBeUndefined();
		} finally {
			await ctx.cleanup();
		}
	});

	it("does not bypass a sensitive deny root", async () => {
		const home = process.env.HOME ?? process.env.USERPROFILE;
		if (!home) return;
		setSandboxSessionReadRootResolver(() => [join(home, ".ssh")]);
		expect(await findSessionReadRoot("s1", join(home, ".ssh", "id_ed25519"))).toBeUndefined();
	});
});
