/**
 * 开发版 Electron 原生模块探测与重建。
 *
 * 不能只用普通 Node 验证：better-sqlite3 是 Node ABI 模块，Node 22 能加载不代表
 * Electron 34 能加载（NODE_MODULE_VERSION 不同）。这里始终用 Electron 自身的
 * runtime（ELECTRON_RUN_AS_NODE=1）做真实建库、FTS5 写入查询和 sqlite-vec 扩展加载，
 * 失败时按当前 Electron 版本自动 @electron/rebuild，并给出可操作的错误说明。
 *
 * 平台扩展包（sqlite-vec-<os>-<arch>）不含 Node ABI，但必须与目标架构一致；
 * 这里只校验当前平台，跨平台真实加载需在各自平台执行（见 docs 的补齐计划）。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const projectRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const workspaceRoot = join(projectRoot, "..", "..");

function electronVersion() {
	return JSON.parse(readFileSync(join(projectRoot, "node_modules", "electron", "package.json"), "utf8")).version;
}

/** sqlite-vec 的平台包命名与 node 的 platform/arch 不同：win32 → windows。 */
export function sqliteVecPlatformPackage(platform = process.platform, arch = process.arch) {
	const os = platform === "win32" ? "windows" : platform;
	return `sqlite-vec-${os}-${arch}`;
}

/** 探测程序：在 Electron runtime 内执行，输出一行 JSON 结果。 */
export function buildProbeSource() {
	return `
const out = { ok: false, stages: [], error: null, abi: process.versions.modules };
try {
  const Database = require('better-sqlite3');
  out.stages.push('better-sqlite3:loaded');
  const vec = require('sqlite-vec');
  out.stages.push('sqlite-vec:loaded');
  const db = new Database(':memory:');
  out.stages.push('database:open');
  db.prepare('create virtual table probe_fts using fts5(content)').run();
  db.prepare('insert into probe_fts(content) values (?)').run('reimbursement allowance policy 600 400');
  const row = db.prepare('select content from probe_fts where probe_fts match ?').get('reimbursement');
  if (!row) throw new Error('FTS5 query returned no rows');
  out.stages.push('fts5:queried');
  vec.load(db);
  const version = db.prepare('select vec_version() as v').get().v;
  if (!version) throw new Error('vec_version() empty');
  out.stages.push('sqlite-vec:loaded-extension');
  db.close();
  out.stages.push('database:closed');
  out.ok = true;
} catch (error) {
  out.error = String(error && error.message ? error.message : error);
}
process.stdout.write('KB_NATIVE_PROBE=' + JSON.stringify(out) + '\\n');
`;
}

function parseProbe(stdout, stderr) {
	const line = stdout
		.split("\n")
		.reverse()
		.find((value) => value.startsWith("KB_NATIVE_PROBE="));
	if (line) {
		try {
			return JSON.parse(line.slice("KB_NATIVE_PROBE=".length));
		} catch {
			// fall through to stderr-based error
		}
	}
	const abiMatch = /NODE_MODULE_VERSION (\d+)/.exec(`${stdout}\n${stderr}`);
	return {
		ok: false,
		stages: [],
		abi: null,
		error: abiMatch
			? `better-sqlite3 与当前 Electron 的 ABI 不匹配（NODE_MODULE_VERSION ${abiMatch[1]}）`
			: (stderr || stdout || "探测无输出").trim().slice(0, 500),
	};
}

export function probeNativeModules() {
	const result = spawnSync(require("electron"), ["-e", buildProbeSource()], {
		cwd: projectRoot,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
		encoding: "utf8",
	});
	return parseProbe(result.stdout ?? "", result.stderr ?? "");
}

/** 平台扩展包必须真实存在于安装树中，否则 sqlite-vec 加载会失败。 */
export function checkPlatformExtension() {
	const pkg = sqliteVecPlatformPackage();
	// bun 把 workspace 依赖平铺到根的 node_modules/.bun，桌面包 symlink 到那里。
	const candidates = [join(projectRoot, "node_modules", pkg)];
	for (const root of [projectRoot, workspaceRoot]) {
		const bunDir = join(root, "node_modules", ".bun");
		if (!existsSync(bunDir)) continue;
		for (const entry of readdirSync(bunDir)) {
			if (entry.startsWith(`${pkg}@`)) candidates.push(join(bunDir, entry, "node_modules", pkg));
		}
	}
	const present = candidates.some((path) => existsSync(path));
	return { package: pkg, present, platform: process.platform, arch: process.arch };
}

function describeFailure(probe, extension) {
	const lines = [
		"知识库索引的原生模块在当前 Electron 下不可用，已自动退回标签检索。",
		`失败原因：${probe.error ?? "未知错误"}`,
	];
	if (!extension.present) {
		lines.push(`缺少平台扩展包 ${extension.package}；请在工作区执行 bun install 重新安装依赖。`);
	}
	lines.push(
		"如为 ABI 不匹配，可执行 `cd apps/desktop && bun run rebuild:native:dev` 按当前 Electron 版本重建 better-sqlite3。",
	);
	if (probe.abi) lines.push(`当前 Electron NODE_MODULE_VERSION=${probe.abi}`);
	return lines.join("\n");
}

async function main() {
	const extension = checkPlatformExtension();
	let probe = probeNativeModules();
	if (probe.ok && !extension.present) {
		probe = { ...probe, ok: false, error: `平台扩展包 ${extension.package} 缺失` };
	}
	if (probe.ok) {
		console.log(
			`[rebuild-native-dependencies] Electron ${electronVersion()} 原生模块就绪（${extension.package}）`,
		);
		return;
	}
	console.warn(`[rebuild-native-dependencies] ${describeFailure(probe, extension)}`);

	const { rebuild } = await import("@electron/rebuild");
	const targetVersion = electronVersion();
	console.log(`[rebuild-native-dependencies] rebuilding better-sqlite3 for Electron ${targetVersion} …`);
	try {
		await rebuild({
			buildPath: projectRoot,
			electronVersion: targetVersion,
			onlyModules: ["better-sqlite3"],
			force: true,
		});
	} catch (error) {
		throw new Error(`重建 better-sqlite3 失败：${error instanceof Error ? error.message : String(error)}`);
	}

	probe = probeNativeModules();
	if (!probe.ok) {
		throw new Error(describeFailure(probe, extension));
	}
	console.log("[rebuild-native-dependencies] better-sqlite3 rebuild complete, FTS5/sqlite-vec verified");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
	main().catch((error) => {
		console.error(`[rebuild-native-dependencies] ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}
