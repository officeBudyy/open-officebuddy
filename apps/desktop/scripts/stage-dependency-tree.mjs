import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveInstalledPackageRoot } from "./installed-package-root.mjs";

/**
 * Copy an external dependency and its production dependency closure into the
 * staging directory used by electron-builder.
 *
 * Bun can share one physical package directory between several dependency
 * branches. The same package therefore must be copied once per destination
 * path; only ancestors are tracked to prevent cycles.
 */
export function stageDepTree(dep, sourceDir, destDir, ancestorSourceDirs = new Set()) {
	if (ancestorSourceDirs.has(sourceDir)) return;

	cpSync(sourceDir, destDir, { recursive: true });
	const nextAncestors = new Set(ancestorSourceDirs).add(sourceDir);
	const pkg = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
	for (const transDep of Object.keys(pkg.dependencies ?? {})) {
		const transDir = resolveInstalledPackageRoot(transDep, sourceDir);
		stageDepTree(transDep, transDir, join(destDir, "node_modules", transDep), nextAncestors);
	}
}
