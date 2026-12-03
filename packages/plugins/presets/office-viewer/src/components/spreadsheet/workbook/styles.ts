import { BorderStyleTypes, type IBorderStyleData, type IStyleData } from "@univerjs/core";
import type { Nullable } from "@univerjs/core";
import type { BorderStyle, Fill, Font, Style } from "exceljs";

/**
 * ExcelJS 样式 ↔ Univer IStyleData 的双向映射。
 *
 * 颜色统一走 ARGB（8 位）到 Univer `#RRGGBB` 的归一：Excel 常见 `00FFFFFF`
 * 前缀的 alpha 在 Excel 里不参与合成，这里一律丢弃 alpha 通道。
 */

export const BORDER_STYLE_TO_UNIVER: Record<BorderStyle, BorderStyleTypes> = {
	thin: 1, // BorderStyleTypes.THIN
	hair: 2, // HAIR
	dotted: 3, // DOTTED
	dashed: 4, // DASHED
	dashDot: 5, // DASH_DOT
	dashDotDot: 6, // DASH_DOT_DOT
	double: 7, // DOUBLE
	medium: 8, // MEDIUM
	mediumDashed: 9, // MEDIUM_DASHED
	mediumDashDot: 10, // MEDIUM_DASH_DOT
	mediumDashDotDot: 11, // MEDIUM_DASH_DOT_DOT
	slantDashDot: 12, // SLANT_DASH_DOT
	thick: 13, // THICK
} as const;

const UNIVER_BORDER_TO_EXCEL = new Map<BorderStyleTypes, BorderStyle>(
	Object.entries(BORDER_STYLE_TO_UNIVER).map(([excel, univer]) => [univer, excel as BorderStyle]),
);

/** Excel 的 fillPattern 里只有 solid 会渲染成背景色，pattern 类型映射到 Univer 后只能保留主色。 */
function fillToUniver(fill: Fill | undefined): IStyleData["bg"] {
	if (!fill || fill.type !== "pattern" || fill.pattern !== "solid") return undefined;
	return { rgb: argbToHex(fill.fgColor?.argb) };
}

function fontToUniver(font: Partial<Font> | undefined): Pick<IStyleData, "ff" | "fs" | "bl" | "it" | "ul" | "st" | "cl"> {
	if (!font) return {};
	const ul = font.underline ? { s: 1 } : undefined;
	const st = font.strike ? { s: 1 } : undefined;
	return {
		ff: font.name,
		fs: font.size,
		bl: font.bold ? 1 : undefined,
		it: font.italic ? 1 : undefined,
		ul,
		st,
		cl: font.color?.argb ? { rgb: argbToHex(font.color.argb) } : undefined,
	};
}

const HORIZONTAL: Record<string, number> = {
	left: 1, // HorizontalAlign.LEFT
	center: 2, // CENTER
	right: 3, // RIGHT
	justify: 4, // JUSTIFIED
	centerContinuous: 5, // BOTH（近似）
	distributed: 6, // DISTRIBUTED
};

const VERTICAL: Record<string, number> = {
	top: 1, // VerticalAlign.TOP
	middle: 2, // MIDDLE
	bottom: 3, // BOTTOM
	distributed: 2,
	justify: 1,
};

function bordersToUniver(border: Partial<Style["border"]> | undefined): IStyleData["bd"] {
	if (!border) return undefined;
	const toBorder = (side: { style?: BorderStyle; color?: { argb?: string } } | undefined): IBorderStyleData | undefined => {
		if (!side?.style) return undefined;
		const univerStyle = BORDER_STYLE_TO_UNIVER[side.style];
		if (univerStyle === undefined) return undefined;
		return { s: univerStyle, cl: { rgb: side.color?.argb ? argbToHex(side.color.argb) : undefined } };
	};
	const bd: IStyleData["bd"] = {};
	const top = toBorder(border.top);
	const right = toBorder(border.right);
	const bottom = toBorder(border.bottom);
	const left = toBorder(border.left);
	if (top) bd.t = top;
	if (right) bd.r = right;
	if (bottom) bd.b = bottom;
	if (left) bd.l = left;
	return Object.keys(bd).length > 0 ? bd : undefined;
}

