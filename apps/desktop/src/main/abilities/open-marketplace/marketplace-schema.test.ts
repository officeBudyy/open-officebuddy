import { describe, expect, it } from "vitest";
import { parseMarketplaceManifest } from "./marketplace-schema";

function validManifest(): Record<string, unknown> {
	return {
		schemaVersion: 1,
		name: "astravia-open-abilities",
		marketplaceVersion: "2026.07.1",
		repository: "https://github.com/example/astravia-abilities",
		minAppVersion: "0.5.11",
		abilities: [
			{
				type: "skill",
				slug: "demo-skill",
				name: "Demo Skill",
				description: "Demo",
				version: "1.0.0",
				source: { path: "abilities/skills/demo-skill" },
			},
		],
	};
}

describe("parseMarketplaceManifest", () => {
	it("derives product forms for legacy entries and preserves explicit connector plugins", () => {
		const manifest = validManifest();
		manifest.abilities = [
			{
				type: "skill",
				slug: "demo-skill",
				name: "Demo Skill",
				version: "1.0.0",
				source: { path: "abilities/skills/demo-skill" },
			},
			{
				type: "plugin",
				form: "connectors",
				slug: "demo",
				name: "Demo",
				version: "1.0.0",
				source: { path: "abilities/connectors/demo" },
			},
		];
		const parsed = parseMarketplaceManifest(manifest);
		expect(parsed.abilities.map((ability) => ability.form)).toEqual(["skills", "connectors"]);
	});

	it("rejects a product form that conflicts with its source path", () => {
		const manifest = validManifest();
		manifest.abilities = [
			{
				type: "plugin",
				form: "apps",
				slug: "demo",
				name: "Demo",
				version: "1.0.0",
				source: { path: "abilities/connectors/demo" },
			},
		];
		expect(() => parseMarketplaceManifest(manifest)).toThrow("Ability form does not match source path");
	});
	it("requires versioned releases for bundle-only plugins in schema v3", () => {
		const member = {
			type: "plugin",
			slug: "demo",
			source: { path: "abilities/plugins/demo" },
			releases: [
				{
					version: "1.0.0",
					minAppVersion: "0.5.58",
					pluginApiVersion: "^2.5.0",
					artifact: { url: "https://example.com/demo.zip", sha256: "a".repeat(64) },
				},
			],
		};
		const bundle = {
			type: "bundle",
			slug: "starter",
			name: "Starter",
			version: "1.0.0",
			config: { members: [member] },
		};
		const input = { ...validManifest(), schemaVersion: 3, minAppVersion: "0.5.58", abilities: [bundle] };
		expect(parseMarketplaceManifest(input).abilities[0]).toMatchObject({ config: { members: [member] } });
		expect(() =>
			parseMarketplaceManifest({
				...input,
				abilities: [{ ...bundle, config: { members: [{ ...member, releases: undefined }] } }],
			}),
		).toThrow(/versioned releases/);
		expect(() => parseMarketplaceManifest({ ...input, schemaVersion: 2 })).toThrow(/schemaVersion 3/);
	});
	it.each(["../escape", "/absolute", "C:relative", "C:/absolute", "\\\\server\\share", "bad\0path", "."])(
		"rejects unsafe member paths: %s",
		(path) => {
			const bundle = {
				type: "bundle",
				slug: "research",
				name: "Research",
				version: "1.0.0",
				config: { members: [{ type: "skill", slug: "guide", source: { path } }] },
			};
			expect(() =>
				parseMarketplaceManifest({ ...validManifest(), schemaVersion: 2, abilities: [bundle] }),
			).toThrow();
		},
	);
	it("does not resolve bare references from another bundle's unlisted packages", () => {
		const bundle = {
			type: "bundle",
			slug: "research",
			name: "Research",
			version: "1.0.0",
			config: { members: [{ type: "skill", slug: "guide", source: { path: "abilities/guide" } }] },
		};
		const bare = { ...bundle, slug: "bare", config: { members: [{ type: "skill", slug: "guide" }] } };
		for (const abilities of [
			[bundle, bare],
			[bare, bundle],
		]) {
			expect(() => parseMarketplaceManifest({ ...validManifest(), schemaVersion: 2, abilities })).toThrow(
				"Bundle member not found",
			);
		}
	});
	it("accepts explicit package members only with the version 2 manifest contract", () => {
		const bundle = {
			type: "bundle",
			slug: "research",
			name: "Research",
			version: "1.0.0",
			config: { members: [{ type: "skill", slug: "guide", source: { path: "abilities\\guide" } }] },
		};
		const raw = { ...validManifest(), schemaVersion: 2, abilities: [bundle] };
		const parsed = parseMarketplaceManifest(raw);
		expect(parsed.abilities[0]).toMatchObject({ config: { members: [{ source: { path: "abilities/guide" } }] } });
		expect(() => parseMarketplaceManifest({ ...raw, schemaVersion: 1 })).toThrow("schemaVersion 2");
		bundle.config.members[0].source.path = "../outside";
		expect(() => parseMarketplaceManifest(raw)).toThrow("escapes marketplace root");
	});
	it("preserves optional category translations without changing category identity", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities[0] = { ...abilities[0], category: "Documents", categoryI18n: { zh: "文档", "en-US": "Documents" } };
		expect(parseMarketplaceManifest(manifest).abilities[0]).toMatchObject({
			category: "Documents",
			categoryI18n: { zh: "文档", "en-US": "Documents" },
		});
		expect(parseMarketplaceManifest(validManifest()).abilities[0]?.categoryI18n).toBeUndefined();
	});

	it.each([null, [], "文档", { zh: 42 }, { zh: { name: "文档" } }].map((categoryI18n) => ({ categoryI18n })))(
		"rejects malformed category translations: $categoryI18n",
		({ categoryI18n }) => {
			const manifest = validManifest();
			const abilities = manifest.abilities as Array<Record<string, unknown>>;
			abilities[0] = { ...abilities[0], categoryI18n };
			expect(() => parseMarketplaceManifest(manifest)).toThrow();
		},
	);

	it("fills defaults for optional ability fields", () => {
		const manifest = parseMarketplaceManifest(validManifest());

		expect(manifest.abilities[0]).toMatchObject({
			configVersion: 1,
			license: "",
			author: "",
			tags: [],
			detail: {},
		});
		expect(manifest.minAppVersion).toBe("0.5.11");
	});

	it("requires a valid minAppVersion", () => {
		const missing = validManifest();
		delete missing.minAppVersion;
		expect(() => parseMarketplaceManifest(missing)).toThrow();
		expect(() => parseMarketplaceManifest({ ...validManifest(), minAppVersion: "0.5" })).toThrow();
	});

	it("rejects source paths that escape the repository root", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities[0] = { ...abilities[0], source: { path: "../../outside" } };

		expect(() => parseMarketplaceManifest(manifest)).toThrow("escapes marketplace root");
	});

	it("rejects duplicate type and slug entries", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities.push(structuredClone(abilities[0]));

		expect(() => parseMarketplaceManifest(manifest)).toThrow("Duplicate ability");
	});

	it("rejects the same slug across skill and scene because the local manifest shares a namespace", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities.push({ ...structuredClone(abilities[0]), type: "scene" });

		expect(() => parseMarketplaceManifest(manifest)).toThrow("Duplicate ability slug");
	});

	it("accepts MCP, plugin and bundle entries", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities.push({
			type: "mcp",
			slug: "context7",
			name: "Context7",
			version: "1.0.0",
			source: { path: "abilities/mcp/context7" },
		});
		abilities.push({
			type: "plugin",
			slug: "demo-plugin",
			name: "Demo Plugin",
			version: "1.0.0",
			source: { path: "abilities/plugins/demo-plugin" },
		});
		abilities.push({
			type: "bundle",
			slug: "starter-bundle",
			name: "Starter Bundle",
			version: "1.0.0",
			config: {
				members: [
					{ type: "mcp", slug: "context7" },
					{ type: "plugin", slug: "demo-plugin" },
				],
			},
		});

		expect(parseMarketplaceManifest(manifest).abilities.map((ability) => ability.type)).toEqual([
			"skill",
			"mcp",
			"plugin",
			"bundle",
		]);
	});

	it("rejects inline MCP configuration", () => {
		const manifest = validManifest();
		(manifest.abilities as Array<Record<string, unknown>>).push({
			type: "mcp",
			slug: "broken-mcp",
			name: "Broken MCP",
			version: "1.0.0",
			config: { mcp: { type: "http" } },
			source: { path: "abilities/mcp/broken-mcp" },
		});

		expect(() => parseMarketplaceManifest(manifest)).toThrow(
			"MCP configuration must be stored in source.path/mcp.json",
		);
	});

	it("rejects missing and nested bundle members", () => {
		const missing = validManifest();
		(missing.abilities as Array<Record<string, unknown>>).push({
			type: "bundle",
			slug: "starter-bundle",
			name: "Starter Bundle",
			version: "1.0.0",
			config: { members: [{ type: "plugin", slug: "missing" }] },
		});
		expect(() => parseMarketplaceManifest(missing)).toThrow("Bundle member not found");

		const nested = structuredClone(missing);
		const abilities = nested.abilities as Array<Record<string, unknown>>;
		abilities[1] = {
			...abilities[1],
			config: { members: [{ type: "bundle", slug: "starter-bundle" }] },
		};
		expect(() => parseMarketplaceManifest(nested)).toThrow();
	});

	it("accepts host showcase templates and canvas motifs", () => {
		const manifest = validManifest();
		const abilities = manifest.abilities as Array<Record<string, unknown>>;
		abilities[0] = {
			...abilities[0],
			detail: {
				blocks: [
					{
						type: "showcase",
						showcase: {
							template: "workbench",
							canvas: "browser",
							user_prompt: "Open the orders page",
							assistant_reply: "I will wait for you to sign in first.",
						},
					},
					{
						type: "showcase",
						showcase: {
							template: "prompt-result",
							canvas: "terminal",
							user_prompt: "Summarize git status",
							assistant_reply: "Working tree is clean.",
						},
					},
					{
						type: "showcase",
						showcase: {
							template: "spotlight",
							user_prompt: "Switch the default model",
							assistant_reply: "Confirm this setting change.",
						},
					},
				],
			},
		};

		const parsed = parseMarketplaceManifest(manifest);
		const blocks = parsed.abilities[0]?.detail.blocks;
		expect(blocks?.map((block) => block.type === "showcase" && block.showcase.template)).toEqual([
			"workbench",
			"prompt-result",
			"spotlight",
		]);
	});

	it("rejects unknown showcase templates and canvas motifs", () => {
		const unknownTemplate = validManifest();
		(unknownTemplate.abilities as Array<Record<string, unknown>>)[0] = {
			...(unknownTemplate.abilities as Array<Record<string, unknown>>)[0],
			detail: {
				blocks: [
					{
						type: "showcase",
						showcase: {
							template: "custom-css",
							user_prompt: "x",
							assistant_reply: "y",
						},
					},
				],
			},
		};
		expect(() => parseMarketplaceManifest(unknownTemplate)).toThrow();

		const unknownCanvas = validManifest();
		(unknownCanvas.abilities as Array<Record<string, unknown>>)[0] = {
			...(unknownCanvas.abilities as Array<Record<string, unknown>>)[0],
			detail: {
				blocks: [
					{
						type: "showcase",
						showcase: {
							template: "canvas-hero",
							canvas: "custom",
							user_prompt: "x",
							assistant_reply: "y",
						},
					},
				],
			},
		};
		expect(() => parseMarketplaceManifest(unknownCanvas)).toThrow();
	});
});

