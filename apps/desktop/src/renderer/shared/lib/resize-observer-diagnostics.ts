const RESIZE_OBSERVER_DELIVERY_WARNING = "ResizeObserver loop completed with undelivered notifications.";

function isResizeObserverDeliveryWarning(event: ErrorEvent): boolean {
	const message = event.message.replace(/^Uncaught\s+/i, "").trim();
	const errorMessage = event.error instanceof Error ? event.error.message : "";
	return message === RESIZE_OBSERVER_DELIVERY_WARNING || errorMessage === RESIZE_OBSERVER_DELIVERY_WARNING;
}

/**
 * Chromium reports deferred ResizeObserver delivery as a window-level error even though it
 * continues delivery on the next frame. Keep this browser diagnostic out of DevTools/error
 * telemetry without hiding actual application errors.
 */
export function installResizeObserverDiagnosticsFilter(): () => void {
	const onError = (event: ErrorEvent): void => {
		if (!isResizeObserverDeliveryWarning(event)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};

	window.addEventListener("error", onError, true);
	return () => window.removeEventListener("error", onError, true);
}
