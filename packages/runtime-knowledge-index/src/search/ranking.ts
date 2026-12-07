import type { SearchCandidate } from "./lexical-search.js";

export const RRF_K = 60;

/** Reciprocal Rank Fusion：两路各自按名次贡献，避免不同量纲的分数直接相加。 */
export function reciprocalRankFusion(
	lexical: readonly SearchCandidate[],
	vector: readonly SearchCandidate[],
	k = RRF_K,
): Map<
	string,
	{ finalScore: number; lexicalScore?: number; vectorScore?: number; lexicalRank?: number; vectorRank?: number }
> {
	const merged = new Map<
		string,
		{ finalScore: number; lexicalScore?: number; vectorScore?: number; lexicalRank?: number; vectorRank?: number }
	>();
	lexical.forEach((hit, index) => {
		const entry = merged.get(hit.blockId) ?? { finalScore: 0 };
		entry.finalScore += 1 / (k + index + 1);
		entry.lexicalScore = hit.score;
		entry.lexicalRank = index + 1;
		merged.set(hit.blockId, entry);
	});
	vector.forEach((hit, index) => {
		const entry = merged.get(hit.blockId) ?? { finalScore: 0 };
		entry.finalScore += 1 / (k + index + 1);
		entry.vectorScore = hit.score;
		entry.vectorRank = index + 1;
		merged.set(hit.blockId, entry);
	});
	return merged;
}