describe("bundle v2 dependency protocol", () => {
	function v2Manifest() {
		const skill = {
			type: "skill",
			slug: "kb-skill",
			name: "KB Skill",
			version: "1.0.0",
			source: { path: "abilities/skills/kb" },
		};
		const mcp = {
			type: "mcp",
			slug: "kb-connector",
			name: "KB Connector",
			version: "1.0.0",
			source: { path: "abilities/connectors/kb" },
		};
		const bundle = {
			type: "bundle",
			slug: "kb",
			name: "KB",
			version: "1.0.0",
			configVersion: 2,
			config: {
				installPolicy: "all",
				members: [
					{
						...skill,
						role: "instructions",
						required: true,
						requires: [{ type: "mcp", slug: "kb-connector" }],
						setupGroup: "kb",
					},
					{ ...mcp, role: "connector", required: true, setupGroup: "kb" },
				],
			},
		};
		return { ...validManifest(), schemaVersion: 2, abilities: [skill, mcp, bundle] };
	}

	it("accepts roles, requirements and setup groups on configVersion 2", () => {
		const parsed = parseMarketplaceManifest(v2Manifest());
		const bundle = parsed.abilities.find((ability) => ability.type === "bundle");
		if (!bundle || bundle.type !== "bundle") throw new Error("Bundle missing");
		expect(bundle.config.installPolicy).toBe("all");
		expect(bundle.config.members[0]).toMatchObject({
			required: true,
			role: "instructions",
			requires: [{ type: "mcp", slug: "kb-connector" }],
			setupGroup: "kb",
		});
	});

	it("rejects v2 fields on a configVersion 1 bundle", () => {
		const manifest = v2Manifest();
		const bundle = manifest.abilities[2] as Record<string, any>;
		bundle.configVersion = 1;
		expect(() => parseMarketplaceManifest(manifest)).toThrow("require configVersion >= 2");
	});

	it("rejects missing, self-referencing and cyclic dependencies", () => {
		const missing = v2Manifest();
		const members = (missing.abilities[2] as any).config.members;
		members[0].requires = [{ type: "mcp", slug: "not-listed" }];
		expect(() => parseMarketplaceManifest(missing)).toThrow("Bundle dependency not found");

		const self = v2Manifest();
		(self.abilities[2] as any).config.members[0].requires = [{ type: "skill", slug: "kb-skill" }];
		expect(() => parseMarketplaceManifest(self)).toThrow("Bundle dependency cycle");

		const cycle = v2Manifest();
		const cycleMembers = (cycle.abilities[2] as any).config.members;
		cycleMembers[1].requires = [{ type: "skill", slug: "kb-skill" }];
		expect(() => parseMarketplaceManifest(cycle)).toThrow("Bundle dependency cycle");
	});

	it("rejects ambiguous slugs, nested bundles and conflicting member sources", () => {
		const ambiguous = v2Manifest();
		(ambiguous.abilities[2] as any).config.members[1].slug = "kb-skill";
		expect(() => parseMarketplaceManifest(ambiguous)).toThrow("Ambiguous bundle member slug");

		const nested = v2Manifest();
		(nested.abilities as unknown[]).push({
			type: "bundle",
			slug: "nested",
			name: "Nested",
			version: "1.0.0",
			config: { members: [{ type: "skill", slug: "kb-skill" }] },
		});
		(nested.abilities[2] as any).config.members[0].requires = [{ type: "bundle", slug: "nested" }];
		expect(() => parseMarketplaceManifest(nested)).toThrow("Bundle cannot depend on a bundle");

		const conflict = v2Manifest();
		(conflict.abilities[2] as any).config.members[1].source = { path: "abilities/connectors/other" };
		expect(() => parseMarketplaceManifest(conflict)).toThrow("Conflicting bundle member source");
	});
});
