import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MarketplaceAbilityManifest } from "./marketplace-schema.js";

interface SkillFrontmatter {
	name?: string;
	description?: string;
	version?: string;
}

function unquote(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length < 2) return trimmed;
	const first = trimmed[0];
	const last = trimmed[trimmed.length - 1];
	return (first === '"' || first === "'") && first === last ? trimmed.slice(1, -1) : trimmed;
}

export function parseSkillFrontmatter(content: string): SkillFrontmatter {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return {};
	const result: SkillFrontmatter = {};
	for (const line of match[1].split(/\r?\n/)) {
		const field = line.match(/^(name|description|version):\s*(.*)$/);
		if (!field) continue;
		const value = unquote(field[2]);
		if (value) result[field[1] as keyof SkillFrontmatter] = value;
	}
	return result;
}

export interface OpenAbilityTreeLimits {
	maxFiles: number;
	maxTotalBytes: number;
	maxFileBytes: number;
	maxDepth: number;
}

/** Bounded so a malicious market archive cannot make the host walk an unbounded tree. */
export const OPEN_ABILITY_TREE_LIMITS: OpenAbilityTreeLimits = {
	maxFiles: 1_000,
	maxTotalBytes: 16 * 1024 * 1024,
	maxFileBytes: 2 * 1024 * 1024,
	maxDepth: 10,
};

export function assertSafeSkillTree(rootDir: string, limits: OpenAbilityTreeLimits = OPEN_ABILITY_TREE_LIMITS): void {
	let files = 0;
	let totalBytes = 0;
	const walk = (dir: string, depth: number): void => {
		if (depth > limits.maxDepth) throw new Error(`Open ability tree is too deep: ${dir}`);
		for (const name of readdirSync(dir)) {
			const fullPath = join(dir, name);
			const stat = lstatSync(fullPath);
			if (stat.isSymbolicLink()) throw new Error(`Symlinks are not allowed in open abilities: ${name}`);
			if (stat.isDirectory()) {
				walk(fullPath, depth + 1);
				continue;
			}
			if (!stat.isFile()) throw new Error(`Unsupported file in open ability: ${name}`);
			files += 1;
			totalBytes += stat.size;
			if (files > limits.maxFiles) throw new Error(`Open ability has too many files (limit ${limits.maxFiles})`);
			if (stat.size > limits.maxFileBytes)
				throw new Error(`Open ability file is too large: ${name} (limit ${limits.maxFileBytes} bytes)`);
			if (totalBytes > limits.maxTotalBytes)
				throw new Error(`Open ability is too large (limit ${limits.maxTotalBytes} bytes)`);
		}
	};
	walk(rootDir, 0);
}

export function validateSkillPackage(rootDir: string, ability: MarketplaceAbilityManifest): void {
	assertSafeSkillTree(rootDir);
	const skillMdPath = join(rootDir, "SKILL.md");
	let content: string;
	try {
		content = readFileSync(skillMdPath, "utf-8");
	} catch {
		throw new Error(`Open ability ${ability.type}:${ability.slug} is missing SKILL.md`);
	}
	const frontmatter = parseSkillFrontmatter(content);
	if (!frontmatter.name || !frontmatter.description) {
		throw new Error(`Open ability ${ability.type}:${ability.slug} has invalid SKILL.md frontmatter`);
	}
	if (frontmatter.name !== ability.slug) {
		throw new Error(`Open ability slug mismatch: catalog=${ability.slug}, package=${frontmatter.name}`);
	}
	if (frontmatter.version !== ability.version) {
		throw new Error(
			`Open ability version mismatch: ${ability.slug} catalog=${ability.version}, package=${frontmatter.version ?? "missing"}`,
		);
	}
}
