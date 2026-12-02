import type { ResultFile, ResultFileChange, ResultFileKind, ResultFileStatus, ResultWorkspaceFile } from "../types";
import { kindIconClass } from "./kind-icons";

export interface ResultFileRowLabels {
	readonly running: string;
	readonly done: string;
	readonly failed: string;
	readonly added: string;
	readonly modified: string;
}

export interface ResultFileRowProps {
	readonly primary: string;
	readonly secondary?: string;
	readonly kind?: ResultFileKind;
	readonly status?: ResultFileStatus;
	readonly change?: ResultFileChange;
	readonly gitStatus?: string;
	readonly selected: boolean;
	readonly onClick: () => void;
	readonly labels: ResultFileRowLabels;
}

const STATUS_DOT: Record<ResultFileStatus, string> = {
	running: "bg-amber-500",
	done: "bg-emerald-500",
	failed: "bg-destructive",
};

export function ResultFileRow({
	primary,
	secondary,
	kind,
	status,
	change,
	gitStatus,
	selected,
	onClick,
	labels,
}: ResultFileRowProps): JSX.Element {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-current={selected ? "true" : undefined}
			className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
				selected ? "bg-accent text-foreground" : "hover:bg-accent/60"
			}`}
		>
			{kind !== undefined ? (
				<span aria-hidden className={`${kindIconClass(kind)} h-4 w-4 shrink-0 text-muted-foreground`} />
			) : null}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-medium">{primary}</span>
				{secondary !== undefined && secondary !== "" ? (
					<span className="truncate text-[11px] text-muted-foreground">{secondary}</span>
				) : null}
			</span>
			{gitStatus !== undefined && gitStatus !== "" ? (
				<span className="shrink-0 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">
					{gitStatus}
				</span>
			) : null}
			{change !== undefined ? (
				<span
					className={`shrink-0 rounded px-1 text-[10px] ${
						change === "added" ? "bg-emerald-500/10 text-emerald-600" : "bg-sky-500/10 text-sky-600"
					}`}
				>
					{change === "added" ? labels.added : labels.modified}
				</span>
			) : null}
			{status !== undefined ? (
				<span className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
					<span aria-hidden className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status]}`} />
					{labels[status]}
				</span>
			) : null}
		</button>
	);
}

export function toArtifactRowProps(file: ResultFile): Pick<ResultFileRowProps, "primary" | "secondary" | "kind" | "status" | "change"> {
	return {
		primary: file.name,
		secondary: file.path,
		kind: file.kind,
		status: file.status,
		change: file.change,
	};
}

export function toWorkspaceRowProps(
	file: ResultWorkspaceFile,
): Pick<ResultFileRowProps, "primary" | "secondary" | "kind" | "gitStatus"> {
	return {
		primary: file.name,
		secondary: file.relPath,
		kind: file.kind,
		gitStatus: file.gitStatus,
	};
}
