import type { IWorkbookData } from "@univerjs/core";
import type { ParsedChart } from "./chart-types";

/**
 * 预览器与 Univer 之间交换的工作簿快照。
 *
 * 用 Univer 的 `IWorkbookData` 而不是自建结构：写回、撤销、选区上下文都以它为准，
 * 自建一层再转换只会多一处必须同步的事实源。
 */
export type WorkbookSnapshot = Partial<IWorkbookData>;

/**
 * 当前版本无法完整往返的 Excel 特性。检出任意一项就禁止覆盖原文件，
 * 只保留「另存为副本」，避免整本重写时静默丢内容。
 */
export type UnsupportedFeature =
	| "macros"
	| "externalLinks"
	| "charts"
	| "images"
	| "comments"
	| "pivotTables"
	| "tables"
	| "conditionalFormatting"
	| "dataValidation"
	| "definedNames"
	| "printSettings"
	| "richText"
	| "hyperlinks"
	| "stylesDropped";

export interface WorkbookModel {
	readonly snapshot: WorkbookSnapshot;
	/** 读取到的文件格式。首版只有 xlsx（含 xlsm 的只读展示）能写回。 */
	readonly format: "xlsx" | "legacy";
	readonly features: readonly UnsupportedFeature[];
	/** 文件大小（字节），用于保存前的阈值提示。 */
	readonly size: number;
	/** 从 OOXML 解析出的图表，由 SVG 浮层渲染；保存走保真补丁链路。 */
	readonly charts: readonly ParsedChart[];
	/** 打开时的原始字节，保真保存的基底；legacy 文件为 undefined。 */
	readonly originalBytes?: Uint8Array;
}

/** 单元格输入上限与 Excel 保持一致，避免导出时被 Excel 截断。 */
export const MAX_CELL_TEXT_LENGTH = 32_767;

/** 与桌面端 office-edit 服务一致的单文件上限。 */
export const MAX_WORKBOOK_BYTES = 32 * 1024 * 1024;

export function isWorkbookWritable(model: WorkbookModel): boolean {
	return model.format === "xlsx" && !model.features.includes("macros") && !model.features.includes("stylesDropped");
}