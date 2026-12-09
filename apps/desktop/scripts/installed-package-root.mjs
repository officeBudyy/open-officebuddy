import { createRequire } from "node:module";
import { join, sep } from "node:path";

const require = createRequire(import.meta.url);

export function resolveInstalledPackageRoot(dep, fromDir) {
	let entry;
	try {
		entry = require.resolve(dep, { paths: [fromDir] });
	} catch {
		entry = undefined;
	}

	const marker = `${join("node_modules", dep)}${sep}`;
	if (entry) {
		const idx = entry.lastIndexOf(marker);
		if (idx >= 0) return entry.slice(0, idx + marker.length - 1);
	}

	// Node built-ins (for example `buffer`) resolve to their bare module name,
	// even when a userland package with the same name is installed. Resolve the
	// package manifest explicitly so Bun's nested dependency tree is still
	// staged for electron-builder.
	try {
		entry = require.resolve(`${dep}/package.json`, { paths: [fromDir] });
	} catch (packageJsonError) {
		throw new Error(`prepare-pack: cannot locate ${dep} package root in ${entry ?? dep}`, {
			cause: packageJsonError,
		});
	}

	const idx = entry.lastIndexOf(marker);
	if (idx < 0) {
		throw new Error(`prepare-pack: cannot locate ${dep} package root in ${entry}`);
	}
	return entry.slice(0, idx + marker.length - 1);
}
