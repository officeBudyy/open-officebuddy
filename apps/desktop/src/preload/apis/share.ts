import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";

const SHARE_CHANNELS = {
	CREATE_LINK: "astravia:share:create-link",
} as const;

export function createShareApi(ipc: IpcRenderer): Pick<DesktopApi, "share"> {
	return {
		share: {
			createLink: (filePath) => ipc.invoke(SHARE_CHANNELS.CREATE_LINK, filePath),
		},
	};
}
