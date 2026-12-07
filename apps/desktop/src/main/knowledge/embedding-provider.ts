/**
 * 桌面端 embedding 配置解析。
 *
 * 默认模式是 FTS5：只有用户显式开启、确认过隐私提示且字段齐全时，
 * 才会构造把正文发往外部端点的 provider。任何字段缺失都返回 undefined，
 * 让索引与查询静默退回关键词模式，绝不把内容发到未确认的地址。
 */
import type { EmbeddingProvider } from "@astravia/runtime-knowledge";
import { readDesktopConfig } from "../ipc/fs.js";
import { getAppLogger } from "../logger.js";
import { describeEmbeddingStatus, type EmbeddingStatus } from "./embedding-config.js";

const log = getAppLogger("kb-embedding");

export { describeEmbeddingStatus, type EmbeddingStatus } from "./embedding-config.js";

/**
 * 构造索引层使用的 provider。动态 import 避免 FTS5 模式加载 sqlite-vec 之外
 * 的额外网络代码；provider 本身只依赖全局 fetch。
 */
export async function getKnowledgeEmbeddingProvider(): Promise<EmbeddingProvider | undefined> {
	const config = (await readDesktopConfig()).knowledgeBase?.embedding;
	const status = describeEmbeddingStatus(config);
	if (!status.configured || !config) {
		if (config?.enabled) log.info(`embedding 未生效：${status.reason}`);
		return undefined;
	}
	try {
		const { createHttpEmbeddingProvider } = await import("@astravia/runtime-knowledge");
		return createHttpEmbeddingProvider({
			id: `http:${config.model}`,
			modelName: config.model!,
			dimension: config.dimension!,
			endpoint: config.endpoint!,
			apiKey: config.apiKey,
		});
	} catch (error) {
		log.warn(`embedding provider 初始化失败，退回 FTS5：${error instanceof Error ? error.message : String(error)}`);
		return undefined;
	}
}

export async function getEmbeddingStatus(): Promise<EmbeddingStatus> {
	const config = (await readDesktopConfig()).knowledgeBase?.embedding;
	return describeEmbeddingStatus(config);
}
