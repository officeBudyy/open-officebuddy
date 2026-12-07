/** 纯配置守卫，不导入 Electron 模块，便于单元测试。 */
import type { KnowledgeEmbeddingConfig } from "../config/desktop-config-store.js";

export interface EmbeddingStatus {
	enabled: boolean;
	configured: boolean;
	reason?: string;
	model?: string;
	endpoint?: string;
	dimension?: number;
}

/** 默认 FTS5：只有显式开启、确认隐私且字段齐全才允许把正文发往外部端点。 */
export function describeEmbeddingStatus(config: KnowledgeEmbeddingConfig | undefined): EmbeddingStatus {
	if (!config?.enabled) return { enabled: false, configured: false, reason: "未启用（当前为 FTS5 关键词模式）" };
	if (!config.privacyConfirmed) return { enabled: true, configured: false, reason: "尚未确认隐私提示，不会发送正文" };
	if (config.provider !== "http") return { enabled: true, configured: false, reason: "未选择有效的 provider" };
	if (!config.endpoint || !config.model || !config.dimension) {
		return { enabled: true, configured: false, reason: "endpoint / model / dimension 未填全" };
	}
	return {
		enabled: true,
		configured: true,
		model: config.model,
		endpoint: config.endpoint,
		dimension: config.dimension,
	};
}
