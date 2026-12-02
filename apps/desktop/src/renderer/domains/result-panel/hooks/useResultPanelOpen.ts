import { useCallback, useState } from "react";
import { RESULT_PANEL_OPEN_STORAGE_KEY } from "../constants";

/** 结果区开关：跨会话记住上一次的开合状态，默认收起。 */
export function useResultPanelOpen(): [boolean, (open: boolean) => void] {
	const [open, setOpen] = useState(() => {
		try {
			return localStorage.getItem(RESULT_PANEL_OPEN_STORAGE_KEY) === "1";
		} catch {
			return false;
		}
	});
	const set = useCallback((next: boolean) => {
		setOpen(next);
		try {
			localStorage.setItem(RESULT_PANEL_OPEN_STORAGE_KEY, next ? "1" : "0");
		} catch {
			// ignore quota / private mode
		}
	}, []);
	return [open, set];
}
