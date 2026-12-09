/**
 * 政策元数据 sidecar。
 *
 * 正式发布的 PDF/DOCX 不应在正文里写「生效日期：xxxx」这类检索用字段，
 * 因此把版本与有效期信息放在知识库根目录的 policy-metadata.json 中，
 * 由调用方按 document_id 提供给索引层。文件缺失或损坏时返回空表，
 * 索引器仍会从正文做规则抽取，保持降级可用。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyMetadata } from "@astravia/runtime-knowledge-index";

export const POLICY_METADATA_FILE = "policy-metadata.json";

export function policyMetadataPath(root: string): string {
	return join(root, POLICY_METADATA_FILE);
}

const DATE_FIELDS = ["publishedAt", "effectiveFrom", "effectiveTo"] as const;
const TEXT_FIELDS = ["revisionLabel", "status", "approvalState", "changeSummary", "supersedesVersionId"] as const;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeDate(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const match = value.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/);
	if (!match) return undefined;
	const [, y, m, d] = match;
	return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function normalizeEntry(raw: unknown): PolicyMetadata | undefined {
	if (!isObject(raw)) return undefined;
	const result: PolicyMetadata = {};
	for (const key of DATE_FIELDS) {
		const value = normalizeDate(raw[key]);
		if (value) result[key] = value;
	}
	for (const key of TEXT_FIELDS) {
		const value = raw[key];
		if (typeof value === "string" && value.trim().length > 0) result[key] = value.trim();
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * 从正文抽取版本候选，供回退检索使用。
 * 这里刻意不 import 索引包的 extractPolicyMetadata：回退路径必须在 better-sqlite3
 * 加载失败时仍能工作，而索引包入口会触发原生模块加载。
 * 抽不到就留空，绝不把猜测当作正式元数据。
 */
export function extractPolicyMetadataFromBody(body: string): PolicyMetadata {
	const result: PolicyMetadata = {};
	const revision = body.match(/(?:版本号|修订版本|版本)\s*[:：]?\s*([Vv]?\d+(?:\.\d+)*)/);
	if (revision) result.revisionLabel = revision[1];
	const published = body.match(/(?:发布日期|发布时间|签发日期|发布于)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})/);
	if (published) result.publishedAt = normalizeDate(published[1]);
	const effective = body.match(
		/(?:生效日期|施行日期|自)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})(?:\s*日起?(?:施行|生效|执行)?)?/,
	);
	if (effective) result.effectiveFrom = normalizeDate(effective[1]);
	const until = body.match(/(?:有效期至|失效日期|截止日期)\s*[:：]?\s*(\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2})/);
	if (until) result.effectiveTo = normalizeDate(until[1]);
	if (/废止|撤销|失效/.test(body)) result.status = "revoked";
	return result;
}

/**
 * 读取 sidecar。兼容两种形状：
 * - `{ "doc-id": { effectiveFrom: "2025-04-01" } }`
 * - `{ "version": 1, "documents": { "doc-id": { ... } } }`
 */
export function readPolicyMetadata(root: string): Record<string, PolicyMetadata> {
	const path = policyMetadataPath(root);
	if (!existsSync(path)) return {};
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		const entries = isObject(parsed) && isObject(parsed.documents) ? parsed.documents : parsed;
		if (!isObject(entries)) return {};
		const result: Record<string, PolicyMetadata> = {};
		for (const [documentId, raw] of Object.entries(entries)) {
			const normalized = normalizeEntry(raw);
			if (normalized) result[documentId] = normalized;
		}
		return result;
	} catch {
		return {};
	}
}
