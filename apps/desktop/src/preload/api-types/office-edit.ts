export interface OfficeXlsxEditInfo {
	revision: string;
	sheetNames: readonly string[];
	blockedReason?: string;
}

export interface OfficeXlsxCellEdit {
	address: string;
	value?: string | number | boolean | null;
	formula?: string;
	oldValue?: string | null;
}

export interface OfficeXlsxSheetEdits {
	sheet: string;
	patch: readonly OfficeXlsxCellEdit[];
}

export interface OfficeXlsxCellEditRequest {
	path: string;
	expectedRevision: string;
	sheets: readonly OfficeXlsxSheetEdits[];
}

export type OfficeXlsxCellEditResult =
	| { status: "saved"; revision: string; size: number; modifiedAt: number; applied: readonly string[] }
	| { status: "conflict"; revision: string; message: string }
	| { status: "rejected"; code: string; message: string };

export interface DesktopOfficeEditApi {
	readXlsxEditInfo(filePath: string): Promise<OfficeXlsxEditInfo>;
	saveXlsxCellEdits(request: OfficeXlsxCellEditRequest): Promise<OfficeXlsxCellEditResult>;
}
