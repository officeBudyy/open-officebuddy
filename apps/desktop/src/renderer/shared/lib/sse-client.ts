type SSEEventHandler = (data: unknown) => void;

function hostFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	return globalThis.fetch(input, init);
}

export type SSEConnectionState = "disconnected" | "connecting" | "connected";

export interface SSEClient {
	connect: (baseUrl: string, token: string) => void;
	disconnect: () => void;
	on: (eventType: string, handler: SSEEventHandler) => () => void;
	getState: () => SSEConnectionState;
	onStateChange: (handler: (state: SSEConnectionState) => void) => () => void;
}

export function createSSEClient(): SSEClient {
	let abortController: AbortController | null = null;
	let state: SSEConnectionState = "disconnected";
	let retryCount = 0;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	let currentBaseUrl = "";
	let currentToken = "";
	let connectionId = 0;

	const listeners = new Map<string, Set<SSEEventHandler>>();
	const stateListeners = new Set<(state: SSEConnectionState) => void>();

	function setState(newState: SSEConnectionState): void {
		if (state === newState) return;
		state = newState;
		for (const listener of stateListeners) {
			listener(newState);
		}
	}

	function getRetryDelay(): number {
		const base = Math.min(1000 * 2 ** retryCount, 30000);
		// jitter: +/- 20%
		return base * (0.8 + Math.random() * 0.4);
	}

	function emit(eventType: string, data: unknown): void {
		const handlers = listeners.get(eventType);
		if (!handlers) return;
		for (const handler of handlers) {
			try {
				handler(data);
			} catch (err) {
				console.error(`[SSE] handler error for "${eventType}":`, err);
			}
		}
	}

	function doConnect(): void {
		abortController?.abort();

		setState("connecting");

		const id = ++connectionId;
		const controller = new AbortController();
		abortController = controller;
		void openConnection(id, controller);
	}

	async function openConnection(id: number, controller: AbortController): Promise<void> {
		let retryable = true;
		try {
			const response = await hostFetch(`${currentBaseUrl}/events/stream`, {
				headers: {
					Accept: "text/event-stream",
					Authorization: `Bearer ${currentToken}`,
				},
				cache: "no-store",
				signal: controller.signal,
			});
			if (response.status === 404) {
				// The event stream is optional until the server exposes this route.
				// Do not retry a permanently unsupported endpoint or flood the console.
				retryable = false;
				return;
			}
			if (!response.ok) {
				throw new Error(`SSE request failed with HTTP ${response.status}`);
			}
			if (!response.body) {
				throw new Error("SSE response body is missing");
			}

			if (id !== connectionId || controller.signal.aborted) return;
			setState("connected");
			retryCount = 0;

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			while (true) {
				const { done, value } = await reader.read();
				buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
				const blocks = buffer.split(/\r?\n\r?\n/);
				buffer = blocks.pop() ?? "";
				for (const block of blocks) {
					dispatchEventBlock(block);
				}
				if (done) break;
			}
			if (buffer.trim()) {
				dispatchEventBlock(buffer);
			}
		} catch (error) {
			if (controller.signal.aborted || id !== connectionId) return;
			console.warn("[SSE] connection failed:", error);
		} finally {
			if (!controller.signal.aborted && id === connectionId) {
				abortController = null;
				setState("disconnected");
				if (retryable) scheduleRetry();
			}
		}
	}

	function dispatchEventBlock(block: string): void {
		let eventType = "message";
		const dataLines: string[] = [];
		for (const line of block.split(/\r?\n/)) {
			if (line.startsWith(":")) continue;
			const separator = line.indexOf(":");
			const field = separator === -1 ? line : line.slice(0, separator);
			const value = separator === -1 ? "" : line.slice(separator + 1).replace(/^ /, "");
			if (field === "event") eventType = value || "message";
			if (field === "data") dataLines.push(value);
		}
		if (dataLines.length === 0) return;

		try {
			const raw = JSON.parse(dataLines.join("\n"));
			// 统一解包：如果服务端返回 {type, payload, timestamp} 结构，只传递 payload。
			const data = raw != null && typeof raw === "object" && "payload" in raw ? raw.payload : raw;
			emit(eventType, data);
		} catch {
			// Ignore malformed or non-JSON SSE frames, matching the old EventSource behavior.
		}
	}

	function scheduleRetry(): void {
		if (retryTimer) return;
		if (!currentToken) return;
		const delay = getRetryDelay();
		retryCount++;
		retryTimer = setTimeout(() => {
			retryTimer = null;
			if (currentToken) {
				doConnect();
			}
		}, delay);
	}

	function connect(baseUrl: string, token: string): void {
		currentBaseUrl = baseUrl;
		currentToken = token;
		retryCount = 0;
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
		doConnect();
	}

	function disconnect(): void {
		currentToken = "";
		connectionId++;
		abortController?.abort();
		abortController = null;
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
		setState("disconnected");
	}

	function on(eventType: string, handler: SSEEventHandler): () => void {
		let handlers = listeners.get(eventType);
		if (!handlers) {
			handlers = new Set();
			listeners.set(eventType, handlers);
		}
		handlers.add(handler);

		return () => {
			handlers!.delete(handler);
			if (handlers!.size === 0) {
				listeners.delete(eventType);
			}
		};
	}

	return {
		connect,
		disconnect,
		on,
		getState: () => state,
		onStateChange: (handler) => {
			stateListeners.add(handler);
			return () => stateListeners.delete(handler);
		},
	};
}
