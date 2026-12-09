import type { AbilityMember } from "@shared/lib/api";
import { describe, expect, it } from "vitest";
import type { AbilityItem, BundleAbility, McpAbility, SkillAbility } from "../types";
import { deriveBundleStatus, planBundleInstall } from "./bundle-plan";

function skill(slug: string, overrides: Partial<SkillAbility> = {}): SkillAbility {
	return {
		type: "skill",
		id: `github:test:skill:${slug}`,
		slug,
		catalogSource: { kind: "github", id: "test", name: "test", repository: "https://example.com/test" },
		title: slug,
		description: "",
		category: "",
		tags: [],
		author: "",
		license: "",
		version: "1.0.0",
		installed: false,
		enabled: false,
		readonly: false,
		needsUpdate: false,
		setupRequired: false,
		busy: false,
		downloadCount: 0,
		isCustom: false,
		isBuiltin: false,
		fromMarket: true,
		searchTerms: [slug],
		...overrides,
	};
}

function connector(slug: string, overrides: Partial<McpAbility> = {}): McpAbility {
	return {
		...(skill(slug) as unknown as McpAbility),
		type: "mcp",
		id: `github:test:mcp:${slug}`,
		serverName: slug,
		usesOAuth: true,
		authorized: false,
		canConfigure: true,
		canEdit: true,
		...overrides,
	};
}

function declaration(slug: string, requires: AbilityMember["requires"] = [], required = true): AbilityMember {
	return {
		type: "skill",
		slug,
		exists: true,
		name: slug,
		icon: "",
		version: "1.0.0",
		required,
		requires,
	};
}

function bundle(
	members: AbilityItem[],
	declared: AbilityMember[],
	installPolicy: "all" | "explicit" = "all",
): BundleAbility {
	const base = skill("kb-bundle");
	return {
		...base,
		type: "bundle",
		id: "github:test:bundle:kb-bundle",
		slug: "kb-bundle",
		members: declared,
		memberItems: members,
		market: { ...base.market!, config: { installPolicy }, configVersion: 2 },
	};
}

describe("planBundleInstall", () => {
	it("installs dependencies first and auto-adds required members", () => {
		const guide = skill("guide");
		const connectorItem = connector("connector");
		const item = bundle(
			[guide, connectorItem],
			[
				declaration("guide", [{ type: "mcp", slug: "connector" }]),
				{ ...declaration("connector", [], false), type: "mcp" },
			],
			"explicit",
		);
		const plan = planBundleInstall(item, [guide, connectorItem], new Set([item.id]));
		expect(plan.members.map((member) => member.slug)).toEqual(["connector", "guide"]);
		expect(plan.requiredIds).toEqual([guide.id]);
		expect(plan.optionalIds).toEqual([connectorItem.id]);
	});

	it("respects explicit policy and skips members already up to date", () => {
		const guide = skill("guide");
		const optional = skill("optional", { installed: true });
		const item = bundle(
			[guide, optional],
			[declaration("guide", [], false), declaration("optional", [], false)],
			"explicit",
		);
		expect(planBundleInstall(item, [], new Set()).members).toEqual([]);
		expect(planBundleInstall(item, [], new Set([guide.id])).members.map((member) => member.slug)).toEqual(["guide"]);
	});

	it("reports missing dependencies, conflicts and incompatible versions", () => {
		const guide = skill("guide", { installConflictIds: ["server:skill:other"] });
		const item = bundle([guide], [declaration("guide", [{ type: "mcp", slug: "gone" }])], "all");
		item.market = { ...item.market!, configVersion: 1 };
		const plan = planBundleInstall(item);
		expect(plan.issues.map((issue) => issue.reason)).toEqual(["conflict", "missing"]);
	});

	it("detects cyclic dependencies at runtime", () => {
		const first = skill("first");
		const second = skill("second");
		const item = bundle(
			[first, second],
			[
				declaration("first", [{ type: "skill", slug: "second" }]),
				declaration("second", [{ type: "skill", slug: "first" }]),
			],
		);
		expect(planBundleInstall(item).issues.some((issue) => issue.reason === "cycle")).toBe(true);
	});
});

describe("deriveBundleStatus", () => {
	it("derives uninstalled, partial, needs_setup and ready", () => {
		const guide = skill("guide");
		const item = bundle([guide], [declaration("guide")]);
		expect(deriveBundleStatus(item)).toBe("uninstalled");
		guide.installed = true;
		guide.enabled = true;
		expect(deriveBundleStatus(item)).toBe("ready");
		guide.setupRequired = true;
		expect(deriveBundleStatus(item)).toBe("needs_setup");
		guide.setupRequired = false;
		guide.needsUpdate = true;
		expect(deriveBundleStatus(item)).toBe("degraded");
		guide.needsUpdate = false;
		guide.enabled = false;
		expect(deriveBundleStatus(item)).toBe("installed");
	});

	it("falls back to partial when a declared member is unresolved", () => {
		const guide = skill("guide", { installed: true, enabled: true });
		const item = bundle([guide], [declaration("guide"), declaration("gone")]);
		expect(deriveBundleStatus(item)).toBe("partial");
	});

	it("marks degraded when a required member conflicts", () => {
		const guide = skill("guide", { installed: true, enabled: true, installConflictIds: ["x"] });
		const item = bundle([guide], [declaration("guide")]);
		expect(deriveBundleStatus(item, [{ id: guide.id, reason: "conflict", message: "conflict" }])).toBe("degraded");
	});
});
