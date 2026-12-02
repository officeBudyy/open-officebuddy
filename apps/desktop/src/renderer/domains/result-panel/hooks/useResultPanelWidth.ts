import { useWindowWidth } from "@shared/hooks/useNarrowScreen";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	RESULT_PANEL_DEFAULT_FRACTION,
	RESULT_PANEL_MAX_FRACTION,
	RESULT_PANEL_MIN_FRACTION,
	RESULT_PANEL_MIN_PX,
	RESULT_PANEL_WIDTH_STORAGE_KEY,
} from "../constants";

function readPersistedFraction(): number {
	try {
		const raw = localStorage.getItem(RESULT_PANEL_WIDTH_STORAGE_KEY);
		if (raw === null) return RESULT_PANEL_DEFAULT_FRACTION;
		const value = Number(raw);
		return Number.isFinite(value) ? value : RESULT_PANEL_DEFAULT_FRACTION;
	} catch {
		return RESULT_PANEL_DEFAULT_FRACTION;
	}
}

function clampFraction(fraction: number, windowWidth: number): number {
	const byFraction = Math.min(RESULT_PANEL_MAX_FRACTION, Math.max(RESULT_PANEL_MIN_FRACTION, fraction));
	// 15 寸以下的窗口里 30% 可能不足 360px：以下限兜底，但绝不越过 65% 上限。
	if (windowWidth > 0 && byFraction * windowWidth < RESULT_PANEL_MIN_PX) {
		return Math.min(RESULT_PANEL_MAX_FRACTION, RESULT_PANEL_MIN_PX / windowWidth);
	}
	return byFraction;
}

/**
 * 结果区宽度：存的是**比例**而不是像素，窗口变大变小时面板按同一比例跟随，
 * 不会出现「只缩不涨」；拖拽只改比例，松手才落盘，避免拖动过程写爆 localStorage。
 */
export function useResultPanelWidth() {
	const [fraction, setFraction] = useState(readPersistedFraction);
	const windowWidth = useWindowWidth();
	const dragRef = useRef<{ startX: number; startFraction: number } | null>(null);

	const effectiveFraction = clampFraction(fraction, windowWidth);
	const widthPx = Math.round(effectiveFraction * windowWidth);

	useEffect(() => {
		if (dragRef.current !== null) return;
		setFraction((previous) => (previous === effectiveFraction ? previous : effectiveFraction));
	}, [effectiveFraction]);

	const persist = useCallback((value: number) => {
		try {
			localStorage.setItem(RESULT_PANEL_WIDTH_STORAGE_KEY, String(value));
		} catch {
			// ignore quota / private mode
		}
	}, []);

	const onResizeStart = useCallback(
		(event: React.PointerEvent<HTMLElement>) => {
			event.preventDefault();
			event.currentTarget.setPointerCapture(event.pointerId);
			dragRef.current = { startX: event.clientX, startFraction: effectiveFraction };
		},
		[effectiveFraction],
	);

	const onResizeMove = useCallback(
		(event: React.PointerEvent<HTMLElement>) => {
			const drag = dragRef.current;
			if (drag === null || windowWidth === 0) return;
			const delta = (drag.startX - event.clientX) / windowWidth;
			setFraction(clampFraction(drag.startFraction + delta, windowWidth));
		},
		[windowWidth],
	);

	const onResizeEnd = useCallback(
		(event: React.PointerEvent<HTMLElement>) => {
			if (dragRef.current === null) return;
			dragRef.current = null;
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			setFraction((current) => {
				persist(current);
				return current;
			});
		},
		[persist],
	);

	return { widthPx, onResizeStart, onResizeMove, onResizeEnd } as const;
}
