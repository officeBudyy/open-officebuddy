import { definePlugin } from "@astravia-org/plugin-sdk";
import { OfficePreview } from "./OfficePreview";
import { OFFICE_EXTENSIONS } from "./office-formats";
import { setPluginCtx } from "./plugin-context";
import "./style.css";

export default definePlugin({
	activate(ctx) {
		setPluginCtx(ctx);
		ctx.ui.registerFilePreview({
			extensions: OFFICE_EXTENSIONS,
			component: OfficePreview,
		});
	},
});
