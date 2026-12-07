import type { KnowledgeSearchHit } from "../domain/types.js";
import { describeSourceReference } from "./source-locator.js";

export interface KnowledgeContextOptions {
	/** 单条块正文的最大字符数。 */
	maxCharsPerHit?: number;
	/** 上下文总字符预算。 */
	maxChars?: number;
}

/**
 * 问答上下文：只使用检索服务返回的结构化结果，附带版本、来源和定位信息。
 * 回答层据此区分「有依据」「多来源归纳」「无依据」，不直接查 SQLite。
 */
export function buildKnowledgeContext(
	hits: readonly KnowledgeSearchHit[],
	options: KnowledgeContextOptions = {},
): string {
	if (hits.length === 0) {
		return "知识库中没有找到可用依据。请明确说明未找到依据，不要用推测补全。";
	}
	const maxPerHit = Math.max(100, options.maxCharsPerHit ?? 1200);
	const maxTotal = Math.max(maxPerHit, options.maxChars ?? 12000);
	const sections: string[] = [];
	let used = 0;
	for (const [index, hit] of hits.entries()) {
		const status =
			hit.versionStatus === "active"
				? "当前有效"
				: hit.versionStatus === "superseded"
					? "已被替代"
					: hit.versionStatus === "expired"
						? "已过期"
						: hit.versionStatus === "revoked"
							? "已撤销"
							: (hit.versionStatus ?? "未知状态");
		const content = hit.content.length > maxPerHit ? `${hit.content.slice(0, maxPerHit)}…` : hit.content;
		// Keep the source as a real Markdown file link. The desktop renderer can
		// preview absolute local paths, while a bare relative path is only text
		// and cannot be resolved reliably against the conversation cwd.
		const source = describeSourceReference(hit);
		const sourceLink = `[${source.path}](<${source.path}>)`;
		const section = [
			`[${index + 1}] 依据：《${hit.title}》${hit.revisionLabel ? ` ${hit.revisionLabel}` : ""}（${status}）`,
			`- 章节：${hit.headingPath ?? "正文"}`,
			`- 来源：${sourceLink} (${source.locator})`,
			`- 生效：${hit.effectiveFrom ?? "未标注"}${hit.effectiveTo ? ` ~ ${hit.effectiveTo}` : " ~ 至今"}`,
			`- 更新时间：${hit.updatedAt}`,
			`- 内容：${content}`,
		].join("\n");
		if (used + section.length > maxTotal && sections.length > 0) break;
		sections.push(section);
		used += section.length;
	}
	return [
		"以下为本地知识库检索到的依据。回答时区分单一来源结论、多来源归纳和知识库未覆盖部分；引用时保留编号、版本和来源。",
		...sections,
	].join("\n\n");
}
