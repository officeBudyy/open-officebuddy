import { contentHashOf } from "../versioning/version-service.js";

export interface ContentChunk {
	ordinal: number;
	headingPath: string;
	content: string;
	contentHash: string;
	sourceLocator: string;
	tokenCount: number;
}

export interface ChunkOptions {
	/** 单个块的近似字符上限；超出时按句子/换行切分。 */
	maxChars?: number;
	sourcePath?: string;
	title?: string;
}

interface Section {
	headingPath: string;
	lines: string[];
	startLine: number;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

function splitOversized(text: string, maxChars: number): string[] {
	if (text.length <= maxChars) return [text];
	const pieces: string[] = [];
	const sentences = text.split(/(?<=[。！？.!?；;])\s*|\n+/).filter(Boolean);
	let current = "";
	for (const sentence of sentences) {
		if (current && current.length + sentence.length > maxChars) {
			pieces.push(current.trim());
			current = sentence;
		} else {
			current += current ? ` ${sentence}` : sentence;
		}
		// 极端长句（无标点）硬切，避免超大块。
		while (current.length > maxChars) {
			pieces.push(current.slice(0, maxChars));
			current = current.slice(maxChars);
		}
	}
	if (current.trim()) pieces.push(current.trim());
	return pieces;
}

/**
 * 按标题层级 + 段落/列表/表格切块，保留 heading_path 与行号定位。
 * 对 Markdown 之外的纯文本同样适用（没有标题时全部归入根块）。
 */
export function chunkDocument(body: string, options: ChunkOptions = {}): ContentChunk[] {
	const maxChars = Math.max(200, options.maxChars ?? 1200);
	const sourcePath = options.sourcePath ?? "wiki";
	const normalized = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
	if (!normalized) return [];

	const lines = normalized.split("\n");
	const sections: Section[] = [];
	const headings: Array<{ level: number; text: string }> = [];
	let current: Section | undefined;
	let fence = false;

	const headingPath = (): string => headings.map((h) => h.text).join(" > ");
	const pushSection = (section: Section | undefined) => {
		if (!section) return;
		const text = section.lines.join("\n").trim();
		if (!text) return;
		for (const piece of splitOversized(text, maxChars)) {
			sections.push({ ...section, lines: [piece] });
		}
	};

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (line.trimStart().startsWith("```")) fence = !fence;
		const heading = !fence ? HEADING.exec(line) : null;
		if (heading) {
			pushSection(current);
			const level = heading[1].length;
			while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
			headings.push({ level, text: heading[2].trim() });
			current = { headingPath: headingPath(), lines: [], startLine: i + 2 };
			continue;
		}
		if (!current) current = { headingPath: headingPath(), lines: [], startLine: i + 1 };
		current.lines.push(line);
	}
	pushSection(current);

	// 相邻小块合并，避免问答上下文碎片化；不跨标题合并。
	const merged: Section[] = [];
	for (const section of sections) {
		const previous = merged[merged.length - 1];
		if (
			previous &&
			previous.headingPath === section.headingPath &&
			previous.lines.join("\n").length + section.lines.join("\n").length <= maxChars
		) {
			previous.lines = [...previous.lines, "", ...section.lines];
		} else {
			merged.push({ ...section, lines: [...section.lines] });
		}
	}

	return merged.map((section, index) => {
		const content = section.lines.join("\n").trim();
		const path = section.headingPath;
		const endLine = section.startLine + Math.max(0, content.split("\n").length - 1);
		return {
			ordinal: index,
			headingPath: path,
			content,
			contentHash: contentHashOf([options.title ?? "", path, content]),
			sourceLocator: `${sourcePath}:L${section.startLine}-L${endLine}`,
			tokenCount: Math.max(1, Math.ceil(content.length / 2)),
		};
	});
}
