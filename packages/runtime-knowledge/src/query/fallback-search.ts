/**
 * 索引不可用时的版本感知回退检索。
 *
 * 真相源是 wiki 页 + policy-metadata.json（不依赖 SQLite / 原生模块），
 * 按文档 id 合并 sidecar 元数据与正文候选，再应用 current / as-of / all 三种模式。
 * compare 明确返回不可用提示，绝不静默退化为全量历史查询。
 */
import type { KnowledgeSearchHit } from "@astravia/runtime-knowledge-index";
import { extractPolicyMetadataFromBody, readPolicyMetadata } from "../domain/policy-metadata.js";
import { scanWikiPages } from "../storage/file-knowledge-store.js";
import type { FilteredPage } from "./knowledge-query.js";
import { queryByTags } from "./knowledge-query.js";

export type FallbackPolicyMode = "current" | "as-of" | "all" | "compare";

export interface FallbackSearchInput {
	query: string;
	topK?: number;
	filters?: {
		documentIds?: string[];
		sourceTypes?: string[];
		tags?: string[];
		updatedAfter?: string;
	};
	policyMode?: FallbackPolicyMode;
	asOf?: string;
	now?: string;
}

export interface FallbackResult {
	source: "tags";
	hits: KnowledgeSearchHit[];
	/** compare 等不支持的能力在此说明，问答层必须展示而不是忽略。 */
	notice?: string;
}

const INACTIVE_STATUSES = new Set(["superseded", "expired", "revoked", "draft", "pending_review"]);

/** 分词命中率低于该值的页面视为不相关。0.3 来自评测集阈值扫参（0.15/0.3/0.4/0.5）：过低会
 * 把无关文档拉进结果，过高丢失同义改写召回；0.3 时 Recall@5 最高。 */
const FALLBACK_MATCH_THRESHOLD = 0.3;

function normalizeStatus(value: string | undefined): string {
	const raw = (value ?? "").toLowerCase().trim();
	if (/已替代|被替代/.test(raw)) return "superseded";
	if (/已过期|失效/.test(raw)) return "expired";
	if (/已撤销|废止/.test(raw)) return "revoked";
	if (raw === "active" || raw === "有效" || raw === "生效") return "active";
	return raw === "" ? "active" : raw;
}

function dateOnly(value: string | undefined): string | undefined {
	return value?.slice(0, 10);
}

/** 从提问中抽取历史时点，避免用现行政策回答「2024 年当时」这类问题。 */
export function resolveFallbackWindow(input: FallbackSearchInput): { mode: FallbackPolicyMode; asOf?: string } {
	if (input.policyMode) {
		return { mode: input.policyMode, asOf: input.asOf ? dateOnly(input.asOf) : undefined };
	}
	if (/当时|历史|之前|那年|彼时/.test(input.query)) {
		const year = input.query.match(/(?:19|20)\d{2}\s*年?/);
		if (year) return { mode: "as-of", asOf: `${year[0].replace(/\D/g, "")}-12-31` };
	}
	return { mode: "current" };
}

/** 合并 wiki 页的元数据：sidecar 显式值优先，正文候选兜底。 */
export interface ResolvedPageMeta {
	revisionLabel?: string;
	effectiveFrom?: string;
	effectiveTo?: string;
	status: string;
	updatedAt: string;
}

export function resolvePageMeta(
	page: { frontmatter: { id: string; updated_at: string }; body: string },
	sidecar: Record<string, import("@astravia/runtime-knowledge-index").PolicyMetadata>,
): ResolvedPageMeta {
	const fromBody = extractPolicyMetadataFromBody(page.body);
	const explicit = sidecar[page.frontmatter.id] ?? {};
	return {
		revisionLabel: explicit.revisionLabel ?? fromBody.revisionLabel,
		effectiveFrom: dateOnly(explicit.effectiveFrom ?? fromBody.effectiveFrom),
		effectiveTo: dateOnly(explicit.effectiveTo ?? fromBody.effectiveTo),
		status: normalizeStatus(explicit.status ?? fromBody.status),
		updatedAt: page.frontmatter.updated_at,
	};
}

function inPolicyWindow(meta: ResolvedPageMeta, mode: FallbackPolicyMode, asOf: string): boolean {
	if (mode === "all") return true;
	if (mode === "as-of") {
		if (meta.status === "revoked") return false;
		return (!meta.effectiveFrom || meta.effectiveFrom <= asOf) && (!meta.effectiveTo || meta.effectiveTo >= asOf);
	}
	// current：默认排除已替代/已过期/已撤销，以及尚未生效或已过期的版本。
	if (INACTIVE_STATUSES.has(meta.status)) return false;
	return (!meta.effectiveFrom || meta.effectiveFrom <= asOf) && (!meta.effectiveTo || meta.effectiveTo >= asOf);
}

/**
 * 把提问拆成检索 token：中文用单字 + bigram，英文/数字按词。
 * 整句子串匹配对自然语言提问几乎必然为 0（"现在能报多少"不会逐字出现在正文），
 * 必须用与 FTS5 相同的思路做 token 级召回。
 */
export function queryTokens(query: string): string[] {
	const tokens = new Set<string>();
	const normalized = query.toLowerCase().trim();
	for (const match of normalized.matchAll(/[\p{Script=Han}]+|[a-z0-9]+/gu)) {
		const run = match[0];
		if (/^[\p{Script=Han}]+$/u.test(run)) {
			const chars = [...run];
			for (const char of chars) tokens.add(char);
			for (let i = 0; i < chars.length - 1; i += 1) tokens.add(chars[i] + chars[i + 1]);
		} else {
			tokens.add(run);
		}
	}
	return [...tokens];
}

