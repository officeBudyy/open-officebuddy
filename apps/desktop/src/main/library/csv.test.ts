import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCsvDocument, serializeCsv, validateCsv, writeCsvFile } from "./csv.js";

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
	it("写入带 BOM 且保留最近一次备份", async () => {
		const dir = await mkdtemp(join(tmpdir(), "ob-library-"));
		tempDirs.push(dir);
		const path = join(dir, "工作台-日程.csv");
		await writeCsvFile(path, ["id", "事项"], [["1", "日报"]]);
		await writeCsvFile(
			path,
			["id", "事项"],
			[
				["1", "日报"],
				["2", "会议"],
			],
		);

		expect(await readFile(path, "utf8")).toMatch(/^\uFEFFid,事项/);
		expect(await readFile(`${path}.bak`, "utf8")).toContain("1,日报\r\n");
		expect(parseCsvDocument(await readFile(path, "utf8")).rows).toHaveLength(2);
	});
});
