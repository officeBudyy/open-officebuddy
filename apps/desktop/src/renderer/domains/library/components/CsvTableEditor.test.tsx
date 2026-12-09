// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CsvTableEditor } from "./CsvTableEditor";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const api = vi.hoisted(() => ({
	readCsv: vi.fn(),
	writeCsv: vi.fn(),
	onCsvChanged: vi.fn(() => () => undefined),
}));

beforeEach(() => {
	api.readCsv.mockReset();
	api.writeCsv.mockReset();
	api.onCsvChanged.mockClear();
	api.readCsv.mockResolvedValue({
		path: "/资料/工作台.csv",
		headers: ["id", "事项"],
		rows: [["1", "整理日报"]],
		mtimeMs: 1,
	});
	api.writeCsv.mockImplementation(async (_path: string, rows: string[][]) => ({
		path: "/资料/工作台.csv",
		headers: ["id", "事项"],
		rows,
		mtimeMs: 2,
	}));
	Object.assign(window, {
		astravia: {
			library: api,
			shell: {},
			fs: {},
			session: {},
		},
	});
});

describe("CsvTableEditor", () => {
	it("编辑单元格后保存写回完整二维数组", async () => {
		render(<CsvTableEditor path="/资料/工作台.csv" />);
		await waitFor(() => expect(screen.getByDisplayValue("整理日报")).toBeTruthy());

		fireEvent.change(screen.getByDisplayValue("整理日报"), { target: { value: "整理周报" } });
		fireEvent.click(screen.getByText("library.save"));

		await waitFor(() =>
			expect(api.writeCsv).toHaveBeenCalledWith("/资料/工作台.csv", [["1", "整理周报"]]),
		);
	});

	it("新增行后保存包含空的新记录", async () => {
		render(<CsvTableEditor path="/资料/工作台.csv" />);
		await waitFor(() => expect(screen.getByDisplayValue("整理日报")).toBeTruthy());

		fireEvent.click(screen.getByText("library.addRow"));
		fireEvent.click(screen.getByText("library.save"));

		await waitFor(() =>
			expect(api.writeCsv).toHaveBeenCalledWith("/资料/工作台.csv", [
				["1", "整理日报"],
				["", ""],
			]),
		);
	});
});
