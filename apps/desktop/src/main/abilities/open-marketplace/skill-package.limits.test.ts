import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { assertSafeSkillTree, OPEN_ABILITY_TREE_LIMITS } from "./skill-package";

const roots: string[] = [];
afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "ability-tree-limits-"));
	roots.push(root);
	return root;
}

const limits = { ...OPEN_ABILITY_TREE_LIMITS, maxFiles: 2, maxTotalBytes: 100, maxFileBytes: 40, maxDepth: 2 };

it("accepts a bounded tree", async () => {
	const root = await tempRoot();
	await writeFile(join(root, "SKILL.md"), "ok");
	await mkdir(join(root, "references"));
	await writeFile(join(root, "references/a.md"), "ok");
	expect(() => assertSafeSkillTree(root, limits)).not.toThrow();
});

it("rejects too many files, oversized files and deep trees", async () => {
	const tooMany = await tempRoot();
	await writeFile(join(tooMany, "a"), "a");
	await writeFile(join(tooMany, "b"), "b");
	await writeFile(join(tooMany, "c"), "c");
	expect(() => assertSafeSkillTree(tooMany, limits)).toThrow("too many files");

	const oversized = await tempRoot();
	await writeFile(join(oversized, "big"), "x".repeat(41));
	expect(() => assertSafeSkillTree(oversized, limits)).toThrow("too large");

	const deep = await tempRoot();
	await mkdir(join(deep, "a/b/c"), { recursive: true });
	expect(() => assertSafeSkillTree(deep, limits)).toThrow("too deep");
});
