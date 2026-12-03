import type { PluginContext, PluginUiApi } from "@astravia-org/plugin-sdk";

let pluginCtx: PluginContext | null = null;

export function setPluginCtx(ctx: PluginContext): void {
	pluginCtx = ctx;
}

export function getPluginCtx(): PluginContext {
	if (!pluginCtx) throw new Error("office-viewer plugin context not ready");
	return pluginCtx;
}

export function notify(options: Parameters<PluginUiApi["notify"]>[0]): void {
	pluginCtx?.ui.notify(options);
}