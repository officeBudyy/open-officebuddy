import { describe, expect, it } from "vitest";
import {
	checkWorkbookSafeToWrite,
	parseCellAddress,
	parseRange,
	type SelectionContext,
	summarizePatch,
	validateDocxParagraphProposal,
	validateXlsxCellsProposal,
} from "./contract";

const XLSX_CONTEXT: SelectionContext = {
	path: "/work/台账.xlsx",
	format: "xlsx",
	revision: "rev-1",
	sheet: "台账",
	range: "B2:C4",
	selectedText: "120\t45\n80\t0\n200\t120",
};

const DOCX_CONTEXT: SelectionContext = {
	path: "/work/报告.docx",
	format: "docx",
	revision: "rev-d",
	paragraph: 3,
	selectedText: "第二段正文内容",
};

function xlsxProposal(patch: unknown[], overrides: Record<string, unknown> = {}) {
	return { kind: "xlsx-cells", path: "/work/台账.xlsx", revision: "rev-1", sheet: "台账", patch, ...overrides };
}

describe("parseCellAddress / parseRange", () => {
	it("parses single addresses", () => {
		expect(parseCellAddress("C3")).toEqual({ row: 3, column: 3 });
		expect(parseCellAddress("AA10")).toEqual({ row: 10, column: 27 });
		expect(parseCellAddress("c3")).toBeNull();
		expect(parseCellAddress("3C")).toBeNull();
		expect(parseCellAddress("A0")).toBeNull();
		expect(parseCellAddress("XFE1")).toBeNull();
		expect(parseCellAddress("A1048577")).toBeNull();
	});

	it("normalises ranges in either direction", () => {
		expect(parseRange("C4:B2")).toEqual({ startRow: 2, endRow: 4, startColumn: 2, endColumn: 3 });
		expect(parseRange("B2")).toEqual({ startRow: 2, endRow: 2, startColumn: 2, endColumn: 2 });
		expect(parseRange("B2:")).toBeNull();
	});
});

describe("validateXlsxCellsProposal", () => {
	it("accepts a patch inside the selection", () => {
		const result = validateXlsxCellsProposal(xlsxProposal([{ address: "C3", value: 99 }]), XLSX_CONTEXT, "rev-1");
		expect(result.ok).toBe(true);
	});

	it("rejects a path that is not the open file", () => {
		const result = validateXlsxCellsProposal(
			xlsxProposal([{ address: "C3", value: 1 }], { path: "/work/other.xlsx" }),
			XLSX_CONTEXT,
			"rev-1",
		);
		expect(result).toMatchObject({ ok: false, code: "path-mismatch" });
	});

	it("rejects when the file changed since the selection was taken", () => {
		const result = validateXlsxCellsProposal(xlsxProposal([{ address: "C3", value: 1 }]), XLSX_CONTEXT, "rev-2");
		expect(result).toMatchObject({ ok: false, code: "revision-mismatch" });
	});

	it("rejects a different sheet than the selection", () => {
		const result = validateXlsxCellsProposal(
			xlsxProposal([{ address: "C3", value: 1 }], { sheet: "汇总" }),
			XLSX_CONTEXT,
			"rev-1",
		);
		expect(result).toMatchObject({ ok: false, code: "sheet-mismatch" });
	});

	it("rejects targets outside the selected range", () => {
		const result = validateXlsxCellsProposal(xlsxProposal([{ address: "Z99", value: 1 }]), XLSX_CONTEXT, "rev-1");
		expect(result).toMatchObject({ ok: false, code: "range-outside-selection" });
	});

	it("rejects an empty patch", () => {
		expect(validateXlsxCellsProposal(xlsxProposal([]), XLSX_CONTEXT, "rev-1")).toMatchObject({
			ok: false,
			code: "empty-patch",
		});
	});

	it("rejects value and formula together", () => {
		expect(
			validateXlsxCellsProposal(
				xlsxProposal([{ address: "C3", value: 1, formula: "SUM(B2:B3)" }]),
				XLSX_CONTEXT,
				"rev-1",
			),
		).toMatchObject({ ok: false, code: "conflicting-payload" });
	});

	it("rejects a patch with neither value nor formula", () => {
		expect(validateXlsxCellsProposal(xlsxProposal([{ address: "C3" }]), XLSX_CONTEXT, "rev-1")).toMatchObject({
			ok: false,
			code: "bad-shape",
		});
	});

	it("rejects a formula that keeps its leading equals sign", () => {
		expect(
			validateXlsxCellsProposal(xlsxProposal([{ address: "C3", formula: "=SUM(B2:B3)" }]), XLSX_CONTEXT, "rev-1"),
		).toMatchObject({ ok: false, code: "invalid-formula" });
	});

	it("rejects cross-workbook and quoted-sheet references", () => {
		for (const formula of ["[Book1.xlsx]Sheet1!A1", "'其它表'!A1"]) {
			expect(
				validateXlsxCellsProposal(xlsxProposal([{ address: "C3", formula }]), XLSX_CONTEXT, "rev-1"),
			).toMatchObject({ ok: false, code: "external-links" });
		}
	});

	it("rejects duplicate addresses in one proposal", () => {
		expect(
			validateXlsxCellsProposal(
				xlsxProposal([
					{ address: "C3", value: 1 },
					{ address: "c3", value: 2 },
				]),
				XLSX_CONTEXT,
				"rev-1",
			),
		).toMatchObject({ ok: false, code: "bad-shape" });
	});

	it("rejects a docx context", () => {
		expect(
			validateXlsxCellsProposal(xlsxProposal([{ address: "C3", value: 1 }]), DOCX_CONTEXT, "rev-d"),
		).toMatchObject({
			ok: false,
			code: "unsupported-format",
		});
	});
});

