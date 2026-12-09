import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stageDepTree } from "./stage-dependency-tree.mjs";

describe("stageDepTree", () => {
	let fixtureRoot: string;

	beforeEach(() => {
		fixtureRoot = mkdtempSync(join(tmpdir(), "astravia-stage-deps-"));
	});

	afterEach(() => {
		rmSync(fixtureRoot, { recursive: true, force: true });
	});

	it("copies shared transitive dependencies into every branch", () => {
		const sourceRoot = join(fixtureRoot, "node_modules");
		const rootDir = join(sourceRoot, "root");
		const leftDir = join(sourceRoot, "left");
		const rightDir = join(sourceRoot, "right");
		const onceDir = join(sourceRoot, "once");
		const wrappyDir = join(sourceRoot, "wrappy");
		for (const dir of [rootDir, leftDir, rightDir, onceDir, wrappyDir]) mkdirSync(dir, { recursive: true });
		writeFileSync(
			join(rootDir, "package.json"),
			JSON.stringify({ name: "root", dependencies: { left: "1.0.0", right: "1.0.0" } }),
		);
		writeFileSync(join(leftDir, "package.json"), JSON.stringify({ name: "left", dependencies: { once: "1.0.0" } }));
		writeFileSync(
			join(rightDir, "package.json"),
			JSON.stringify({ name: "right", dependencies: { once: "1.0.0" } }),
		);
		writeFileSync(join(onceDir, "package.json"), JSON.stringify({ name: "once", dependencies: { wrappy: "1" } }));
		writeFileSync(join(wrappyDir, "package.json"), JSON.stringify({ name: "wrappy", version: "1.0.2" }));

		const destDir = join(fixtureRoot, "staged", "root");
		stageDepTree("root", rootDir, destDir);

		for (const branch of ["left", "right"]) {
			const stagedOnce = join(destDir, "node_modules", branch, "node_modules", "once");
			expect(JSON.parse(readFileSync(join(stagedOnce, "package.json"), "utf8")).name).toBe("once");
			expect(existsSync(join(stagedOnce, "node_modules", "wrappy", "package.json"))).toBe(true);
		}
	});
});
