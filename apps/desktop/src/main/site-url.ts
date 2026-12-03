/**
 * 从 Server URL 推导 OAuth 站点 URL（deep-link 跳转用）。
 *
 * 历史约定曾把 `8080` 改写成 `3000`、并剥掉 `api.` 前缀，源于早期
 * 「API 监听 8080 + 站点跑在 3000」的本地开发布局。当前生产部署
 * （deploy/compose.yaml）只对外暴露 8080，站点与网关同端口；3000 是
 * new-api 容器的内部端口，并未映射到宿主。继续改写端口会产出死链，
 * 打包版在 CI 未注入 ASTRAVIA_SITE_URL 时必然踩中。
 *
 * 这里只保留去 `api.` 前缀（api.example.com → example.com），不再改写端口。
 * 需要不同站点地址时，显式设置 ASTRAVIA_SITE_URL 覆盖推导结果。
 */
export function deriveSiteUrl(serverUrl: string): string {
	try {
		const url = new URL(serverUrl);
		if (url.hostname.startsWith("api.")) url.hostname = url.hostname.slice(4);
		return url.origin;
	} catch {
		return serverUrl;
	}
}
