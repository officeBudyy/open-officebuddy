import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelCallContributionContext, RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import type { McpRuntimeToolBinding, McpRuntimeToolView } from "@astravia/runtime-mcp";
import { createNodeKnowledgeRuntime } from "@astravia/runtime-node/host";
import { describe, expect, it } from "vitest";
import { CodingAgentCompositionResourceRegistry } from "../../src/composition/session-lifecycle/resource-registry.js";
import { createCodingAgentRuntimeToolSurface } from "../../src/composition/tool-surface/runtime-tool-surface.js";
import { createCodingAgentNodeToolEnvironment } from "../../src/host/tool-environment/node/node-tool-environment.js";

describe("Coding Agent Runtime Tool Surface", () => {
	it("fails closed for session-owned base tools while the execution owner is not indexed", async () => {
		const resources = new CodingAgentCompositionResourceRegistry();
		const surface = await createCodingAgentRuntimeToolSurface({
			cwd: process.cwd(),
			scenario: "cli",
			inheritedMcpView: runtimeView(),
			indexes: resources.indexes,
			createToolEnvironment: createCodingAgentNodeToolEnvironment,
		});
		const compiled = await surface.tools.compile();
		try {
			const provider = compiled.snapshot.modelCallProviders?.[0];
			if (!provider) throw new Error("Expected coding tools model-call provider");
			const contribution = await provider.contribute(modelCallContext());
			const names = contribution.tools?.map(({ name }) => name) ?? [];
			expect(names).not.toContain(process.platform === "win32" ? "shell" : "bash");
			expect(names).not.toContain("read");
			expect(names).not.toContain("write");
			expect(names).not.toContain("edit");
			expect(names).not.toContain("kb_filter_by_tags");
		} finally {
			await compiled.dispose();
			surface.mcpCoordinator.dispose();
			surface.tools.dispose();
		}
	});

	it("lists and locates imported knowledge in an ordinary conversation without knowledge mode", async () => {
		const root = await mkdtemp(join(tmpdir(), "knowledge-conversation-"));
		const knowledgeRuntime = createNodeKnowledgeRuntime(root);
		await knowledgeRuntime.write.write(
			{
				path: "客户拜访台账.md",
				source: "manual",
				source_path: "manual/客户拜访台账.xlsx",
				source_hash: "visits-hash",
				title: "客户拜访台账",
				summary: "客户拜访记录",
				tags: ["客户"],
				body: "# 客户拜访台账",
			},
			"2026-12-01T00:00:00.000Z",
		);

		const resources = new CodingAgentCompositionResourceRegistry();
		const surface = await createCodingAgentRuntimeToolSurface({
			cwd: process.cwd(),
			scenario: "conversation",
			inheritedMcpView: runtimeView(),
			indexes: resources.indexes,
			createToolEnvironment: createCodingAgentNodeToolEnvironment,
			knowledgeRuntime,
		});
		const compiled = await surface.tools.compile();
		try {
			const contribution = await compiled.snapshot.modelCallProviders?.[0]?.contribute(modelCallContext());
			const tools = contribution?.tools ?? [];
			expect(tools.map(({ name }) => name)).toContain("kb_list_available_tags");
			const filter = tools.find(({ name }) => name === "kb_filter_by_tags");
			expect(filter).toBeDefined();
			const result = await filter?.execute({
				...modelCallContext(),
				toolCallId: "list",
				input: { description: "列出本地知识库内容" },
			});
			expect(result).toMatchObject({
				details: { count: 1, pages: [expect.objectContaining({ title: "客户拜访台账" })] },
			});
			const matched = await filter?.execute({
				...modelCallContext(),
				toolCallId: "search",
				input: { description: "查找客户拜访台账", all: ["客户"] },
			});
			expect(matched).toMatchObject({
				details: {
					count: 1,
					pages: [
						expect.objectContaining({
							title: "客户拜访台账",
							absolutePath: join(root, "wiki", "客户拜访台账.md"),
						}),
					],
				},
			});
			expect(tools.map(({ name }) => name)).not.toContain("kb_write_page");
		} finally {
			await compiled.dispose();
			surface.mcpCoordinator.dispose();
			surface.tools.dispose();
			await rm(root, { recursive: true, force: true });
		}
	});

	it("synchronizes dynamic MCP tools with the shared Registry and disposes them", async () => {
		const alpha = tool("mcp_alpha");
		const beta = tool("mcp_beta");
		let currentView = runtimeView(binding(alpha, "alpha"));
		const resources = new CodingAgentCompositionResourceRegistry();
		const surface = await createCodingAgentRuntimeToolSurface({
			cwd: process.cwd(),
			scenario: "cli",
			inheritedMcpView: runtimeView(),
			mcpSource: { refresh: async () => currentView },
			indexes: resources.indexes,
			createToolEnvironment: createCodingAgentNodeToolEnvironment,
		});

		expect(readRegistryToolNames(surface.tools.registry.snapshot().entries)).toContain("mcp_alpha");
		const activation = surface.resolveActivation(modelCallContext());
		expect(activation.mode).toBe("scope");
		expect(activation.mode === "scope" ? activation.capabilities?.has("bg-tasks") : false).toBe(true);

		currentView = runtimeView(binding(beta, "beta"));
		await surface.mcpCoordinator.refreshSession("session", false);
		expect(readRegistryToolNames(surface.tools.registry.snapshot().entries)).not.toContain("mcp_alpha");
		expect(readRegistryToolNames(surface.tools.registry.snapshot().entries)).toContain("mcp_beta");

		surface.mcpCoordinator.dispose();
		expect(readRegistryToolNames(surface.tools.registry.snapshot().entries)).not.toContain("mcp_beta");
		surface.tools.dispose();
	});
});

function tool(name: string): RuntimeToolDefinition {
	return {
		name,
		label: name,
		description: name,
		inputSchema: { type: "object" },
		execute: async () => ({ content: [{ type: "text", text: name }] }),
	};
}

function binding(toolDefinition: RuntimeToolDefinition, fingerprint: string): McpRuntimeToolBinding {
	return { tool: toolDefinition, fingerprint };
}

function runtimeView(...tools: readonly McpRuntimeToolBinding[]): McpRuntimeToolView {
	return { tools };
}

function modelCallContext(): ModelCallContributionContext {
	return {
		sessionId: "session",
		turnId: "turn",
		signal: new AbortController().signal,
	};
}

function readRegistryToolNames(
	entries: readonly { readonly registration: { readonly tool: RuntimeToolDefinition } }[],
): string[] {
	return entries.map(({ registration }) => registration.tool.name);
}
