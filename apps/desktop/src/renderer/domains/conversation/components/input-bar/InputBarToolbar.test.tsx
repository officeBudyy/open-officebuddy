// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	InputBarAttachmentActions,
	InputBarSendAction,
	InputBarSpeechAction,
} from "./InputBarToolbar";
import { InputBarLeadingActions } from "./InputBarToolbarActions";
import type { InputBarModel } from "./types";

vi.mock("./InputBarToolbarButton", () => ({
	InputBarToolbarButton: ({ title, onClick }: { title: string; onClick: () => void }) => (
		<button type="button" onClick={onClick}>
			{title}
		</button>
	),
}));
vi.mock("../SendButton", () => ({
	SendButton: ({ onSend }: { onSend: () => void }) => (
		<button type="button" onClick={onSend}>
			Send
		</button>
	),
}));

afterEach(cleanup);

describe("InputBar toolbar abilities", () => {
	it("shows team attachment actions only inside the opened command panel", () => {
		const selectFiles = vi.fn();
		const selectImages = vi.fn();
		const model = {
			hasSession: true,
			commands: { slashOpen: false, onOpen: vi.fn() },
			routing: undefined,
			leadingTools: [],
			activeActions: [],
			labels: {
				toolbar: { skills: "Commands", addImage: "Add image", attachFile: "Attach file" },
				capsule: { removeDefault: "Remove", activeGroup: () => "Actions" },
			},
			actions: { handleSelectFiles: selectFiles, handleSelectImages: selectImages },
		} as unknown as InputBarModel;
		const view = render(<InputBarLeadingActions model={model} />);
		const attachmentActions = view.container.querySelector('[data-command-panel-keep-open="true"]');
		expect(attachmentActions?.className).toBe("hidden");

		view.rerender(<InputBarLeadingActions model={{ ...model, commands: { ...model.commands!, slashOpen: true } }} />);
		expect(attachmentActions?.className).toContain("flex");

		fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
		fireEvent.click(screen.getByRole("button", { name: "Add image" }));
		expect(selectFiles).toHaveBeenCalledOnce();
		expect(selectImages).toHaveBeenCalledOnce();
	});

	it("keeps image and file attachment actions independently callable", () => {
		const onSelectImages = vi.fn();
		const onSelectFiles = vi.fn();
		render(
			<InputBarAttachmentActions
				disabled={false}
				visible
				addImageTitle="Add image"
				attachFileTitle="Attach file"
				onSelectImages={onSelectImages}
				onSelectFiles={onSelectFiles}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Add image" }));
		fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
		expect(onSelectImages).toHaveBeenCalledOnce();
		expect(onSelectFiles).toHaveBeenCalledOnce();
	});

	it("renders speech input only when that ability is available", () => {
		const onToggle = vi.fn();
		const input = {
			visible: false,
			active: false,
			disabled: false,
			title: "Dictate",
			statusText: null,
			onToggle,
		};
		const view = render(<InputBarSpeechAction input={input} />);
		expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();

		view.rerender(<InputBarSpeechAction input={{ ...input, visible: true }} />);
		fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
		expect(onToggle).toHaveBeenCalledOnce();
	});

	it("preserves queue and normal send actions as separate states", () => {
		const onSend = vi.fn();
		const view = render(
			<InputBarSendAction
				canSend
				isEmpty={false}
				isStreaming
				queueTitle="Queue"
				onAbort={vi.fn()}
				onSend={onSend}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Queue" }));
		expect(onSend).toHaveBeenCalledOnce();

		view.rerender(
			<InputBarSendAction
				canSend
				isEmpty
				isStreaming={false}
				queueTitle="Queue"
				onAbort={vi.fn()}
				onSend={onSend}
			/>,
		);
		expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
	});
});
