import { Button } from "@shared/components/ui/button";
import { Input } from "@shared/components/ui/input";
import type { LibraryNodeDto, LibraryRootDto } from "@/shared/library-ipc.js";
import { openSessionFnRef } from "@shared/store/chat-atoms";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

interface Props {
	roots: LibraryRootDto[];
	selected: LibraryNodeDto[];
	defaultOpen: boolean;
	onClose: () => void;
}

const DEFAULT_REQUIREMENT =
	"页面展示今日任务、近期截止事项、完成率和工作日志，支持新增任务、标记完成、按日期筛选；所有统计数据从 CSV 动态读取。";

/** 选择本地资料后，用一条提示词请 Agent 生成 HTML + CSV 工作台。 */
export function GenerateWorkbenchDialog({ roots, selected, defaultOpen, onClose }: Props): JSX.Element | null {
	const { t } = useTranslation("common");
	const navigate = useNavigate();
	const [name, setName] = useState("打工人工作台");
	const [projectName, setProjectName] = useState("未分组");
	const [saveMode, setSaveMode] = useState<"product" | "materials">("materials");
	const [requirement, setRequirement] = useState(DEFAULT_REQUIREMENT);
	const [rootId, setRootId] = useState(roots[0]?.id ?? "");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	if (!defaultOpen) return null;

	const generate = async (): Promise<void> => {
		const root = roots.find((entry) => entry.id === rootId) ?? roots[0];
		if (!root) {
			setError(t("library.noRoot"));
			return;
		}
		setBusy(true);
		setError("");
		try {
			const files = selected.map((node) => node.path);
			const safeProjectName = projectName.trim().replace(/[\\/:*?"<>|]/g, "-") || "未分组";
			const productDir = `${root.path.replace(/[\\/]+$/, "")}/${safeProjectName}`;
			const targetDir = saveMode === "product" ? productDir : root.path;
			if (saveMode === "product") await window.astravia.fs.createDirectory(targetDir);
			const prompt = [
				`请在目录 ${targetDir} 下生成一个名为「${name}」的可运行本地工作台。`,
				"参考资料（只读，不要修改）：",
				...(files.length > 0 ? files.map((file) => `- ${file}`) : ["- （未选择资料，按通用打工人工作台生成）"]),
				"需求：",
				requirement,
				"硬性约束：",
				`1. 输出 ${name}.html 以及一到多张 ${name}-<数据表名>.csv，全部放在上述目录。`,
				"2. HTML 只能通过 window.officeBuddy.workbench.readData('<csv 文件名>') 读取表格，返回 { headers, rows }；写回用 writeData('<csv 文件名>', rows)。",
				"3. 不要直接读取本地路径、不要发网络请求、不要让用户配置 JSON。",
				"3a. 页面在 officeBuddy 资料库内运行；浏览器直接打开时只提示用户返回资料库，不要把浏览器预览当作可写工作台。",
				"4. CSV 第一行为字段名，日期 YYYY-MM-DD，时间 HH:mm，状态使用固定值。",
				"5. 生成后在回复里列出所有产出文件的绝对路径。",
			].join("\n");
			const created = await window.astravia.session.create({ cwd: targetDir, scenario: "project" }, "other");
			await window.astravia.session.prompt(created.sessionId, {
				text: prompt,
				attachments: files.map((path) => ({ kind: "file" as const, path })),
			});
			const opener = openSessionFnRef.current;
			if (opener) await opener(created.cwd ?? targetDir, created.sessionPath);
			onClose();
			navigate({ to: "/" });
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
			<div className="w-full max-w-xl space-y-3 rounded-lg border bg-background p-5 shadow-xl">
				<h2 className="text-lg font-semibold">{t("library.generateTitle")}</h2>
				<label className="block text-xs text-muted-foreground">{t("library.workbenchName")}</label>
				<Input value={name} onChange={(event) => setName(event.target.value)} />
			<label className="block text-xs text-muted-foreground">{t("library.saveLocation")}</label>
			<select className="w-full rounded-md border bg-background px-2 py-2 text-sm" value={saveMode} onChange={(event) => setSaveMode(event.target.value as "product" | "materials")}>
				<option value="product">{t("library.saveToProducts")}</option>
				<option value="materials">{t("library.saveToMaterials")}</option>
			</select>
			{saveMode === "product" ? (
				<>
					<label className="block text-xs text-muted-foreground">{t("library.productProject")}</label>
					<Input value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder={t("library.ungrouped")} />
				</>
			) : null}
				<label className="block text-xs text-muted-foreground">{t("library.targetFolder")}</label>
				<select
					className="w-full rounded-md border bg-background px-2 py-2 text-sm"
					value={rootId}
					onChange={(event) => setRootId(event.target.value)}
				>
					{roots.map((root) => (
						<option key={root.id} value={root.id}>
							{root.name} — {root.path}
						</option>
					))}
				</select>
				<label className="block text-xs text-muted-foreground">{t("library.requirement")}</label>
				<textarea
					className="h-32 w-full resize-none rounded-md border bg-background p-2 text-sm"
					value={requirement}
					onChange={(event) => setRequirement(event.target.value)}
				/>
				<div className="text-xs text-muted-foreground">
					{t("library.selectedCount", { count: selected.length })}
				</div>
				{error ? <div className="text-xs text-destructive">{error}</div> : null}
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={onClose} disabled={busy}>
						{t("library.cancel")}
					</Button>
					<Button onClick={() => void generate()} disabled={busy || !name.trim()}>
						{busy ? t("library.generating") : t("library.generate")}
					</Button>
				</div>
			</div>
		</div>
	);
}
