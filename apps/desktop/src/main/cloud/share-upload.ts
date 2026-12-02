/**
 * 轻量文件分享（L0）的主进程上传通道。
 *
 * 文件只在用户主动点「发送链接」后读取一次，带 Bearer token 传给 officebuddy-server：
 * server 落本地磁盘，返回 HMAC 签名的下载链接。这里只处理「本地文件 -> 签名链接」，
 * 不为附件/消息发送做预上传，也不把 token 交给渲染层。
 *
 * 放在 cloud 模块内：登录态与 refresh 单飞都在本模块，lite 构建不加载分享能力。
 */

import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { readSettings } from "../ipc/settings.js";
import { tryRefreshAccessToken } from "./auth-session.js";

/** 与服务端 `officebuddy.share.max-file-bytes` 保持一致（20 MiB）。 */
export const MAX_SHARE_FILE_BYTES = 20 * 1024 * 1024;

export interface ShareLinkResult {
	fileId: string;
	url: string;
	expiresAt: string;
	sizeBytes: number;
	originalName: string;
}

interface ShareApiEnvelope {
	code?: number;
	message?: string;
	data?: ShareLinkResult;
}

function currentToken(): string | undefined {
	const token = readSettings().serverToken;
	return typeof token === "string" && token !== "" ? token : undefined;
}

function endpoint(): string {
	return `${DEFAULT_SERVER_URL.replace(/\/+$/, "")}/share/upload`;
}

async function postFile(bearer: string, filePath: string): Promise<Response> {
	const bytes = await readFile(filePath);
	const form = new FormData();
	// 必须用 ArrayBuffer 视图：Node 的 Blob 不接受直接塞 Buffer 作为 part。
	form.set("file", new Blob([new Uint8Array(bytes)]), basename(filePath));
	return fetch(endpoint(), {
		method: "POST",
		headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json" },
		body: form,
	});
}

/** 校验文件并上传，返回签名下载链接。错误以 Error 抛出，由调用方转成 toast。 */
export async function createShareLink(filePath: string): Promise<ShareLinkResult> {
	if (typeof filePath !== "string" || filePath.trim() === "") {
		throw new Error("分享失败：文件路径无效");
	}
	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = await stat(filePath);
	} catch {
		throw new Error("分享失败：找不到该文件");
	}
	if (!info.isFile()) {
		throw new Error("分享失败：只能分享文件，不能分享文件夹");
	}
	if (info.size > MAX_SHARE_FILE_BYTES) {
		throw new Error(`分享失败：文件超过 20 MB 限制（${(info.size / 1024 / 1024).toFixed(1)} MB）`);
	}

	const initialToken = currentToken();
	if (!initialToken) {
		throw new Error("分享失败：请先登录 officeBuddy 账号");
	}

	let response = await postFile(initialToken, filePath);
	if (response.status === 401) {
		const outcome = await tryRefreshAccessToken();
		if (outcome.status !== "ok") {
			throw new Error("分享失败：登录已过期，请重新登录");
		}
		response = await postFile(outcome.accessToken, filePath);
	}

	const text = await response.text();
	let envelope: ShareApiEnvelope;
	try {
		envelope = text ? (JSON.parse(text) as ShareApiEnvelope) : {};
	} catch {
		throw new Error(`分享失败：服务端返回异常（HTTP ${response.status}）`);
	}
	if (!response.ok || envelope.code !== 0 || !envelope.data?.url) {
		throw new Error(`分享失败：${envelope.message || `HTTP ${response.status}`}`);
	}
	return envelope.data;
}
