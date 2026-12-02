import type { ResultFileKind } from "../types";

/** 结果区列表行的图标。统一 solar 线性风格，与仓库其它列表一致。 */
export function kindIconClass(kind: ResultFileKind): string {
	switch (kind) {
		case "document":
			return "icon-[solar--document-text-linear]";
		case "spreadsheet":
			return "icon-[solar--chart-2-linear]";
		case "presentation":
		case "image":
			return "icon-[solar--gallery-linear]";
		case "text":
			return "icon-[solar--file-linear]";
		default:
			return "icon-[solar--file-linear]";
	}
}
