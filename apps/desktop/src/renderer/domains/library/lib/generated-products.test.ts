import type { HistoryEntry } from "@astravia/runtime-core";
import { describe, expect, it } from "vitest";
import { extractModifiedPaths, resolveGeneratedPath } from "./generated-products";

describe("generated product history", () => {
	it("extracts paths from file-producing assistant tool calls", () => {
		const history = [
			{
				type: "message",
				message: {
					role: "assistant",
					content: [
						{ type: "toolCall", id: "1", name: "read", arguments: { path: "notes.md" } },
						{ type: "toolCall", id: "2", name: "write", arguments: { path: "workbench.html" } },
						{ type: "toolCall", id: "3", name: "edit", arguments: { path: "data.csv" } },
						{ type: "toolCall", id: "4", name: "export_file", arguments: { output_path: "report.xlsx" } },
						{ type: "toolCall", id: "5", name: "doc_to_pdf", arguments: { output: "report.pdf" } },
					],
				},
			},
		] as unknown as HistoryEntry[];

		expect(extractModifiedPaths(history)).toEqual(["workbench.html", "data.csv", "report.xlsx", "report.pdf"]);
	});

	it("resolves relative tool paths under the session working directory", () => {
		expect(resolveGeneratedPath("/workspace/task", "./workbench.html")).toBe("/workspace/task/workbench.html");
		expect(resolveGeneratedPath("/workspace/task", "/tmp/result.xlsx")).toBe("/tmp/result.xlsx");
	});
});
