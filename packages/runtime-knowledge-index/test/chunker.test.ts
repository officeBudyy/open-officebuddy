import { describe, expect, it } from "vitest";
import { chunkDocument } from "../src/index.js";

describe("chunkDocument", () => {
	it("保留标题层级与行号，段落独立成块", () => {
		const body = [
			"# 差旅管理办法",
			"",
			"## 第一章 总则",
			"第一条 适用范围。",
			"",
			"## 第二章 标准",
			"第二条 住宿标准。",
		].join("\n");
		const chunks = chunkDocument(body, { sourcePath: "policies/travel.md", title: "差旅管理办法" });
		expect(chunks).toHaveLength(2);
		expect(chunks[0].headingPath).toBe("差旅管理办法 > 第一章 总则");
		expect(chunks[0].sourceLocator).toBe("policies/travel.md:L4-L4");
		expect(chunks[1].headingPath).toBe("差旅管理办法 > 第二章 标准");
		expect(chunks[0].contentHash).not.toBe(chunks[1].contentHash);
	});

	it("超过长度上限的正文按句子拆分且不丢内容", () => {
		const sentence = "这是一条关于报销标准的说明。";
		const body = sentence.repeat(80);
		const chunks = chunkDocument(body, { maxChars: 200 });
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(200);
		expect(
			chunks
				.map((chunk) => chunk.content)
				.join("")
				.replace(/\s/g, ""),
		).toContain("报销标准");
	});

	it("代码块内的 # 不会被当成标题", () => {
		const body = ["# 配置", "", "```bash", "# 这是一条注释", "echo hello", "```"].join("\n");
		const chunks = chunkDocument(body);
		expect(chunks).toHaveLength(1);
		expect(chunks[0].content).toContain("# 这是一条注释");
	});

	it("空正文不产生内容块", () => {
		expect(chunkDocument("  \n  ")).toEqual([]);
	});
});
