import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { POLICY_METADATA_FILE, policyMetadataPath, readPolicyMetadata } from "../src/domain/policy-metadata.js";

const roots: string[] = [];
function tempRoot(): string {
	const root = mkdtempSync(join(tmpdir(), "kb-policy-meta-"));
	roots.push(root);
	return root;
}

afterEach(() => {
	while (roots.length > 0) {
		const root = roots.pop();
		if (root) rmSync(root, { recursive: true, force: true });
	}
});

describe("policy metadata sidecar", () => {
	it("returns empty map when the sidecar is missing", () => {
		expect(readPolicyMetadata(tempRoot())).toEqual({});
	});

	it("reads flat document id map and normalizes Chinese dates", () => {
		const root = tempRoot();
		writeFileSync(
			policyMetadataPath(root),
			JSON.stringify({
				"policy-travel": {
					revisionLabel: "V3",
					publishedAt: "2025年7月1日",
					effectiveFrom: "2025/08/01",
					status: "active",
				},
			}),
			"utf8",
		);
		expect(readPolicyMetadata(root)).toEqual({
			"policy-travel": {
				revisionLabel: "V3",
				publishedAt: "2025-07-01",
				effectiveFrom: "2025-08-01",
				status: "active",
			},
		});
	});

	it("supports the versioned documents shape and skips malformed entries", () => {
		const root = tempRoot();
		writeFileSync(
			policyMetadataPath(root),
			JSON.stringify({
				version: 1,
				documents: {
					a: { effectiveFrom: "2024-01-01", effectiveTo: "2025-01-01" },
					b: { effectiveFrom: 123 },
					c: null,
				},
			}),
			"utf8",
		);
		expect(readPolicyMetadata(root)).toEqual({
			a: { effectiveFrom: "2024-01-01", effectiveTo: "2025-01-01" },
		});
	});

	it("degrades to empty map on invalid JSON", () => {
		const root = tempRoot();
		writeFileSync(join(root, POLICY_METADATA_FILE), "{ not json", "utf8");
		expect(readPolicyMetadata(root)).toEqual({});
	});
});
