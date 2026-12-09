import { Button } from "@shared/components/ui/button";
import type { LibraryWorkbenchSessionDto } from "@/shared/library-ipc.js";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { buildWorkbenchDocument, WORKBENCH_MESSAGE_MARK } from "../lib/library-view";

interface Props {
	session: LibraryWorkbenchSessionDto;
}

/** 受限工作台运行容器：沙箱 iframe + 只暴露绑定 CSV 的桥接门面。 */
export function WorkbenchFrame({ session }: Props): JSX.Element {
	const { t } = useTranslation("common");
	const frameRef = useRef<HTMLIFrameElement>(null);
	const [srcDoc, setSrcDoc] = useState("");
	const [loadedSrcDoc, setLoadedSrcDoc] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [stale, setStale] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);

	useEffect(() => {
		let alive = true;
		setSrcDoc("");
		setLoadedSrcDoc(null);
		setError("");
		window.astravia.library
			.readText(session.htmlPath)
			.then((doc) => {
				if (alive) setSrcDoc(buildWorkbenchDocument(doc.content, session.token, session.htmlPath));
			})
			.catch((reason: unknown) => {
				if (alive) setError(reason instanceof Error ? reason.message : String(reason));
			});
		return () => {
			alive = false;
		};
	}, [session.htmlPath, session.token, reloadKey]);

	useEffect(() => {
		const reply = (payload: unknown): void => {
			frameRef.current?.contentWindow?.postMessage(payload, "*");
		};
		const onMessage = (event: MessageEvent): void => {
			if (event.source !== frameRef.current?.contentWindow) return;
			const data = event.data as Record<string, unknown> | null;
			if (!data || data[WORKBENCH_MESSAGE_MARK] !== true || data.token !== session.token) return;
			const { id, method, args } = data;
			void (async () => {
				try {
					let value: unknown;
					if (method === "openSource") {
						const target = (args as { file?: string } | undefined)?.file ?? "";
						if (window.confirm(t("library.confirmOpenSource", { file: target }))) {
							value = await window.astravia.library.workbenchCall(
								session.token,
								"openSource",
								{ file: target },
							);
							await window.astravia.shell.openPathWithDefaultApplication(target);
						}
					} else {
						value = await window.astravia.library.workbenchCall(
							session.token,
							method as "readData" | "writeData" | "refresh",
							(args as Record<string, unknown>) ?? {},
						);
					}
					reply({ [WORKBENCH_MESSAGE_MARK]: true, token: session.token, id, ok: true, value });
				} catch (reason) {
					reply({
						[WORKBENCH_MESSAGE_MARK]: true,
						token: session.token,
						id,
						ok: false,
						error: reason instanceof Error ? reason.message : String(reason),
					});
				}
			})();
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [session.token, t]);

	useEffect(() => {
		return window.astravia.library.onCsvChanged(({ path }) => {
			if (!session.tables.some((table) => table.path === path)) return;
			setStale(true);
			frameRef.current?.contentWindow?.postMessage(
				{ [WORKBENCH_MESSAGE_MARK]: true, token: session.token, __obWorkbenchDataChanged: true },
				"*",
			);
		});
	}, [session.token, session.tables]);

	const loaded = srcDoc.length > 0 && loadedSrcDoc === srcDoc;

	return (
		<div className="flex h-full min-h-0 flex-col gap-2">
			{stale ? (
				<div className="flex items-center justify-between rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
					<span>{t("library.dataUpdated")}</span>
					<Button
						size="sm"
						variant="outline"
						onClick={() => {
							setStale(false);
							setReloadKey((key) => key + 1);
						}}
					>
						{t("library.refresh")}
					</Button>
				</div>
			) : null}
			{error ? <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div> : null}
			<div aria-busy={!loaded && !error} className="relative min-h-0 flex-1 overflow-hidden rounded-md border bg-background">
				{!loaded && !error ? <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{t("library.loading")}</div> : null}
				{srcDoc ? (
					<iframe
						ref={frameRef}
						title={t("library.workbenchTitle")}
						className={`absolute inset-0 h-full w-full border-0 bg-background ${loaded ? "opacity-100" : "opacity-0"}`}
						sandbox="allow-scripts allow-forms allow-modals"
						srcDoc={srcDoc}
						onLoad={() => setLoadedSrcDoc(srcDoc)}
					/>
				) : null}
			</div>
		</div>
	);
}
