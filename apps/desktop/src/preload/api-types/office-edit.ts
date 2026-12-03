export interface OfficeXlsxEditInfo {
	revision: string;
	sheetNames: readonly string[];
	blockedReason?: string;
}

export interface OfficeXlsxWorkbookSaveRequest {
	path: string;
	/** 打开时算出的 sha256；与磁盘不一致即 conflict。 */
	expectedRevision: string;
	/** 完整工作簿字节，base64（跨 IPC 传 ArrayBuffer 会被结构化克隆放大）。 */
	data: string;
}

export type OfficeXlsxWorkbookSaveResult =
	| { status: "saved"; revision: string; size: number; modifiedAt: number }
	| { status: "conflict"; revision: string; message: string }
	| { status: "rejected"; code: string; message: string };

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
	/** 预览器整份写回：revision 校验 + 原子写盘 + 宏/外链拦截。 */
	saveXlsxWorkbook(request: OfficeXlsxWorkbookSaveRequest): Promise<OfficeXlsxWorkbookSaveResult>;
	/** 另存为副本：只新建文件，不碰原文件。 */
	saveXlsxWorkbookAs(request: OfficeXlsxWorkbookSaveRequest): Promise<OfficeXlsxWorkbookSaveResult>;
}
