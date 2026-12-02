import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";
import type { OfficeXlsxCellEditRequest } from "../api-types/office-edit.js";

const CHANNELS = {
	READ_XLSX_INFO: "astravia:office-edit:read-xlsx-info",
	SAVE_XLSX_CELLS: "astravia:office-edit:save-xlsx-cells",
} as const;

export function createOfficeEditApi(ipc: IpcRenderer): Pick<DesktopApi, "officeEdit"> {
	return {
		officeEdit: {
			readXlsxEditInfo: (filePath) => ipc.invoke(CHANNELS.READ_XLSX_INFO, filePath),
			saveXlsxCellEdits: (request: OfficeXlsxCellEditRequest) => ipc.invoke(CHANNELS.SAVE_XLSX_CELLS, request),
		},
	};
}
