import type { JSX } from "react";
import { createCellKey } from "./cellKeys";
import { getColumnWidth, getRowHeight } from "./parseWorkbook";
import { getColumnLeft, getRowTop } from "./sheetGeometry";
import type { SheetModel, VisibleRange } from "./types";

interface VisibleCellsProps {
	sheet: SheetModel;
	visible: VisibleRange;
	editedValues?: ReadonlyMap<string, string>;
	editing?: { key: string; value: string } | null;
	editingDisabled?: boolean;
	onCellDoubleClick?: (row: number, column: number) => void;
	onEditValueChange?: (value: string) => void;
	onEditComplete?: () => void;
	onEditCancel?: () => void;
}

export function VisibleCells({
	sheet,
	visible,
	editedValues,
	editing,
	editingDisabled = false,
	onCellDoubleClick,
	onEditValueChange,
	onEditComplete,
	onEditCancel,
}: VisibleCellsProps): JSX.Element {
	const cells: JSX.Element[] = [];
	for (let row = visible.startRow; row < visible.endRow; row++) {
		for (let column = visible.startColumn; column < visible.endColumn; column++) {
			const key = createCellKey(row, column);
			if (sheet.coveredCells.has(key)) continue;
			const cell = sheet.cells.get(key);
			cells.push(
				<div
					key={key}
					title={cell?.title ?? ""}
					className="absolute overflow-hidden whitespace-nowrap border-b border-r border-[var(--border)] bg-[var(--background)] px-2 text-[12px] leading-7 text-[var(--foreground)]"
					style={{
						left: getColumnLeft(sheet, column),
						top: getRowTop(sheet, row),
						width: getSpannedWidth(sheet, column, cell?.colSpan ?? 1),
						height: getSpannedHeight(sheet, row, cell?.rowSpan ?? 1),
					}}
					onDoubleClick={() => onCellDoubleClick?.(row, column)}
				>
						{editing?.key === key ? (
							<input
								autoFocus
								aria-label={`编辑 ${cell?.title || key}`}
								className="absolute inset-0 z-20 h-full w-full border border-[var(--primary)] bg-[var(--background)] px-2 text-[12px] leading-7 text-[var(--foreground)] outline-none focus:ring-1 focus:ring-[var(--primary)]"
								disabled={editingDisabled}
								value={editing.value}
								onChange={(event) => onEditValueChange?.(event.currentTarget.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										event.currentTarget.dataset.committed = "true";
										onEditComplete?.();
									} else if (event.key === "Escape") {
										event.preventDefault();
										event.currentTarget.dataset.cancelled = "true";
										onEditCancel?.();
									}
								}}
								onBlur={(event) => {
									if (!event.currentTarget.dataset.committed && !event.currentTarget.dataset.cancelled) onEditComplete?.();
								}}
							/>
						) : (
							editedValues?.get(key) ?? cell?.value ?? ""
						)}
					</div>,
			);
		}
	}
	return <>{cells}</>;
}

function getSpannedWidth(sheet: SheetModel, column: number, colSpan: number): number {
	let width = 0;
	for (let offset = 0; offset < colSpan; offset++) width += getColumnWidth(sheet, column + offset);
	return width;
}

function getSpannedHeight(sheet: SheetModel, row: number, rowSpan: number): number {
	let height = 0;
	for (let offset = 0; offset < rowSpan; offset++) height += getRowHeight(sheet, row + offset);
	return height;
}
