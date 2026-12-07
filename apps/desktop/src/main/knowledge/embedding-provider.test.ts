import { describe, expect, it } from "vitest";
import { describeEmbeddingStatus } from "./embedding-config.js";

describe("embedding 配置守卫", () => {
	it("默认未启用，不发送正文", () => {
		expect(describeEmbeddingStatus(undefined).configured).toBe(false);
		expect(describeEmbeddingStatus({ enabled: false }).reason).toContain("FTS5");
	});

	it("隐私未确认时绝不启用", () => {
		const status = describeEmbeddingStatus({
			enabled: true,
			provider: "http",
			model: "m",
			endpoint: "https://example.com/embeddings",
			dimension: 8,
		});
		expect(status.configured).toBe(false);
		expect(status.reason).toContain("隐私");
	});

	it("字段缺一不可", () => {
		const status = describeEmbeddingStatus({
			enabled: true,
			provider: "http",
			privacyConfirmed: true,
			model: "m",
			dimension: 8,
		});
		expect(status.configured).toBe(false);
		expect(status.reason).toContain("未填全");
	});

	it("全部确认后返回模型信息", () => {
		const status = describeEmbeddingStatus({
			enabled: true,
			provider: "http",
			privacyConfirmed: true,
			model: "text-embedding-x",
			endpoint: "https://example.com/embeddings",
			dimension: 1024,
		});
		expect(status.configured).toBe(true);
		expect(status.model).toBe("text-embedding-x");
		expect(status.dimension).toBe(1024);
	});
});
