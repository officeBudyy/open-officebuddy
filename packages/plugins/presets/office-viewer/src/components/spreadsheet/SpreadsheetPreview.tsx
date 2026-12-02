import { type PluginFilePreviewProps, useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import { useEffect, useMemo, useState, type JSX } from "react";
import { fetchFileBytes } from "../../utils/file";
import { ErrorState, LoadingState, type LoadState } from "../PreviewState";
import { createCellKey } from "./cellKeys";
import { parseWorkbook } from "./parseWorkbook";
import { SheetTabs } from "./SheetTabs";
import { VirtualSheet, type SheetCellEditCommit } from "./VirtualSheet";

export function SpreadsheetPreview({ file }: PluginFilePreviewProps): JSX.Element {
	const { t } = useTranslation();
	const [status, setStatus] = useState<LoadState>("loading");
	const [sheets, setSheets] = useState<ReturnType<typeof parseWorkbook>>([]);
	const [activeSheet, setActiveSheet] = useState(0);
	const [editInfo, setEditInfo] = useState<OfficeXlsxEditInfo | null>(null);
	const [editUnavailable, setEditUnavailable] = useState<string | null>(null);
	const [pendingEdits, setPendingEdits] = useState<Map<string, PendingCellEdit>>(() => new Map());
	const [saving, setSaving] = useState(false);
	const [saveMessage, setSaveMessage] = useState<string | null>(null);
	const [needsReload, setNeedsReload] = useState(false);
	const [reloadToken, setReloadToken] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setStatus("loading");
		setActiveSheet(0);
		setPendingEdits(new Map());
		setSaveMessage(null);
		setNeedsReload(false);
		setEditInfo(null);
		setEditUnavailable(null);
		const host = getOfficeXlsxHost();
		const infoPromise = file.path && host
			? host.readXlsxEditInfo(file.path)
			: Promise.reject(new Error(t("spreadsheet.localFileOnly")));
		void Promise.allSettled([fetchFileBytes(file), infoPromise]).then(async ([bytesResult, infoResult]) => {
			if (cancelled) return;
			if (bytesResult.status === "fulfilled") {
				try {
					setSheets(parseWorkbook(bytesResult.value));
					setStatus("ready");
				} catch {
					setStatus("error");
				}
			} else {
				setStatus("error");
			}
			if (infoResult.status === "fulfilled") {
				if (bytesResult.status === "fulfilled") {
					try {
						const digest = await crypto.subtle.digest("SHA-256", bytesResult.value);
						if (cancelled) return;
						const revision = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
						if (revision === infoResult.value.revision) setEditInfo(infoResult.value);
						else setEditUnavailable(t("spreadsheet.fileChangedDuringLoad"));
					} catch {
						if (!cancelled) setEditUnavailable(t("spreadsheet.editUnavailable"));
					}
				} else {
					setEditUnavailable(t("spreadsheet.editUnavailable"));
				}
			} else {
				setEditUnavailable(t("spreadsheet.editUnavailable"));
			}
		});
		return () => {
			cancelled = true;
		};
	}, [file, reloadToken, t]);

	const sheet = sheets[activeSheet];
	const editedValues = useMemo(() => {
		if (!sheet) return new Map<string, string>();
		return new Map(
			[...pendingEdits.values()]
				.filter((edit) => edit.sheet === sheet.name)
				.map((edit) => [edit.cellKey, edit.display]),
		);
	}, [pendingEdits, sheet]);
	const canEdit = Boolean(file.path && editInfo && !editInfo.blockedReason && !editUnavailable && !needsReload);

	const handleCellEdit = (edit: SheetCellEditCommit) => {
		const address = toCellAddress(edit.row, edit.column);
		const cellKey = createCellKey(edit.row, edit.column);
		const key = `${edit.sheet}\u0000${cellKey}`;
		setSaveMessage(null);
		if (edit.inputValue === edit.originalEditValue) {
			setPendingEdits((current) => {
				const next = new Map(current);
				next.delete(key);
				return next;
			});
			return;
		}
		const parsed = parseCellInput(edit.inputValue);
		if (!parsed.ok) {
			setSaveMessage(parsed.message);
			return;
		}
		setPendingEdits((current) => {
			const next = new Map(current);
			const old = current.get(key);
			next.set(key, {
				sheet: edit.sheet,
				cellKey,
				address,
				patch: {
					address,
					...parsed.patch,
					oldValue: null,
				},
				display: parsed.display,
			});
			return next;
		});
	};

	const saveEdits = async () => {
		const host = getOfficeXlsxHost();
		if (!host || !file.path || !editInfo || pendingEdits.size === 0) return;
		setSaving(true);
		setSaveMessage(null);
		try {
			const groups = new Map<string, OfficeXlsxSheetEdits>();
			for (const edit of pendingEdits.values()) {
				const group = groups.get(edit.sheet) ?? { sheet: edit.sheet, patch: [] };
				groups.set(edit.sheet, { ...group, patch: [...group.patch, edit.patch] });
			}
			const result = await host.saveXlsxCellEdits({
				path: file.path,
				expectedRevision: editInfo.revision,
				sheets: [...groups.values()],
			});
			if (result.status === "saved") {
				setEditInfo((current) => current ? { ...current, revision: result.revision } : current);
				setPendingEdits(new Map());
				setSaveMessage(t("spreadsheet.saveSuccess", { count: result.applied.length }));
				try {
					setSheets(parseWorkbook(await fetchFileBytes(file)));
				} catch {
					setSaveMessage(t("spreadsheet.savedRefreshFailed"));
				}
			} else if (result.status === "conflict") {
				setNeedsReload(true);
				setSaveMessage(result.message);
			} else {
				setSaveMessage(result.message);
			}
		} catch (error) {
			setSaveMessage(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--background)]">
			{status === "ready" && sheets.length > 0 && (
				<div className="flex min-h-10 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-1.5 text-[12px]">
					<span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">
						{editInfo?.blockedReason ?? editUnavailable ?? t("spreadsheet.editHint")}
					</span>
					{saveMessage && <span className="max-w-[40%] truncate text-[var(--muted-foreground)]" role="status">{saveMessage}</span>}
					{needsReload && (
						<Button type="button" variant="outline" size="xs" onClick={() => setReloadToken((value) => value + 1)}>
							{t("spreadsheet.reload")}
						</Button>
					)}
					{pendingEdits.size > 0 && !needsReload && (
						<Button type="button" variant="ghost" size="xs" disabled={saving} onClick={() => setPendingEdits(new Map())}>
							{t("spreadsheet.discard")}
						</Button>
					)}
					<Button
						type="button"
						variant="primary"
						size="xs"
						disabled={!canEdit || saving || pendingEdits.size === 0}
						onClick={() => void saveEdits()}
					>
						{saving ? t("spreadsheet.saving") : t("spreadsheet.save", { count: pendingEdits.size })}
					</Button>
				</div>
			)}
			{status === "ready" && sheet && (
				<VirtualSheet
					sheet={sheet}
					editedValues={editedValues}
					editingDisabled={!canEdit || saving}
					onCellEditCommit={handleCellEdit}
				/>
			)}
			{status === "ready" && sheets.length > 0 && (
				<SheetTabs sheets={sheets} activeSheet={activeSheet} onSelect={setActiveSheet} />
			)}
			{status === "loading" && (
				<div className="absolute inset-0 bg-[var(--background)]">
					<LoadingState />
				</div>
			)}
			{status === "error" && (
				<div className="absolute inset-0 bg-[var(--background)]">
					<ErrorState message={t("spreadsheet.error")} />
				</div>
			)}
		</div>
	);
}

