import type { ToolCallBlock } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { classifyFileKind, deriveSessionArtifacts, resolveProjectionPath } from "./artifact-projection";

function toolCall(overrides: Partial<ToolCallBlock> & Pick<ToolCallBlock, "toolName" | "args">): ToolCallBlock {
	return {
		type: "tool_call",
		toolCallId: overrides.toolCallId ?? `call-${overrides.toolName}`,
		status: "success",
		...overrides,
	} as ToolCallBlock;
}

function agentMessage(blocks: ToolCallBlock[], timestamp = 1_000): ChatConversationItem {
	return {
		kind: "agent",
		role: "assistant",
		id: `msg-${timestamp}`,
		turnId: "turn-1",
		authorId: "agent",
		phase: "completed",
		blocks,
		timestamp,
	} as ChatConversationItem;
}

describe("resolveProjectionPath", () => {
	it("resolves relative paths against the session cwd", () => {
		expect(resolveProjectionPath("reports/q1.xlsx", "/work")).toBe("/work/reports/q1.xlsx");
	});

	it("keeps absolute paths and POSIX/Windows forms untouched", () => {
		expect(resolveProjectionPath("/abs/a.docx", "/work")).toBe("/abs/a.docx");
		expect(resolveProjectionPath("C:\\doc\\a.docx", "/work")).toBe("C:\\doc\\a.docx");
	});

	it("leaves relative paths as-is when the session has no cwd", () => {
		expect(resolveProjectionPath("a.docx", null)).toBe("a.docx");
	});
});

describe("classifyFileKind", () => {
	it("maps office extensions to their result classes", () => {
		expect(classifyFileKind("docx")).toBe("document");
		expect(classifyFileKind("xlsx")).toBe("spreadsheet");
		expect(classifyFileKind("pptx")).toBe("presentation");
		expect(classifyFileKind("png")).toBe("image");
		expect(classifyFileKind("md")).toBe("document");
		expect(classifyFileKind("txt")).toBe("text");
	});

	it("falls back to other", () => {
		expect(classifyFileKind("bin")).toBe("other");
		expect(classifyFileKind("")).toBe("other");
	});
});

describe("deriveSessionArtifacts", () => {
	it("returns nothing when the session wrote no files", () => {
		const items = [
			agentMessage([
				toolCall({ toolName: "read", args: { path: "/work/a.ts" } }),
				toolCall({ toolName: "bash", args: { command: "ls" } }),
			]),
		];
		expect(deriveSessionArtifacts(items, "/work")).toEqual([]);
	});

	it("projects write/edit calls with resolved absolute paths", () => {
		const items = [
			agentMessage([
				toolCall({ toolName: "write", toolCallId: "w1", args: { path: "out/report.docx" }, startedAt: 100 }),
				toolCall({ toolName: "edit", toolCallId: "e1", args: { path: "/work/budget.xlsx" }, startedAt: 200 }),
			]),
		];
		const artifacts = deriveSessionArtifacts(items, "/work");
		expect(artifacts.map((file) => [file.path, file.change, file.kind])).toEqual([
			["/work/budget.xlsx", "modified", "spreadsheet"],
			["/work/out/report.docx", "added", "document"],
		]);
	});

	it("folds repeated writes to one row, keeping the latest status", () => {
		const items = [
			agentMessage(
				[toolCall({ toolName: "write", toolCallId: "w1", args: { path: "/work/a.md" }, status: "pending" })],
				1_000,
			),
			agentMessage(
				[
					toolCall({
						toolName: "edit",
						toolCallId: "e1",
						args: { path: "/work/a.md" },
						status: "success",
						startedAt: 2_000,
					}),
				],
				2_000,
			),
		];
		const [artifact, ...rest] = deriveSessionArtifacts(items, "/work");
		expect(rest).toHaveLength(0);
		expect(artifact).toMatchObject({
			path: "/work/a.md",
			status: "done",
			toolCallId: "e1",
			toolName: "edit",
		});
	});

	it("models export tools as new files", () => {
		const items = [
			agentMessage([toolCall({ toolName: "html_to_pdf", args: { input: "a.html", output: "/work/a.pdf" } })]),
		];
		const [artifact] = deriveSessionArtifacts(items, "/work");
		expect(artifact).toMatchObject({ path: "/work/a.pdf", change: "added", kind: "other" });
	});

	it("marks failed and cancelled calls as failed", () => {
		const items = [
			agentMessage([
				toolCall({ toolName: "write", toolCallId: "w1", args: { path: "/work/a.md" }, status: "error" }),
				toolCall({ toolName: "write", toolCallId: "w2", args: { path: "/work/b.md" }, status: "cancelled" }),
			]),
		];
		expect(deriveSessionArtifacts(items, "/work").every((file) => file.status === "failed")).toBe(true);
	});

	it("keeps same-named files at different paths as separate rows", () => {
		const items = [
			agentMessage([
				toolCall({ toolName: "write", args: { path: "/work/a/report.xlsx" } }),
				toolCall({ toolName: "write", toolCallId: "w2", args: { path: "/work/b/report.xlsx" } }),
			]),
		];
		const artifacts = deriveSessionArtifacts(items, "/work");
		expect(artifacts).toHaveLength(2);
		expect(artifacts.map((file) => file.name)).toEqual(["report.xlsx", "report.xlsx"]);
	});

	it("ignores write calls without a usable path", () => {
		const items = [agentMessage([toolCall({ toolName: "write", args: {} })])];
		expect(deriveSessionArtifacts(items, "/work")).toEqual([]);
	});
});
