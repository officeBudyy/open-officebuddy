// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { KnowledgeBaseSettingsView } from "./KnowledgeBaseSettingsView";
import type { KnowledgeBaseSettingsModel } from "./useKnowledgeBaseSettingsModel";

vi.mock("@astravia-org/ui", () => ({
	Switch: ({
		checked,
		disabled,
		onCheckedChange,
	}: {
		checked: boolean;
		disabled?: boolean;
		onCheckedChange: (checked: boolean) => void;
	}) => (
		<input
			type="checkbox"
			checked={checked}
			disabled={disabled}
			onChange={(event) => onCheckedChange(event.currentTarget.checked)}
		/>
	),
}));

vi.mock("@shared/components/ui/button", () => ({
	Button: ({ children, ...props }: { children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
		<button type="button" {...props}>
			{children}
		</button>
	),
}));

vi.mock("@astravia-org/theme-ui/settings", () => ({
	SettingRow: ({
		children,
		description,
		title,
	}: {
		children: React.ReactNode;
		description?: string;
		title: string;
	}) => (
		<div>
			<div>{title}</div>
			{description && <div>{description}</div>}
			{children}
		</div>
	),
	SettingSection: ({ children, description, title }: { children: React.ReactNode; description?: string; title: string }) => (
		<section>
			<h2>{title}</h2>
			{description && <p>{description}</p>}
			{children}
		</section>
	),
	MotionSelect: ({ value, onValueChange, options }: { value: string; onValueChange: (value: string) => void; options: Array<{ value: string; label: string }> }) => (
		<select value={value} onChange={(event) => onValueChange(event.currentTarget.value)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	),
}));

vi.mock("@shared/components/KnowledgeHowItWorksDialog", () => ({ KnowledgeHowItWorksDialog: () => null }));
vi.mock("@shared/components/ModelSelect", () => ({ ModelSelect: () => null }));
vi.mock("../ai-assist", () => ({ SettingsAiAssist: () => null }));

function createModel(
	changeEmbedding: KnowledgeBaseSettingsModel["actions"]["changeEmbedding"],
	testEmbeddingConnection: KnowledgeBaseSettingsModel["actions"]["testEmbeddingConnection"] = async () => {},
	backfillVectors: KnowledgeBaseSettingsModel["actions"]["backfillVectors"] = async () => {},
	reindexDocument: KnowledgeBaseSettingsModel["actions"]["reindexDocument"] = async () => {},
): KnowledgeBaseSettingsModel {
	const noop = vi.fn();
	return {
		actions: {
			changeEmbedding,
			changeAgentConcurrency: noop,
			changeInterval: noop,
			changeModel: noop,
			changeReasoning: noop,
			clearWiki: noop,
			openRecords: async () => {},
			probe: async () => {},
			rebuildIndex: async () => {},
			backfillVectors,
			reindexDocument,
			openIndexFolder: async () => {},
			testEmbeddingConnection,

			retryIndexFailures: async () => {},
			cleanupOrphanedIndex: async () => {},
			retryFailed: async () => {},
			resolveDuplicate: async () => {},
			restoreIndexBackup: async () => {},
			scan: async () => {},
			toggle: noop,
		},
		agentConcurrency: 3,
		agentConcurrencyOptions: [1, 3],
		busy: null,
		duplicates: [],
		indexBackups: [],
		indexFailures: [],
		embedding: {
			enabled: true,
			provider: "http",
			model: "text-embedding-test",
			endpoint: "http://127.0.0.1:8000/v1/embeddings",
			apiKey: "",
			dimension: 8,
			privacyConfirmed: true,
		},
		embeddingProbeResult: null,
		embeddingProbing: false,
		enabled: true,
		interval: 5,
		indexStats: null,
		intervalOptions: [3, 5],
		labels: {
			duplicatesTitle: "Duplicates",
			duplicatesDescription: "Duplicate description",
			duplicateMerge: "Merge",
			duplicateIndependent: "Independent",
			duplicateCopy: "Copy",
			embeddingDimension: "Vector dimension",
			embeddingApiKey: "API key",
			embeddingApiKeyPlaceholder: "Enter API key",
			embeddingTestConnection: "Test embedding connection",
			embeddingTesting: "Testing",
			embeddingTestOk: (dimension) => `Connected ${dimension}`,
			embeddingTestFailed: (message) => `Failed ${message}`,
			embeddingEnable: "Enable embedding",
			embeddingEndpoint: "Endpoint",
			embeddingModel: "Model",
			embeddingPrivacy: "Privacy",
			embeddingPrivacyConfirm: "Confirm privacy",
			embeddingStatus: (reason) => reason ?? "Ready",
			embeddingTitle: "Vector search",
			clearWiki: "Clear wiki",
			clearWikiButton: "Clear",
			clearWikiDescription: "Clear description",
			enable: "Enable",
			enableDescription: "Enable description",
			everyNMinutes: (minutes) => `Every ${minutes}`,
			howItWorks: "How it works",
			howItWorksDescription: "How it works description",
			indexFailed: (msg) => msg,
			indexFallback: (reason) => reason,
			indexRebuild: "Rebuild",
			indexRebuilt: () => "Rebuilt",
			indexRebuilding: "Rebuilding",
			indexBackfillVectors: "Backfill Vectors",
			indexBackfillPending: (missing: number, percent: number) => `${missing} missing (${percent}%)`,
			indexBackfillUpToDate: "Up to date",
			indexBackfillRunning: "Backfilling",
			indexRetryFailures: "Retry failures",
			indexRetryResult: () => "Retried",
			indexCleanOrphans: "Clean orphans",
			indexCleanResult: () => "Cleaned",
			indexRestore: "Restore",
			indexRestoreButton: "Restore latest",
			indexBackups: () => "Backups",
			indexStatus: "Index status",
			indexStatusDesc: "Index status description",
			indexPath: "Index database",
			indexOpenFolder: "Open folder",
			indexFailures: (count: number) => `${count} failed`,
			indexFailuresDesc: "Failures description",
			indexReindexOne: "Rebuild this document",
			indexReindexOneDone: "Document reindexed",
			indexSummary: () => "Index summary",
			interval: "Interval",
			intervalDescription: "Interval description",
			model: "Processing model",
			modelDescription: "Model description",
			never: "Never",
			noModelSelected: "No model",
			parallel: "Parallel",
			parallelDescription: "Parallel description",
			parallelN: (count) => `Parallel ${count}`,
			processNow: "Process now",
			processNowButton: "Process",
			processNowDescription: "Process description",
			records: "Records",
			recordsDescription: "Records description",
			retryFailed: "Retry failed",
			retryFailedButton: "Retry",
			retryFailedDescription: "Retry description",
			sections: { actions: "Actions", processing: "Processing" },
			selectModel: "Select model",
			testConnect: "Test connection",
			title: "Knowledge base",
			viewRecords: "View records",
		},
		modelKey: "",
		neverInterval: 0,
		probeResult: null,
		probing: false,
		reasoningLevel: "",
		status: null,
	};
}

describe("KnowledgeBaseSettingsView", () => {
	it("lets users configure an API key for authenticated embedding services", () => {
		const changeEmbedding = vi.fn();

		render(<KnowledgeBaseSettingsView model={createModel(changeEmbedding)} />);

		const apiKey = screen.getByLabelText("API key");
		expect(apiKey.getAttribute("type")).toBe("password");

		fireEvent.change(apiKey, { target: { value: "sk-test" } });

		expect(changeEmbedding).toHaveBeenLastCalledWith({ apiKey: "sk-test" });
	});

	it("runs the embedding connectivity test from the settings button", async () => {
		const testEmbeddingConnection = vi.fn(async () => {});
		const user = userEvent.setup();

		render(<KnowledgeBaseSettingsView model={createModel(vi.fn(), testEmbeddingConnection)} />);

		await user.click(screen.getByRole("button", { name: "Test embedding connection" }));

		expect(testEmbeddingConnection).toHaveBeenCalledTimes(1);
	});

	it("shows vector coverage gap and backfill entry only when embedding is enabled", async () => {
		const backfillVectors = vi.fn(async () => {});
		const user = userEvent.setup();
		const { rerender } = render(
			<KnowledgeBaseSettingsView
				model={{
					...createModel(vi.fn(), vi.fn(async () => {}), backfillVectors),
					indexStats: {
						available: true,
						databasePath: "/tmp/knowledge.sqlite",
						documents: 2,
						activeDocuments: 2,
						versions: 2,
						blocks: 10,
						ftsBlocks: 10,
						vectors: 4,
						missingVectors: 6,
						vectorCoverage: 0.4,
						pendingJobs: 0,
						failedJobs: 0,
						errors: 0,
						fts5: true,
						vector: true,
						historicalVersions: 0,
						pendingDecisions: 0,
						databaseBytes: 1,
						schemaVersion: 1,
						activeModelId: "test-model",
					},
				}}
			/>,
		);

		expect(screen.getByText("6 missing (40%)")).toBeDefined();
		await user.click(screen.getByRole("button", { name: "Backfill Vectors" }));
		expect(backfillVectors).toHaveBeenCalledTimes(1);

		// embedding 关闭时不应出现回填入口（防止误操作关键词索引）。
		const model = createModel(vi.fn(), vi.fn(async () => {}));
		rerender(
			<KnowledgeBaseSettingsView
				model={{ ...model, indexStats: null, embedding: { ...model.embedding, enabled: false } }}
			/>,
		);
		expect(screen.queryByRole("button", { name: "Backfill Vectors" })).toBeNull();
	});

	it("lists failed documents and rebuilds a single one on demand", async () => {
		const reindexDocument = vi.fn(async () => {});
		const user = userEvent.setup();
		const model = createModel(vi.fn(), vi.fn(async () => {}), vi.fn(async () => {}));
		render(
			<KnowledgeBaseSettingsView
				model={{
					...model,
					actions: { ...model.actions, reindexDocument },
					indexFailures: [
						{
							documentId: "doc-broken",
							jobId: "job-1",
							errorCode: "EMBEDDING_FAILED",
							errorMessage: "endpoint unreachable",
							createdAt: "2026-12-05T08:09:10.000Z",
						},
					],
				}}
			/>,
		);

		expect(screen.getByText(/1 failed/)).toBeDefined();
		expect(screen.getByText(/doc-broken/)).toBeDefined();
		await user.click(screen.getByRole("button", { name: "Rebuild this document" }));
		expect(reindexDocument).toHaveBeenCalledWith("doc-broken");
	});
});