interface OfficeXlsxEditInfo {
	revision: string;
	sheetNames?: readonly string[];
	blockedReason?: string;
}

interface CellPatch {
	address: string;
	value?: string | number | boolean | null;
	formula?: string;
	oldValue?: string | null;
}

interface OfficeXlsxSheetEdits {
	sheet: string;
	patch: CellPatch[];
}

interface OfficeXlsxEditHost {
	readXlsxEditInfo(filePath: string): Promise<OfficeXlsxEditInfo>;
	saveXlsxCellEdits(request: {
		path: string;
		expectedRevision: string;
		sheets: readonly OfficeXlsxSheetEdits[];
	}): Promise<
		| { status: "saved"; revision: string; applied: readonly string[] }
		| { status: "conflict" | "rejected"; revision?: string; message: string }
	>;
}

interface PendingCellEdit {
	sheet: string;
	cellKey: string;
	address: string;
	patch: CellPatch;
	display: string;
}

function getOfficeXlsxHost(): OfficeXlsxEditHost | undefined {
	return (window as Window & { astravia?: { officeEdit?: OfficeXlsxEditHost } }).astravia?.officeEdit;
}

function toCellAddress(row: number, column: number): string {
	let number = column + 1;
	let letters = "";
	while (number > 0) {
		const remainder = (number - 1) % 26;
		letters = String.fromCharCode(65 + remainder) + letters;
		number = Math.floor((number - 1) / 26);
	}
	return `${letters}${row + 1}`;
}

function parseCellInput(input: string):
	| { ok: true; patch: Pick<CellPatch, "value" | "formula">; display: string }
	| { ok: false; message: string } {
	if (input.length > 32767) return { ok: false, message: "单元格内容不能超过 32767 个字符。" };
	if (input.startsWith("=")) {
		if (input.slice(1).trim().length === 0) return { ok: false, message: "公式不能为空。" };
		return { ok: true, patch: { formula: input.slice(1) }, display: input };
	}
	if (input === "") return { ok: true, patch: { value: null }, display: "" };
	if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input)) {
		const number = Number(input);
		if (!Number.isFinite(number)) return { ok: false, message: "数字超出可保存范围。" };
		return { ok: true, patch: { value: number }, display: input };
	}
	return { ok: true, patch: { value: input }, display: input };
}
