/**
 * 离线检索评测：对一个已经准备好 wiki/ + raws/ 的知识库根目录跑 50 题，
 * 输出 Recall@5/10、MRR、旧版本误命中率、无依据命中率与 P50/P95 延迟。
 *
 * 用法：node eval/run-eval.mjs <kb-root> [questions.json]
 * 不写数据库，只读知识库；嵌入 provider 由调用方环境变量准备后注入。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
// 评测脚本只从仓库内相对引用 runtime-knowledge，避免让索引包反向依赖上层包。
const { queryKnowledge } = await import("../../runtime-knowledge/dist/index.js");

const [root, questionsPath = new URL("./knowledge-eval-questions.json", import.meta.url).pathname] = process.argv.slice(2);
if (!root) {
	console.error("用法: node eval/run-eval.mjs <kb-root> [questions.json]");
	process.exit(1);
}

const dataset = JSON.parse(readFileSync(questionsPath, "utf8"));
const latencies = [];
let recall5 = 0;
let recall10 = 0;
let mrr = 0;
let staleHits = 0;
let unsupportedHits = 0;
const byCategory = new Map();

for (const question of dataset.questions) {
	const start = performance.now();
	const result = await queryKnowledge(root, {
		query: question.query,
		topK: 10,
		policyMode: question.policyMode,
		asOf: question.asOf,
	});
	latencies.push(performance.now() - start);
	const ids = result.hits.map((hit) => hit.documentId);
	const expected = question.expected ?? [];
	if (expected.length === 0) {
		if (ids.length > 0) unsupportedHits += 1;
	} else {
		const first = ids.findIndex((id) => expected.includes(id));
		if (first >= 0) {
			mrr += 1 / (first + 1);
			if (first < 5) recall5 += 1;
			recall10 += 1;
		}
	}
	const text = result.hits.map((hit) => hit.content).join("\n");
	if ((question.forbidden ?? []).some((token) => text.includes(token))) staleHits += 1;

	const category = byCategory.get(question.category) ?? { total: 0, hit: 0 };
	category.total += 1;
	if (expected.length === 0 ? ids.length === 0 : ids.some((id) => expected.includes(id))) category.hit += 1;
	byCategory.set(question.category, category);
}

latencies.sort((a, b) => a - b);
const percentile = (p) => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length * p) / 100))];
const total = dataset.questions.length;
const report = {
	questions: total,
	recallAt5: +(recall5 / total).toFixed(3),
	recallAt10: +(recall10 / total).toFixed(3),
	mrr: +(mrr / total).toFixed(3),
	staleVersionHitRate: +(staleHits / total).toFixed(3),
	unsupportedAnswerRate: +(unsupportedHits / total).toFixed(3),
	latencyMs: { p50: +percentile(50).toFixed(1), p95: +percentile(95).toFixed(1) },
	byCategory: Object.fromEntries([...byCategory].map(([key, value]) => [key, `${value.hit}/${value.total}`])),
};
console.log(JSON.stringify(report, null, 2));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href && process.env.EVAL_STRICT === "1") {
	const failing = [];
	if (report.recallAt10 < 0.75) failing.push("Recall@10 < 0.75");
	if (report.latencyMs.p95 > 500) failing.push("P95 > 500ms");
	if (failing.length) {
		console.error(`未达标: ${failing.join("; ")}`);
		process.exitCode = 1;
	}
}
