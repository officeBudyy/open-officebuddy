import { constants } from "node:fs";
import { copyFile, readdir, readFile, stat, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { linkTablesForHtml } from "./file-types.js";

export async function importWorkbenchFiles(source: string, destinationDir: string): Promise<string> {
	const siblings = await readdir(dirname(source));
	const html = await readFile(source, "utf8");
	const tables = linkTablesForHtml(source, html.slice(0, 2_000_000), siblings);
	if (tables.length === 0) throw new Error("未找到与工作台关联的 CSV 文件");
	if (
		tables.some((table) => basename(table.name) !== table.name || dirname(resolve(table.path)) !== dirname(source))
	) {
		throw new Error("工作台数据表必须与 HTML 位于同一目录");
	}
	if (tables.some((table) => table.missing)) throw new Error("工作台关联的 CSV 文件不完整");
	const sources = [source, ...tables.map((table) => table.path)];
	const destinations = sources.map((path) => join(destinationDir, basename(path)));
	for (const destination of destinations) {
		if (await stat(destination).catch(() => null))
			throw new Error(`我的资料中已有同名文件：${basename(destination)}`);
	}
	const copied: string[] = [];
	try {
		for (let index = 0; index < sources.length; index += 1) {
			await copyFile(sources[index], destinations[index], constants.COPYFILE_EXCL);
			copied.push(destinations[index]);
		}
	} catch (reason) {
		await Promise.all(copied.map((path) => unlink(path).catch(() => undefined)));
		throw reason;
	}
	return destinations[0];
}
