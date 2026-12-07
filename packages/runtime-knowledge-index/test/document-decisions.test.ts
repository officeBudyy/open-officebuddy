/** P1-3~5：重复候选人工处理、版本生命周期、关系链与条款级 compare。 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	compareVersions,
	confirmVersionStatus,
	type IndexablePage,
	listDocumentVersions,
	listDuplicateCandidates,
	listVersionRelations,
	openKnowledgeIndex,
	resolveDuplicateCandidate,
	restoreVersion,
	syncKnowledgeIndex,
} from "../src/index.js";

function page(id: string, hash: string, body: string, path: string): IndexablePage {
	return {
		frontmatter: {
			id,
			source: "default_kb",
			source_path: `default_kb/${path}`,
			source_hash: hash,
			title: id,
			summary: "",
			tags: ["政策"],
		},
		body,
		path: `${id}.md`,
	};
}

const BODY_V1 = "# 政策\n\n## 标准\n住宿费六百元。\n\n## 流程\n经理审批。";
const BODY_V2 = "# 政策\n\n## 标准\n住宿费四百元。\n\n## 流程\n经理审批。\n\n## 附则\n由财务部解释。";

describe("文档去重与版本管理", () => {
	it("同内容不同文档生成 duplicate_candidate，人工合并后标记旧文档删除", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-decisions-dup-"));
		const body = "# 政策\n\n## 标准\n同一份内容。";
		await syncKnowledgeIndex({
			root,
			pages: [page("doc-a", "same-hash", body, "a.md"), page("doc-b", "same-hash", body, "b.md")],
			raws: [
				{ source_path: "default_kb/a.md", source_hash: "same-hash" },
				{ source_path: "default_kb/b.md", source_hash: "same-hash" },
			],
			now: "2026-01-01T00:00:00.000Z",
		});
		const handle = await openKnowledgeIndex(root);
		try {
			const candidates = listDuplicateCandidates(handle.db);
			expect(candidates.length).toBe(1);
			resolveDuplicateCandidate(handle.db, {
				documentId: candidates[0].documentId,
				relatedDocumentId: candidates[0].relatedDocumentId,
				resolution: "merge",
				now: "2026-02-01T00:00:00.000Z",
			});
			const deleted = handle.db
				.prepare("SELECT status FROM document WHERE id = ?")
				.get(candidates[0].relatedDocumentId) as { status: string };
			expect(deleted.status).toBe("deleted");
			const relations = listVersionRelations(handle.db, candidates[0].documentId);
			expect(relations.some((relation) => relation.relationType === "supersedes")).toBe(true);
		} finally {
			handle.close();
		}
	});

	it("历史版本可浏览、恢复为当前，并给出条款级差异", async () => {
		const root = mkdtempSync(join(tmpdir(), "kb-decisions-ver-"));
		await syncKnowledgeIndex({
			root,
			pages: [page("doc-1", "v1", BODY_V1, "policy.md")],
			now: "2026-01-01T00:00:00.000Z",
		});
		await syncKnowledgeIndex({
			root,
			pages: [page("doc-1", "v2", BODY_V2, "policy.md")],
			now: "2026-06-01T00:00:00.000Z",
		});
		const handle = await openKnowledgeIndex(root);
		try {
			const versions = listDocumentVersions(handle.db, "doc-1");
			expect(versions).toHaveLength(2);
			const [newest, oldest] = versions;
			const diff = compareVersions(handle.db, oldest.id, newest.id);
			expect(diff.added).toContain("政策 > 附则");
			expect(diff.modified.some((item) => item.heading === "政策 > 标准")).toBe(true);
			expect(diff.removed).toHaveLength(0);

			restoreVersion(handle.db, { versionId: oldest.id, now: "2026-07-01T00:00:00.000Z" });
			const statuses = listDocumentVersions(handle.db, "doc-1");
			expect(statuses.find((v) => v.id === oldest.id)?.status).toBe("active");
			expect(statuses.find((v) => v.id === newest.id)?.status).toBe("superseded");

			confirmVersionStatus(handle.db, {
				versionId: newest.id,
				status: "revoked",
				now: "2026-08-01T00:00:00.000Z",
			});
			expect(listDocumentVersions(handle.db, "doc-1").find((v) => v.id === newest.id)?.status).toBe("revoked");
		} finally {
			handle.close();
		}
	});
});
