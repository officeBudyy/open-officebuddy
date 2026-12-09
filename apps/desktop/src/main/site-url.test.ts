import { describe, expect, it } from "vitest";
import { deriveSiteUrl } from "./site-url.js";

describe("deriveSiteUrl", () => {
	it("keeps the gateway port instead of rewriting 8080 to the dead 3000", () => {
		// 生产部署只暴露 8080，3000 是 new-api 容器内部端口、未映射到宿主。
		expect(deriveSiteUrl("http://legacy.example:8080/api/v1")).toBe("http://legacy.example:8080");
		expect(deriveSiteUrl("http://example.com:8080/api/v1")).toBe("http://example.com:8080");
	});

	it("still strips the api. prefix", () => {
		expect(deriveSiteUrl("https://api.example.com/api/v1")).toBe("https://example.com");
		expect(deriveSiteUrl("https://api.example.com:8443/api/v1")).toBe("https://example.com:8443");
	});

	it("drops the /api/v1 path and any trailing path", () => {
		expect(deriveSiteUrl("https://example.com/api/v1")).toBe("https://example.com");
	});

	it("returns non-URL input unchanged instead of throwing", () => {
		expect(deriveSiteUrl("")).toBe("");
		expect(deriveSiteUrl("not-a-url")).toBe("not-a-url");
	});

	it("preserves an explicitly non-8080 port", () => {
		expect(deriveSiteUrl("http://localhost:3000/api/v1")).toBe("http://localhost:3000");
	});
});
