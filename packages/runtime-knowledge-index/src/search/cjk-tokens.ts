/**
 * FTS5 的 unicode61 会把连续中文当成一个 token，导致"报销标准"无法命中
 * "住宿费报销标准"。这里在写入时额外生成辅助检索字段：中文拆成单字 + bigram，
 * 查询侧同样展开，中文子串即可召回，无需引入外部分词扩展。
 */
export function toCjkSearchText(text: string): string {
	return text.replace(/[\p{Script=Han}]+/gu, (run) => {
		const chars = [...run];
		const tokens = new Set<string>(chars);
		for (let i = 0; i < chars.length - 1; i += 1) tokens.add(chars[i] + chars[i + 1]);
		return ` ${[...tokens].join(" ")} `;
	});
}
