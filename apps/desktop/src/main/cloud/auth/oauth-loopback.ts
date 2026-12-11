/**
 * OAuth 回环（loopback）回调服务。
 *
 * 自定义 scheme 在浏览器里只能负责唤回桌面应用，不能同时呈现授权完成页；而且在开发模式的 macOS/Linux 上根本走不通：dev 跑的是
 * node_modules 里的 Electron.app（bundle id com.github.Electron，Info.plist
 * 没有 CFBundleURLTypes），LaunchServices 只会把 `astravia://` 派发给声明过该
 * scheme 的 bundle——也就是安装版 /Applications/Astravia.app。结果是门户回调
 * 拉起了另一个已安装的应用，开发中的实例永远收不到 token。
 * `app.setAsDefaultProtocolClient` 也救不了：macOS 上它只是把 scheme 的默认
 * handler 指向当前 bundle id，且系统拉起 bundle 时不会带上 dist/main/index.js
 * 这个 argv，即便注册成功也只会开出一个空的 Electron 窗口。
 *
 * 所以开发模式和安装版都走 OAuth 标准的 loopback 回调：主进程在 127.0.0.1 上监听一个
 * 临时端口，client_redirect 指向 http://127.0.0.1:<port>/oauth/callback。
 * 服务端只需允许 `http://127.0.0.1:<port>/oauth/callback` 回调地址，无需额外页面路由。
 * `astravia://` 仍保留给其它桌面深链。
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { getAppLanguage, mainT } from "../../i18n/index.js";
import { getAppLogger } from "../../logger.js";

const log = getAppLogger("auth");

const CALLBACK_PATH = "/oauth/callback";
const COMPLETE_PATH = "/oauth/complete";

function completionPage(): string {
	const title = mainT("oauthLoopback.title");
	const description = mainT("oauthLoopback.description");
	const closeHint = mainT("oauthLoopback.closeHint");
	return `<!doctype html>
<html lang="${getAppLanguage()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · officeBuddy</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f6f8fc;color:#1b2740;font:16px system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{width:min(100%,440px);padding:48px 36px;text-align:center;border:1px solid #e5eaf2;border-radius:20px;background:#fff;box-shadow:0 18px 48px rgba(30,54,95,.08)}
.mark{display:grid;place-items:center;width:64px;height:64px;margin:0 auto 28px;border-radius:20px;background:#e9f7ef;color:#168447;font-size:34px;font-weight:700}
h1{margin:0 0 12px;font-size:24px;line-height:1.3}p{margin:0;color:#526078;line-height:1.7}.brand{margin-top:36px;color:#8792a6;font-size:13px;font-weight:600;letter-spacing:.04em}
</style></head><body><main><div class="mark" aria-hidden="true">✓</div><h1>${title}</h1><p>${description}</p><p style="margin-top:8px;font-size:14px">${closeHint}</p><div class="brand">officeBuddy</div></main>
<script>setTimeout(() => window.close(), 1400)</script></body></html>`;
}

let callbackUrl: string | null = null;
let handler: ((url: string) => void) | null = null;

/** 回调统一归一化成 `astravia://oauth/callback?…` 后交给主进程既有的处理入口。 */
export function setLoopbackCallbackHandler(fn: (url: string) => void): void {
	handler = fn;
}

/**
 * 惰性启动回环服务并返回回调地址；已启动则复用同一端口。
 * 服务常驻到进程退出（unref，不阻塞退出）。
 */
export function ensureLoopbackCallbackUrl(): Promise<string> {
	if (callbackUrl) return Promise.resolve(callbackUrl);

	return new Promise((resolve, reject) => {
		const next = createServer((req, res) => {
			const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
			if (requestUrl.pathname === COMPLETE_PATH) {
				res.writeHead(200, {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "no-store",
					"referrer-policy": "no-referrer",
				}).end(completionPage());
				return;
			}
			if (requestUrl.pathname !== CALLBACK_PATH) {
				res.writeHead(404).end();
				return;
			}
			handler?.(`astravia://oauth/callback${requestUrl.search}`);
			res.writeHead(303, {
				location: COMPLETE_PATH,
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
			}).end();
		});
		next.once("error", reject);
		next.listen(0, "127.0.0.1", () => {
			const { port } = next.address() as AddressInfo;
			callbackUrl = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
			next.unref();
			log.info(`开发模式 OAuth 回环回调已就绪：${callbackUrl}`);
			resolve(callbackUrl);
		});
	});
}