function matchScore(text: string, tokens: readonly string[]): number {
	const haystack = text.toLowerCase();
	let hits = 0;
	for (const token of tokens) if (haystack.includes(token)) hits += 1;
	return tokens.length === 0 ? 0 : hits / tokens.length;
}

/** 抽取命中附近的正文片段，避免只返回 summary 让问答层无据可依。 */
function snippet(body: string, needle: string, maxChars = 1200): string {
	const text = body.trim();
	const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
	if (at < 0) return text.slice(0, maxChars);
	const start = Math.max(0, at - 160);
	const content = text.slice(start, start + maxChars);
	return `${start > 0 ? "…" : ""}${content}${start + maxChars < text.length ? "…" : ""}`;
}

function locator(body: string, needle: string): string | undefined {
	if (!needle) return undefined;
	const line = body.split("\n").findIndex((text) => text.toLowerCase().includes(needle.toLowerCase()));
	return line >= 0 ? `wiki:L${line + 1}` : undefined;
}

/** 与索引层一致的来源路径：wiki 相对路径用于预览，raw 路径用于真实文件定位。 */
export function fallbackSourcePath(page: { frontmatter: { source_path: string }; path: string }): string {
	return page.frontmatter.source_path || page.path;
}

export async function fallbackSearch(root: string, input: FallbackSearchInput): Promise<FallbackResult> {
	const { mode, asOf } = resolveFallbackWindow(input);
	if (mode === "compare") {
		return {
			source: "tags",
			hits: [],
			notice:
				"索引不可用时不提供版本比较能力（compare 未启用）。请使用 current / as-of / all 模式，或在索引恢复后再比较。",
		};
	}

	const sidecar = readPolicyMetadata(root);
	const [{ pages }, raws] = await Promise.all([
		scanWikiPages(root),
		import("../storage/file-knowledge-store.js").then((m) => m.scanRaws(root)),
	]);
	const today = dateOnly(input.now ?? new Date().toISOString()) ?? "";
	const effectiveAsOf = mode === "as-of" ? (asOf ?? today) : today;
	const needle = input.query.trim();
	const tokens = queryTokens(input.query);
	const rawBySource = new Map(raws.map((raw) => [raw.source_path, raw]));
	const live = pages.filter((page) => page.frontmatter.orphaned_at == null);

	const selected = live.filter((page) => {
		const fm = page.frontmatter;
		if (input.filters?.documentIds?.length && !input.filters.documentIds.includes(fm.id)) return false;
		if (
			input.filters?.sourceTypes?.length &&
			!input.filters.sourceTypes.includes(rawBySource.get(fm.source_path)?.source ?? "")
		) {
			return false;
		}
		if (input.filters?.updatedAfter && fm.updated_at < input.filters.updatedAfter) return false;
		return inPolicyWindow(resolvePageMeta(page, sidecar), mode, effectiveAsOf);
	});

	let matched: typeof selected;
	const scores = new Map<string, number>();
	if (input.filters?.tags?.length) {
		const byTags = new Set((await queryByTags(root, { all: input.filters.tags })).map((page) => page.id));
		matched = selected.filter((page) => byTags.has(page.frontmatter.id));
	} else if (tokens.length > 0) {
		for (const page of selected) {
			const score = matchScore(`${page.frontmatter.title} ${page.frontmatter.summary} ${page.body}`, tokens);
			if (score > FALLBACK_MATCH_THRESHOLD) scores.set(page.frontmatter.id, score);
		}
		matched = selected.filter((page) => scores.has(page.frontmatter.id));
		matched.sort((a, b) => (scores.get(b.frontmatter.id) ?? 0) - (scores.get(a.frontmatter.id) ?? 0));
	} else {
		matched = selected;
	}

	// 相关度优先；当前有效版本优先；最后按更新时间倒序，避免旧政策排在答案前面。
	matched.sort((a, b) => {
		const scoreDiff = (scores.get(b.frontmatter.id) ?? 0) - (scores.get(a.frontmatter.id) ?? 0);
		if (scoreDiff !== 0) return scoreDiff;
		const statusA = resolvePageMeta(a, sidecar).status === "active" ? 1 : 0;
		const statusB = resolvePageMeta(b, sidecar).status === "active" ? 1 : 0;
		return statusB - statusA || b.frontmatter.updated_at.localeCompare(a.frontmatter.updated_at);
	});

	const hits: KnowledgeSearchHit[] = matched.slice(0, input.topK ?? 8).map((page) => {
		const meta = resolvePageMeta(page, sidecar);
		return {
			blockId: `${page.frontmatter.id}:fallback`,
			documentId: page.frontmatter.id,
			versionId: `${page.frontmatter.id}:${meta.revisionLabel ?? meta.updatedAt}`,
			title: page.frontmatter.title,
			content: snippet(page.body, needle),
			headingPath: undefined,
			sourcePath: fallbackSourcePath(page),
			sourceKind: "raw",
			wikiPath: page.path,
			sourceLocator: locator(page.body, needle),
			tags: page.frontmatter.tags,
			revisionLabel: meta.revisionLabel,
			versionStatus: meta.status,
			effectiveFrom: meta.effectiveFrom,
			effectiveTo: meta.effectiveTo,
			updatedAt: meta.updatedAt,
			finalScore: 1,
		};
	});
	return { source: "tags", hits };
}

/** 兼容旧调用：只按标签过滤时也返回正文片段。 */
export async function fallbackByTags(root: string, tags: string[]): Promise<FilteredPage[]> {
	return queryByTags(root, { all: tags });
}
