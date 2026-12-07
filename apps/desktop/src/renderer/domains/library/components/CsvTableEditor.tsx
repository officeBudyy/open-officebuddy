import { Button } from "@shared/components/ui/button";
import { Input } from "@shared/components/ui/input";
import type { LibraryCsvDto } from "@/shared/library-ipc.js";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

interface Props {
	path: string;
}

/** 普通表格形态的 CSV 编辑器：新增 / 编辑 / 删除行，保存走原子写入与备份。 */
export function CsvTableEditor({ path }: Props): JSX.Element {
	const { t } = useTranslation("common");
	const [doc, setDoc] = useState<LibraryCsvDto | null>(null);
	const [draft, setDraft] = useState<string[][]>([]);
	const [dirty, setDirty] = useState(false);
	const [stale, setStale] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		let alive = true;
		setError("");
		setStale(false);
		window.astravia.library
			.readCsv(path)
			.then((next) => {
				if (!alive) return;
				setDoc(next);
				setDraft(next.rows.map((row) => [...row]));
				setDirty(false);
			})
			.catch((reason: unknown) => {
				if (alive) setError(reason instanceof Error ? reason.message : String(reason));
			});
		return () => {
			alive = false;
		};
	}, [path]);

	useEffect(() => {
		return window.astravia.library.onCsvChanged(({ path: changed }) => {
			if (changed === path) setStale(true);
		});
	}, [path]);

	const updateCell = (rowIndex: number, column: number, value: string): void => {
		setDraft((previous) =>
			previous.map((row, index) => (index === rowIndex ? row.map((cell, i) => (i === column ? value : cell)) : row)),
		);
		setDirty(true);
	};

	const save = async (): Promise<void> => {
		if (!doc) return;
		try {
			const next = await window.astravia.library.writeCsv(path, draft);
			setDoc(next);
			setDraft(next.rows.map((row) => [...row]));
			setDirty(false);
			setStale(false);
			setError("");
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		}
	};

	if (!doc) {
		return <div className="p-4 text-sm text-muted-foreground">{error || t("library.loading")}</div>;
	}

	return (
		<div className="flex h-full min-h-0 flex-col gap-2 p-3">
			<div className="flex items-center gap-2">
				<Button
					size="sm"
					onClick={() => void save()}
					disabled={!dirty}
				>
					{t("library.save")}
				</Button>
				<Button
					size="sm"
					variant="outline"
					onClick={() => {
						setDraft(doc.rows.map((row) => [...row]));
						setDirty(false);
					}}
					disabled={!dirty}
				>
					{t("library.reset")}
				</Button>
				<Button
					size="sm"
					variant="outline"
					onClick={() => {
						setDraft((previous) => [...previous, doc.headers.map(() => "")]);
						setDirty(true);
					}}
				>
					{t("library.addRow")}
				</Button>
				<span className="text-xs text-muted-foreground">
					{dirty ? t("library.unsaved") : `${draft.length} ${t("library.rows")}`}
				</span>
			</div>
			{stale ? (
				<div className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
					{t("library.dataUpdated")}
					<Button
						size="sm"
						variant="ghost"
						onClick={() => {
							setStale(false);
							window.astravia.library
								.readCsv(path)
								.then((next) => {
									setDoc(next);
									setDraft(next.rows.map((row) => [...row]));
									setDirty(false);
								})
								.catch((reason: unknown) =>
									setError(reason instanceof Error ? reason.message : String(reason)),
								);
						}}
					>
						{t("library.reload")}
					</Button>
				</div>
			) : null}
			{error ? <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div> : null}
			<div className="min-h-0 flex-1 overflow-auto rounded-md border">
				<table className="w-full border-collapse text-sm">
					<thead className="sticky top-0 bg-muted/80">
						<tr>
							<th className="w-12 border-b px-2 py-1 text-left text-xs">#</th>
							{doc.headers.map((header, index) => (
								<th key={`${header}-${index}`} className="border-b px-2 py-1 text-left text-xs font-semibold">
									{header}
								</th>
							))}
							<th className="w-16 border-b px-2 py-1" />
						</tr>
					</thead>
					<tbody>
						{draft.map((row, rowIndex) => (
							<tr key={rowIndex} className="odd:bg-background even:bg-muted/30">
								<td className="px-2 py-1 text-xs text-muted-foreground">{rowIndex + 1}</td>
								{doc.headers.map((_header, column) => (
									<td key={column} className="p-0">
										<Input
											className="h-8 rounded-none border-0 bg-transparent px-2 text-sm focus-visible:ring-1"
											value={row[column] ?? ""}
											onChange={(event) => updateCell(rowIndex, column, event.target.value)}
										/>
									</td>
								))}
								<td className="px-1 text-right">
									<Button
										size="icon-xs"
										variant="ghost"
										title={t("library.deleteRow")}
										onClick={() => {
											setDraft((previous) => previous.filter((_, index) => index !== rowIndex));
											setDirty(true);
										}}
									>
										<span className="icon-[solar--trash-bin-trash-linear]" />
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}
