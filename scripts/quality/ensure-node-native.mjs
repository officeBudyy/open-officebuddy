/**
 * 测试侧的 better-sqlite3 ABI 隔离。
 *
 * dev:electron 使用 Electron ABI，而 Vitest 使用普通 Node ABI。两边不能共用同一份
 * .node；这里把 Node 测试副本放到 .native/node 下，绝不改写 Electron 的依赖。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

function findBetterSqlite3Package() {
	const flat = join(workspaceRoot, "node_modules", "better-sqlite3");
	if (existsSync(join(flat, "package.json"))) return flat;
	const bunDir = join(workspaceRoot, "node_modules", ".bun");
	if (!existsSync(bunDir)) return undefined;
	for (const entry of readdirSync(bunDir)) {
		if (!entry.startsWith("better-sqlite3@")) continue;
		const candidate = join(bunDir, entry, "node_modules", "better-sqlite3");
		if (existsSync(join(candidate, "package.json"))) return candidate;
	}
	return undefined;
}

function probe(nodeExecutable, packageDir) {
	return (
		spawnSync(
			nodeExecutable,
			["-e", "const D=require('./');const db=new D(':memory:');db.prepare('select 1').get();db.close();"],
			{ cwd: packageDir, encoding: "utf8" },
		).status === 0
	);
}

function findPrebuildInstall() {
	const bunDir = join(workspaceRoot, "node_modules", ".bun");
	if (!existsSync(bunDir)) return undefined;
	for (const entry of readdirSync(bunDir)) {
		if (!entry.startsWith("prebuild-install@")) continue;
		const candidate = join(bunDir, entry, "node_modules", "prebuild-install", "bin.js");
		if (existsSync(candidate)) return candidate;
	}
	return undefined;
}

function linkRuntimeDependencies(sourcePackageDir, targetPackageDir) {
	const sourceNodeModules = dirname(sourcePackageDir);
	const targetNodeModules = dirname(targetPackageDir);
	for (const entry of readdirSync(sourceNodeModules, { withFileTypes: true })) {
		if (entry.name === "better-sqlite3") continue;
		const target = join(targetNodeModules, entry.name);
		if (existsSync(target)) continue;
		symlinkSync(join(sourceNodeModules, entry.name), target, process.platform === "win32" ? "junction" : "dir");
	}
}

export function ensureNodeNative(nodeExecutable = process.env.ASTRAVIA_TEST_NODE || process.execPath) {
	const sourcePackageDir = findBetterSqlite3Package();
	if (!sourcePackageDir) throw new Error("better-sqlite3 未安装，请执行 bun install");
	const targetVersion = execFileSync(nodeExecutable, ["-p", "process.versions.node"], { encoding: "utf8" }).trim();
	const targetAbi = execFileSync(nodeExecutable, ["-p", "process.versions.modules"], { encoding: "utf8" }).trim();
	const sourceVersion = JSON.parse(readFileSync(join(sourcePackageDir, "package.json"), "utf8")).version;
	const cacheRoot = join(
		workspaceRoot,
		".native",
		"node",
		`${sourceVersion}-${process.platform}-${process.arch}-abi-${targetAbi}`,
	);
	const packageDir = join(cacheRoot, "node_modules", "better-sqlite3");
	mkdirSync(dirname(packageDir), { recursive: true });
	if (!existsSync(join(packageDir, "package.json")) || !probe(nodeExecutable, packageDir)) {
		rmSync(cacheRoot, { recursive: true, force: true });
		mkdirSync(dirname(packageDir), { recursive: true });
		cpSync(sourcePackageDir, packageDir, { recursive: true, dereference: true });
		rmSync(join(packageDir, "build"), { recursive: true, force: true });
		linkRuntimeDependencies(sourcePackageDir, packageDir);
		console.log(`[ensure-node-native] 为 Node ${targetVersion} 准备隔离的 better-sqlite3 副本 …`);
		const prebuildInstall = findPrebuildInstall();
		const command = prebuildInstall ? nodeExecutable : "npx";
		const args = prebuildInstall
			? [prebuildInstall, "--target", targetVersion]
			: ["prebuild-install", "--target", targetVersion];
		const result = spawnSync(command, args, {
			cwd: packageDir,
			env: process.env,
			encoding: "utf8",
			shell: process.platform === "win32",
		});
		if (result.status !== 0) throw new Error(`恢复 Node 原生模块失败：${result.stderr || result.stdout}`);
		if (!probe(nodeExecutable, packageDir)) throw new Error("隔离副本恢复后仍无法加载 better-sqlite3");
	}
	return packageDir;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
	try {
		console.log(`[ensure-node-native] ${ensureNodeNative()}`);
	} catch (error) {
		console.error(`[ensure-node-native] ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	}
}
