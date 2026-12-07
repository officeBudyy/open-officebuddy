import { describe, expect, it } from "vitest";
import { buildWorkbenchDocument } from "./library-view";

describe("buildWorkbenchDocument", () => {
	const html = "<html><head><title>我的工作台</title></head><body><h1>今日任务</h1></body></html>";

	it("保留原 HTML 并注入绑定目录的 base、桥接门面与 CSP", () => {
		const doc = buildWorkbenchDocument(html, "token-1", "/资料/工作台/打工人工作台.html");
		expect(doc).toContain("我的工作台");
		expect(doc).toContain('<base href="astravia-file://local/%E8%B5%84%E6%96%99/%E5%B7%A5%E4%BD%9C%E5%8F%B0/">');
		expect(doc).toContain("window.officeBuddy={workbench:{");
		expect(doc).toContain("readData:function(table)");
		expect(doc).toContain("writeData:function(table,rows)");
		expect(doc).toContain("connect-src 'none'");
		expect(doc).toContain('var token="token-1"');
	});

	it("没有 head 标签的 HTML 也能获得桥接能力", () => {
		const doc = buildWorkbenchDocument("<h1>任务</h1>", "token-2", "/tmp/工作台.html");
		expect(doc.startsWith("<!doctype html><html><head>")).toBe(true);
		expect(doc).toContain("<h1>任务</h1>");
		expect(doc).toContain("officeBuddy");
	});
});
