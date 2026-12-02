import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { OVERSCAN } from "./constants";
import { SheetHeaders } from "./SheetHeaders";
import { getSheetHeight, getSheetWidth, getVisibleRange } from "./sheetGeometry";
import type { SheetCell, SheetModel, SheetViewport } from "./types";
import { VisibleCells } from "./VisibleCells";

const INITIAL_VIEWPORT: SheetViewport = { width: 0, height: 0, top: 0, left: 0 };

export interface SheetCellEditCommit {
	sheet: string;
	row: number;
	column: number;
	inputValue: string;
	originalEditValue: string;
	originalValue: string;
}

interface VirtualSheetProps {
	sheet: SheetModel;
	editedValues?: ReadonlyMap<string, string>;
	editingDisabled?: boolean;
	onCellEditCommit?: (edit: SheetCellEditCommit) => void;
}

export function VirtualSheet({
	sheet,
	editedValues,
	editingDisabled = false,
	onCellEditCommit,
}: VirtualSheetProps): JSX.Element {
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const [viewport, setViewport] = useState<SheetViewport>(INITIAL_VIEWPORT);
	const [editing, setEditing] = useState<{
		key: string;
		row: number;
		column: number;
		value: string;
		originalEditValue: string;
		originalValue: string;
	} | null>(null);

	useEffect(() => {
		const element = scrollerRef.current;
		if (!element) return;
		const updateSize = () =>
			setViewport((current) => ({
				...current,
				width: element.clientWidth,
				height: element.clientHeight,
			}));
		updateSize();
		const observer = new ResizeObserver(updateSize);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const visible = useMemo(
		() => getVisibleRange(sheet, viewport.top, viewport.left, viewport.height, viewport.width, OVERSCAN),
		[sheet, viewport],
	);

	const beginEdit = (row: number, column: number) => {
		if (editingDisabled || !onCellEditCommit) return;
		const key = `${row}:${column}`;
		const cell = sheet.cells.get(key);
		const originalValue = cell?.value ?? "";
		const originalEditValue = editedValues?.get(key) ?? getCellEditText(cell, originalValue);
		setEditing({ key, row, column, value: originalEditValue, originalEditValue, originalValue });
	};

	const finishEdit = () => {
		if (!editing || !onCellEditCommit) return;
		onCellEditCommit({
			sheet: sheet.name,
			row: editing.row,
			column: editing.column,
			inputValue: editing.value,
			originalEditValue: editing.originalEditValue,
			originalValue: editing.originalValue,
		});
		setEditing(null);
	};

	return (
		<div
			ref={scrollerRef}
			className="relative min-h-0 flex-1 overflow-auto bg-[var(--background)]"
			onScroll={(event) => {
				const element = event.currentTarget;
				setViewport((current) => ({ ...current, top: element.scrollTop, left: element.scrollLeft }));
			}}
		>
			<div
				className="relative"
				style={{
					width: getSheetWidth(sheet),
					height: getSheetHeight(sheet),
				}}
			>
				<VisibleCells
					sheet={sheet}
					visible={visible}
					editedValues={editedValues}
					editing={editing}
					editingDisabled={editingDisabled}
					onCellDoubleClick={beginEdit}
					onEditValueChange={(value) => setEditing((current) => (current ? { ...current, value } : current))}
					onEditComplete={finishEdit}
					onEditCancel={() => setEditing(null)}
				/>
				<SheetHeaders sheet={sheet} viewport={viewport} visible={visible} />
			</div>
		</div>
	);
}

function getCellEditText(cell: SheetCell | undefined, value: string): string {
	if (!cell) return value;
	if (cell.title.startsWith("=")) return cell.title;
	const formulaStart = cell.title.lastIndexOf("\n=");
	return formulaStart >= 0 ? cell.title.slice(formulaStart + 1) : value;
}
