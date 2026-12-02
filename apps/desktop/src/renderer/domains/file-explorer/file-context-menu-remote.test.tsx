// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FileContextMenuView, type FileContextMenuViewProps } from "@astravia-org/theme-ui/file-explorer";

const noop = (): void => {};
const props: FileContextMenuViewProps = {
	x: 0,
	y: 0,
	labels: {
		newFile: "New file",
		newFolder: "New folder",
		openInFolder: "Show in Finder",
		copy: "Copy",
		paste: "Paste",
		copyPath: "Copy path",
		copyName: "Copy name",
		rename: "Rename",
		delete: "Delete",
	},
	onClose: noop,
	onCreateFile: noop,
	onCreateFolder: noop,
	onOpenInFolder: noop,
	onCopy: noop,
	onPaste: noop,
	onCopyPath: noop,
	onCopyName: noop,
	onRename: noop,
	onDelete: noop,
	showEntryActions: true,
	canPaste: false,
	canRename: true,
};

describe("FileContextMenuView", () => {
	it("offers the system file manager by default, as local entries always have", () => {
		render(<FileContextMenuView {...props} />);
		expect(screen.queryByText("Show in Finder")).not.toBeNull();
	});

	it("hides it for an entry with no counterpart on this computer, keeping the rest of the menu", () => {
		// 远程项目里的文件：系统文件管理器无从显示，点了只会毫无反应。
		render(<FileContextMenuView {...props} canOpenInFolder={false} />);
		expect(screen.queryByText("Show in Finder")).toBeNull();
		expect(screen.queryByText("Rename")).not.toBeNull();
		expect(screen.queryByText("New file")).not.toBeNull();
	});
});

describe("FileContextMenuView share", () => {
	it("toggles the nested send-link action from the share row", () => {
		render(
			<FileContextMenuView
				{...props}
				labels={{ ...props.labels, share: "Share", sendLink: "Send link", sendLinkHint: "Upload" }}
				onSendLink={noop}
			/>,
		);
		expect(screen.queryByText("Send link")).toBeNull();
		fireEvent.click(screen.getByText("Share"));
		expect(screen.queryByText("Send link")).not.toBeNull();
		expect(screen.queryByText("Upload")).not.toBeNull();
	});

	it("shows the disabled reason instead of uploading a directory", () => {
		render(
			<FileContextMenuView
				{...props}
				labels={{ ...props.labels, share: "Share", sendLink: "Send link", sendLinkHint: "Upload" }}
				onSendLink={noop}
				shareDisabledReason="Directories cannot be shared"
			/>,
		);
		fireEvent.click(screen.getByText("Share"));
		expect(screen.queryByText("Directories cannot be shared")).not.toBeNull();
	});
});