export function excelStyleToUniver(style: Partial<Style> | undefined, numFmt: string | undefined): Partial<IStyleData> {
	if (!style && !numFmt) return {};
	const result: Partial<IStyleData> = {};
	if (style) {
		Object.assign(result, fontToUniver(style.font));
		const bg = fillToUniver(style.fill);
		if (bg) result.bg = bg;
		const bd = bordersToUniver(style.border);
		if (bd) result.bd = bd;
		const alignment = style.alignment;
		if (alignment) {
			const ht = HORIZONTAL[alignment.horizontal ?? ""];
			if (ht !== undefined) result.ht = ht;
			const vt = VERTICAL[alignment.vertical ?? ""];
			if (vt !== undefined) result.vt = vt;
			// WrapStrategy.WRAP = 2；ExcelJS 的 shrinkToFit 在 Univer 没有对应项，忽略。
			if (alignment.wrapText) result.tb = 2;
			if (typeof alignment.textRotation === "number" && alignment.textRotation !== 0) {
				result.tr = { a: alignment.textRotation };
			}
		}
	}
	if (numFmt && numFmt !== "General") result.n = { pattern: numFmt };
	return Object.keys(result).length > 0 ? result : {};
}

/** ARGB / RRGGBB → `#RRGGBB`。Excel 写出的 `00` alpha 不参与合成，直接丢弃。 */
export function argbToHex(argb: string | undefined): string | undefined {
	if (!argb) return undefined;
	const value = argb.replace("#", "").toUpperCase();
	if (value.length === 6) return `#${value}`;
	if (value.length === 8) return `#${value.slice(2)}`;
	return undefined;
}

/** `#RRGGBB` → `FFRRGGBB`，ExcelJS 需要 8 位 ARGB。 */
export function hexToArgb(hex: string | undefined): string | undefined {
	if (!hex) return undefined;
	const value = hex.replace("#", "").toUpperCase();
	if (value.length === 6) return `FF${value}`;
	if (value.length === 8) return value;
	return undefined;
}

function univerBorderToExcel(side: Nullable<IBorderStyleData> | undefined): { style: BorderStyle; color?: { argb: string } } | undefined {
	if (!side?.s) return undefined;
	const style = UNIVER_BORDER_TO_EXCEL.get(side.s) ?? "thin";
	const argb = hexToArgb(side.cl?.rgb ?? undefined);
	return { style, ...(argb ? { color: { argb } } : {}) };
}

export function univerStyleToExcel(styleId: string | undefined, styles: Record<string, Partial<IStyleData>>): Partial<Style> & { numFmt?: string } {
	const style = styleId ? styles[styleId] : undefined;
	if (!style) return {};
	const result: Partial<Style> & { numFmt?: string } = {};
	if (style.ff || style.fs || style.bl || style.it || style.ul || style.st || style.cl) {
		result.font = {
			name: style.ff ?? undefined,
			size: style.fs ?? undefined,
			bold: style.bl === 1 ? true : undefined,
			italic: style.it === 1 ? true : undefined,
			underline: style.ul?.s ? true : undefined,
			strike: style.st?.s ? true : undefined,
			color: style.cl?.rgb ? { argb: hexToArgb(style.cl.rgb) } : undefined,
		};
	}
	if (style.bg?.rgb) {
		result.fill = { type: "pattern", pattern: "solid", fgColor: { argb: hexToArgb(style.bg.rgb) } };
	}
	const border: Partial<Style["border"]> = {};
	const top = univerBorderToExcel(style.bd?.t);
	const right = univerBorderToExcel(style.bd?.r);
	const bottom = univerBorderToExcel(style.bd?.b);
	const left = univerBorderToExcel(style.bd?.l);
	if (top) border.top = top;
	if (right) border.right = right;
	if (bottom) border.bottom = bottom;
	if (left) border.left = left;
	if (Object.keys(border).length > 0) result.border = border as Style["border"];
	if (style.ht !== undefined || style.vt !== undefined || style.tb !== undefined || style.tr !== undefined) {
		result.alignment = {
			horizontal: typeof style.ht === "number" ? EXCEL_HORIZONTAL[style.ht] : undefined,
			vertical: typeof style.vt === "number" ? EXCEL_VERTICAL[style.vt] : undefined,
			wrapText: style.tb === 2 ? true : undefined,
			textRotation: typeof style.tr === "object" && style.tr !== null ? style.tr.a : undefined,
		};
	}
	if (style.n?.pattern) result.numFmt = style.n.pattern;
	return result;
}

const EXCEL_HORIZONTAL: Record<number, "left" | "center" | "right" | "justify" | "distributed"> = {
	1: "left",
	2: "center",
	3: "right",
	4: "justify",
	6: "distributed",
};

const EXCEL_VERTICAL: Record<number, "top" | "middle" | "bottom"> = {
	1: "top",
	2: "middle",
	3: "bottom",
};

