import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateLegacyCsvBackups, parseCsvDocument, serializeCsv, validateCsv, writeCsvFile } from "./csv.js";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("CSV 解析与序列化", () => {
	it("支持中文、逗号、引号、字段内换行和 BOM", () => {
		const text = '\uFEFFid,事项,备注\r\n1,"会议, 周会","第一行\n第二行"\r\n2,写日志,"他说""完成"""\r\n';
		const doc = parseCsvDocument(text);
		expect(doc.headers).toEqual(["id", "事项", "备注"]);
		expect(doc.rows[0]).toEqual(["1", "会议, 周会", "第一行\n第二行"]);
		expect(doc.rows[1]).toEqual(["2", "写日志", '他说"完成"']);
	});

	it("序列化后再次解析保持一致", () => {
		const headers = ["id", "时间", "事项", "状态"];
		const rows = [
			["1", "09:00", "整理日报", "未完成"],
			["2", "14:00", "项目, 会议", "已完成"],
		];
		const parsed = parseCsvDocument(serializeCsv(headers, rows));
		expect(parsed.headers).toEqual(headers);
		expect(parsed.rows).toEqual(rows);
	});

	it("字段不足时补齐，多余时截断", () => {
		expect(parseCsvDocument("a,b\n1\n2,3,4").rows).toEqual([
			["1", ""],
			["2", "3"],
		]);
	});

	it("校验空字段名与重复字段名", () => {
		expect(validateCsv(["id", "id", ""], [["1", "2", "3"]])).toEqual(["存在空字段名", "字段名重复：id"]);
		expect(validateCsv(["id", "事项"], [["1", "写日志"]])).toEqual([]);
	});
});

describe("CSV 原子写入", () => {
	it("写入带 BOM，并在隐藏目录中只保留最近两版", async () => {
		const dir = await mkdtemp(join(tmpdir(), "ob-library-"));
		tempDirs.push(dir);
		const path = join(dir, "工作台-日程.csv");
		await writeFile(join(dir, "工作台.html"), "<h1>工作台</h1>");
		await writeCsvFile(path, ["id", "事项"], [["1", "日报"]]);
		await writeCsvFile(
			path,
			["id", "事项"],
			[
				["1", "日报"],
				["2", "会议"],
			],
		);
		await writeCsvFile(path, ["id", "事项"], [["3", "计划"]]);
		await writeCsvFile(path, ["id", "事项"], [["4", "完成"]]);

		expect(await readFile(path, "utf8")).toMatch(/^\uFEFFid,事项/);
		expect(await readdir(dir)).toEqual(["工作台", "工作台-日程.csv", "工作台.html"]);
		const backups = (await readdir(join(dir, "工作台", ".back"))).sort();
		expect(backups).toHaveLength(2);
		expect(await readFile(join(dir, "工作台", ".back", backups[0]), "utf8")).toContain("2,会议");
		expect(await readFile(join(dir, "工作台", ".back", backups[1]), "utf8")).toContain("3,计划");
		expect(parseCsvDocument(await readFile(path, "utf8")).rows).toEqual([["4", "完成"]]);
	});

	it("将同级旧 .csv.bak 移到 .back 并保留内容", async () => {
		const dir = await mkdtemp(join(tmpdir(), "ob-library-"));
		tempDirs.push(dir);
		const path = join(dir, "工作台-日程.csv");
		await writeFile(join(dir, "工作台.html"), "<h1>工作台</h1>");
		await writeFile(path, "当前数据");
		await writeFile(`${path}.bak`, "旧备份");
		await migrateLegacyCsvBackups(dir);
		expect(await readdir(dir)).toEqual(["工作台", "工作台-日程.csv", "工作台.html"]);
		const backups = await readdir(join(dir, "工作台", ".back"));
		expect(backups).toHaveLength(1);
		expect(await readFile(join(dir, "工作台", ".back", backups[0]), "utf8")).toBe("旧备份");
	});

	it("将此前放在资料根目录 .back 的备份移到工作台目录", async () => {
		const dir = await mkdtemp(join(tmpdir(), "ob-library-"));
		tempDirs.push(dir);
		await writeFile(join(dir, "工作台.html"), "<h1>工作台</h1>");
		const path = join(dir, "工作台-日程.csv");
		await writeFile(path, "id,事项\n1,日报\n");
		await writeCsvFile(path, ["id", "事项"], [["2", "会议"]]);
		const nestedBackup = (await readdir(join(dir, "工作台", ".back")))[0];
		await mkdir(join(dir, ".back"));
		await rename(join(dir, "工作台", ".back", nestedBackup), join(dir, ".back", nestedBackup));
		await migrateLegacyCsvBackups(dir);
		expect(await readdir(join(dir, "工作台", ".back"))).toEqual([nestedBackup]);
		await expect(readdir(join(dir, ".back"))).rejects.toMatchObject({ code: "ENOENT" });
	});
});