describe("validateDocxParagraphProposal", () => {
	const proposal = {
		kind: "docx-paragraph",
		path: "/work/报告.docx",
		paragraph: 3,
		oldText: "第二段正文内容",
		newText: "改写后",
	};

	it("accepts an in-range paragraph rewrite", () => {
		expect(validateDocxParagraphProposal(proposal, DOCX_CONTEXT, "rev-d").ok).toBe(true);
	});

	it("rejects a paragraph other than the selected one", () => {
		expect(validateDocxParagraphProposal({ ...proposal, paragraph: 4 }, DOCX_CONTEXT, "rev-d")).toMatchObject({
			ok: false,
			code: "paragraph-mismatch",
		});
	});

	it("rejects an external modification", () => {
		expect(validateDocxParagraphProposal(proposal, DOCX_CONTEXT, "rev-other")).toMatchObject({
			ok: false,
			code: "revision-mismatch",
		});
	});

	it("rejects a no-op rewrite", () => {
		expect(
			validateDocxParagraphProposal({ ...proposal, newText: proposal.oldText }, DOCX_CONTEXT, "rev-d"),
		).toMatchObject({ ok: false, code: "noop" });
	});

	it("rejects an empty old text", () => {
		expect(validateDocxParagraphProposal({ ...proposal, oldText: "" }, DOCX_CONTEXT, "rev-d")).toMatchObject({
			ok: false,
			code: "paragraph-mismatch",
		});
	});
});

describe("checkWorkbookSafeToWrite", () => {
	it("passes a plain workbook", () => {
		expect(checkWorkbookSafeToWrite({ hasMacros: false, hasExternalLinks: false })).toBeNull();
	});

	it("explains why macro workbooks are refused", () => {
		const rejection = checkWorkbookSafeToWrite({ hasMacros: true, hasExternalLinks: false });
		expect(rejection?.code).toBe("macro-workbook");
		expect(rejection?.message).toContain("VBA");
	});

	it("explains why external links are refused", () => {
		expect(checkWorkbookSafeToWrite({ hasMacros: false, hasExternalLinks: true })?.code).toBe("external-links");
	});

	it("explains why protected sheets are refused", () => {
		expect(checkWorkbookSafeToWrite({ hasMacros: false, hasExternalLinks: false, sheetProtected: true })?.code).toBe(
			"protected-structure",
		);
	});
});

describe("summarizePatch", () => {
	it("renders old → new per cell", () => {
		const result = validateXlsxCellsProposal(
			xlsxProposal([{ address: "C3", value: 99, oldValue: "120" }]),
			XLSX_CONTEXT,
			"rev-1",
		);
		if (!result.ok) throw new Error("expected accepted proposal");
		expect(summarizePatch(result.proposal)).toEqual(["C3：120 → 99"]);
	});

	it("renders formulas with an equals sign", () => {
		const result = validateXlsxCellsProposal(
			xlsxProposal([{ address: "C3", formula: "SUM(B2:B3)" }]),
			XLSX_CONTEXT,
			"rev-1",
		);
		if (!result.ok) throw new Error("expected accepted proposal");
		expect(summarizePatch(result.proposal)).toEqual(["C3： → =SUM(B2:B3)"]);
	});

	it("summarises paragraph rewrites", () => {
		const result = validateDocxParagraphProposal(
			{ kind: "docx-paragraph", path: "/work/报告.docx", paragraph: 3, oldText: "旧", newText: "新" },
			DOCX_CONTEXT,
			"rev-d",
		);
		if (!result.ok) throw new Error("expected accepted proposal");
		expect(summarizePatch(result.proposal)).toEqual(["第 3 段：旧 → 新"]);
	});
});
