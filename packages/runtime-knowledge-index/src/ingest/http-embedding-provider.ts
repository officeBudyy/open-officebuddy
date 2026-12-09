import type { EmbeddingProvider } from "../domain/types.js";

export interface HttpEmbeddingProviderOptions {
	id: string;
	modelName: string;
	dimension: number;
	/** OpenAI 兼容的 /embeddings 端点。数据会离开本机，必须在 UI 中明确提示。 */
	endpoint: string;
	apiKey?: string;
	metric?: "cosine" | "l2";
	fetchImpl?: typeof fetch;
}

/** 远程 embedding 适配器：索引层不绑定任何具体模型或厂商。 */
export function createHttpEmbeddingProvider(options: HttpEmbeddingProviderOptions): EmbeddingProvider {
	const doFetch = options.fetchImpl ?? fetch;
	return {
		id: options.id,
		modelName: options.modelName,
		dimension: options.dimension,
		metric: options.metric ?? "cosine",
		async embed(texts: readonly string[]): Promise<number[][]> {
			if (texts.length === 0) return [];
			const response = await doFetch(options.endpoint, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
				},
				body: JSON.stringify({ model: options.modelName, input: texts }),
			});
			if (!response.ok) {
				throw new Error(`embedding 服务返回 ${response.status}`);
			}
			const body = (await response.json()) as { data?: Array<{ index?: number; embedding: number[] }> };
			const data = body.data;
			if (!data || data.length !== texts.length) {
				throw new Error("embedding 服务返回数量与输入不一致");
			}
			return [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((item) => item.embedding);
		},
	};
}
