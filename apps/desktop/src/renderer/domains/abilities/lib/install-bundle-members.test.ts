import { describe, expect, it, vi } from "vitest";
import type { AbilityItem, SkillAbility } from "../types";
import { type InstallOutcome, installSelectedBundleMembers } from "./install-bundle-members";

function member(slug: string, overrides: Partial<SkillAbility> = {}): SkillAbility {
	return {
		type: "skill",
		id: `skill:${slug}`,
		slug,
		catalogSource: { kind: "server", id: "server" },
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

describe("installSelectedBundleMembers", () => {
	it("installs only the selected members and de-duplicates them", async () => {
		const first = member("first");
		const third = member("third");
		const installOne = vi.fn(async (_item: AbilityItem): Promise<InstallOutcome> => "installed");

		const result = await installSelectedBundleMembers([first, third, first], installOne);

		expect(installOne.mock.calls.map(([item]) => item.id)).toEqual(["skill:first", "skill:third"]);
		expect(result).toMatchObject({
			installedCount: 2,
			status: "completed",
			completedIds: ["skill:first", "skill:third"],
		});
	});

	it("skips members that are already current or read-only", async () => {
		const installOne = vi.fn(async (_item: AbilityItem): Promise<InstallOutcome> => "installed");

		const result = await installSelectedBundleMembers(
			[member("installed", { installed: true }), member("builtin", { readonly: true, installed: true })],
			installOne,
		);

		expect(installOne).not.toHaveBeenCalled();
		expect(result).toMatchObject({ installedCount: 0, status: "completed" });
	});

	it("does not stop on a member that needs setup", async () => {
		const setup = member("setup");
		const last = member("last");
		const installOne = vi
			.fn<(item: AbilityItem) => Promise<InstallOutcome>>()
			.mockResolvedValueOnce("needs-setup")
			.mockResolvedValueOnce("installed");

		const result = await installSelectedBundleMembers([setup, last], installOne);

		expect(installOne).toHaveBeenCalledTimes(2);
		expect(result).toMatchObject({
			installedCount: 1,
			status: "completed",
			setupItems: [setup],
			completedIds: ["skill:last"],
		});
	});

	it("rolls back installed members on failure unless continuing partially", async () => {
		const first = member("first");
		const broken = member("broken");
		const installOne = vi
			.fn<(item: AbilityItem) => Promise<InstallOutcome>>()
			.mockResolvedValueOnce("installed")
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValue("installed");
		const onRollback = vi.fn(async (_item: AbilityItem): Promise<void> => undefined);

		const rolledBack = await installSelectedBundleMembers([first, broken], installOne, { onRollback });
		expect(rolledBack).toMatchObject({ status: "rolled-back", installedCount: 0, completedIds: [] });
		expect(onRollback).toHaveBeenCalledWith(first);
		expect(rolledBack.failed[0]?.item.id).toBe("skill:broken");

		const partialInstall = vi
			.fn<(item: AbilityItem) => Promise<InstallOutcome>>()
			.mockResolvedValueOnce("installed")
			.mockRejectedValueOnce(new Error("boom"));
		const partial = await installSelectedBundleMembers([first, broken], partialInstall, {
			onRollback,
			keepPartial: true,
		});
		expect(partial).toMatchObject({ status: "partial", installedCount: 1 });
		expect(onRollback).toHaveBeenCalledTimes(1);
	});
});
