// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 结果区依赖 chat 命名空间下的一组动态键（视图、类型筛选、状态徽标）。
 * zh/en 键集必须同构：缺一个键在严格类型检查下编译会过（字面量联合只覆盖已声明的），
 * 但运行时会把键名直接显示给用户，所以用键集同构测试兜底。
 */
function flatten(value: unknown, prefix = ""): string[] {
	if (typeof value !== "object" || value === null) return [prefix];
	return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
		flatten(child, prefix === "" ? key : `${prefix}.${key}`),
	);
}

const LOCALES_DIR = resolve(__dirname, "../../../shared/i18n/locales");

function loadResultPanelKeys(locale: "zh" | "en"): string[] {
	const raw = JSON.parse(readFileSync(resolve(LOCALES_DIR, locale, "chat.json"), "utf8")) as Record<
		string,
		Record<string, unknown>
	>;
	return flatten(raw.resultPanel, "resultPanel").sort();
}

describe("resultPanel i18n", () => {
	it("zh and en locales share an identical key shape", () => {
		const zh = loadResultPanelKeys("zh");
		const en = loadResultPanelKeys("en");
		expect(zh).toEqual(en);
	});

	it("declares every key the panel renders", () => {
		const required = [
			"resultPanel.views.artifacts",
			"resultPanel.views.workspace",
			"resultPanel.views.changes",
			"resultPanel.kind.all",
			"resultPanel.status.running",
			"resultPanel.status.done",
			"resultPanel.status.failed",
			"resultPanel.change.added",
			"resultPanel.change.modified",
			"resultPanel.searchPlaceholder",
			"resultPanel.changesSummary",
			"resultPanel.empty.artifacts",
			"resultPanel.empty.workspace",
			"resultPanel.empty.changes",
			"resultPanel.noWorkspace",
			"resultPanel.loading",
			"resultPanel.loadError",
			"resultPanel.missingFile",
			"resultPanel.close",
			"resultPanel.backToChat",
			"resultPanel.toggleOpen",
			"resultPanel.toggleClosed",
		];
		const zh = new Set(loadResultPanelKeys("zh"));
		const missing = required.filter((key) => !zh.has(key));
		expect(missing).toEqual([]);
	});
});
