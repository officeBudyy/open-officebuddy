// Imports historical session data before handing ownership to the production Runtime.
import { dirname, resolve } from "node:path";
import {
	type CodingAgentHistoricalSessionMigrationIncompatible,
	migrateCodingAgentHistoricalSession,
} from "@astravia/coding-agent/historical-sessions";
import type {
	RuntimeHostSessionAssembly,
	RuntimeHostSessionBackend,
	RuntimeSessionCatalog,
	RuntimeSessionCreateRequest,
	RuntimeSessionPathResolveRequest,
} from "@astravia/runtime-core";
import { createDesktopHistoricalSessionHost } from "./historical-session-host.js";

export class DesktopHistoricalSessionImportError extends Error {
	constructor(readonly incompatibility: CodingAgentHistoricalSessionMigrationIncompatible) {
		super(`${incompatibility.errorCode}: Historical session cannot be imported safely`);
		this.name = "DesktopHistoricalSessionImportError";
	}
}

export async function importDesktopHistoricalSession(request: RuntimeSessionPathResolveRequest): Promise<string> {
	const sourcePath = request.sessionPath.trim();
	if (!sourcePath) throw new Error("Historical session import requires a source path");
	const migration = await migrateCodingAgentHistoricalSession(
		sourcePath,
		resolveTargetRootDir(sourcePath, request.sessionDir),
		createDesktopHistoricalSessionHost(),
	);
	if (migration.kind === "session-incompatible") {
		throw new DesktopHistoricalSessionImportError(migration);
	}
	return migration.targetPath;
}

export function createDesktopHistoricalSessionPathResolver(
	historicalCatalog: Pick<RuntimeSessionCatalog, "ownsSession">,
): (request: RuntimeSessionPathResolveRequest) => Promise<string> {
	return async (request) =>
		(await historicalCatalog.ownsSession(request.sessionPath))
			? importDesktopHistoricalSession(request)
			: request.sessionPath;
}

/** Imports historical session data before opening it with the production Runtime. */
export class DesktopHistoricalSessionImportBackend implements RuntimeHostSessionBackend {
	constructor(private readonly targetBackend: RuntimeHostSessionBackend) {}

	async createAssembly(request: RuntimeSessionCreateRequest): Promise<RuntimeHostSessionAssembly> {
		const sourcePath = request.sessionPath?.trim();
		if (!sourcePath) throw new Error("Historical session import requires a source path");
		const sessionPath = await importDesktopHistoricalSession({
			sessionPath: sourcePath,
			...(request.sessionDir ? { sessionDir: request.sessionDir } : {}),
		});
		return this.targetBackend.createAssembly({
			...request,
			sessionPath,
			sessionDir: resolveTargetRootDir(sourcePath, request.sessionDir),
		});
	}
}

function resolveTargetRootDir(sourcePath: string, sessionDir: string | undefined): string {
	return resolve(sessionDir ?? dirname(sourcePath));
}
