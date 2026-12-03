import { ipcMain } from "electron";
import type { OfficeXlsxCellEditRequest, OfficeXlsxWorkbookSaveRequest } from "../../preload/api-types/office-edit.js";
import { applyXlsxCellEdits, readOfficeSelectionFacts } from "../office-edit/office-edit-service.js";
import { saveXlsxWorkbook, saveXlsxWorkbookAs } from "../office-edit/workbook-save.js";

const CHANNELS = {
	READ_XLSX_INFO: "astravia:office-edit:read-xlsx-info",
	SAVE_XLSX_CELLS: "astravia:office-edit:save-xlsx-cells",
	SAVE_XLSX_WORKBOOK: "astravia:office-edit:save-xlsx-workbook",
	SAVE_XLSX_WORKBOOK_AS: "astravia:office-edit:save-xlsx-workbook-as",
} as const;

function requireString(value: unknown, name: string): asserts value is string {
	if (typeof value !== "string" || value.trim().length === 0) throw new Error(`Invalid ${name}`);
}

export function registerOfficeEditIpc(): () => void {
	ipcMain.handle(CHANNELS.READ_XLSX_INFO, async (_event, filePath: unknown) => {
		requireString(filePath, "filePath");
		return await readOfficeSelectionFacts(filePath, "xlsx");
	});

	ipcMain.handle(CHANNELS.SAVE_XLSX_CELLS, async (_event, request: unknown) => {
		if (typeof request !== "object" || request === null) throw new Error("Invalid Office edit request");
		const input = request as Partial<OfficeXlsxCellEditRequest>;
		requireString(input.path, "path");
		requireString(input.expectedRevision, "expectedRevision");
		if (!Array.isArray(input.sheets)) throw new Error("Invalid sheets");
		return await applyXlsxCellEdits(input as OfficeXlsxCellEditRequest);
	});

	ipcMain.handle(CHANNELS.SAVE_XLSX_WORKBOOK, async (_event, request: unknown) => {
		if (typeof request !== "object" || request === null) throw new Error("Invalid workbook save request");
		const input = request as Partial<OfficeXlsxWorkbookSaveRequest>;
		requireString(input.path, "path");
		requireString(input.expectedRevision, "expectedRevision");
		if (typeof input.data !== "string" || input.data.length === 0) throw new Error("Invalid workbook data");
		return await saveXlsxWorkbook(input as OfficeXlsxWorkbookSaveRequest);
	});

	ipcMain.handle(CHANNELS.SAVE_XLSX_WORKBOOK_AS, async (_event, request: unknown) => {
		if (typeof request !== "object" || request === null) throw new Error("Invalid workbook save-as request");
		const input = request as Partial<OfficeXlsxWorkbookSaveRequest>;
		requireString(input.path, "path");
		if (typeof input.data !== "string" || input.data.length === 0) throw new Error("Invalid workbook data");
		return await saveXlsxWorkbookAs(input as OfficeXlsxWorkbookSaveRequest);
	});

	return () => {
		ipcMain.removeHandler(CHANNELS.READ_XLSX_INFO);
		ipcMain.removeHandler(CHANNELS.SAVE_XLSX_CELLS);
		ipcMain.removeHandler(CHANNELS.SAVE_XLSX_WORKBOOK);
		ipcMain.removeHandler(CHANNELS.SAVE_XLSX_WORKBOOK_AS);
	};
}
