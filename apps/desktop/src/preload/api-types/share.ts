/** Result returned by officebuddy-server after a share file is stored. */
export interface ShareLinkResult {
	fileId: string;
	url: string;
	expiresAt: string;
	sizeBytes: number;
	originalName: string;
}

export interface DesktopShareApi {
	/** Upload a local file and return its signed download link. */
	createLink(filePath: string): Promise<ShareLinkResult>;
}
