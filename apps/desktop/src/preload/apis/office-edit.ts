import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";
import type { OfficeXlsxCellEditRequest, OfficeXlsxWorkbookSaveRequest } from "../api-types/office-edit.js";

const CHANNELS = {
	READ_XLSX_INFO: "astravia:office-edit:read-xlsx-info",
	SAVE_XLSX_CELLS: "astravia:office-edit:save-xlsx-cells",
	SAVE_XLSX_WORKBOOK: "astravia:office-edit:save-xlsx-workbook",
	SAVE_XLSX_WORKBOOK_AS: "astravia:office-edit:save-xlsx-workbook-as",
} as const;

export function createOfficeEditApi(ipc: IpcRenderer): Pick<DesktopApi, "officeEdit"> {
	return {
		officeEdit: {
			readXlsxEditInfo: (filePath) => ipc.invoke(CHANNELS.READ_XLSX_INFO, filePath),
			saveXlsxCellEdits: (request: OfficeXlsxCellEditRequest) => ipc.invoke(CHANNELS.SAVE_XLSX_CELLS, request),
			saveXlsxWorkbook: (request: OfficeXlsxWorkbookSaveRequest) => ipc.invoke(CHANNELS.SAVE_XLSX_WORKBOOK, request),
			saveXlsxWorkbookAs: (request: OfficeXlsxWorkbookSaveRequest) =>
				ipc.invoke(CHANNELS.SAVE_XLSX_WORKBOOK_AS, request),
		},
	};
}
