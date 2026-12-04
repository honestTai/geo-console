import { AGENT_BROWSER_ADAPTER_VERSION, browserPlatformIds, type Database } from "@geo/core";
import { ADAPTER_VERSION } from "@geo/search-providers";
import { HttpInputError, parseJsonColumn } from "./utils";

const browserPlatformSet = new Set<string>(browserPlatformIds);

export function captureContractCurrent(value: unknown): boolean {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const record = value as {
		captureMode?: unknown;
		platforms?: unknown;
		browserCapture?: { adapterVersion?: unknown } | null;
		providers?: unknown;
	};
	if (record.captureMode === "agent_browser") {
		return (
			record.browserCapture?.adapterVersion === AGENT_BROWSER_ADAPTER_VERSION &&
			Array.isArray(record.platforms) &&
			record.platforms.length > 0 &&
			record.platforms.every((platform) => typeof platform === "string" && browserPlatformSet.has(platform))
		);
	}
	const providers = record.providers;
	return (
		Array.isArray(providers) &&
		providers.length > 0 &&
		providers.every(
			(provider) =>
				provider &&
				typeof provider === "object" &&
				provider.adapterVersion === ADAPTER_VERSION &&
				typeof provider.endpoint === "string" &&
				provider.endpoint.length > 0,
		)
	);
}
export function assertCurrentCaptureContract(value: unknown): void {
	if (!captureContractCurrent(value))
		throw new HttpInputError("采集正文与引用解析协议已更新；旧批次仅保留审计，请新建批次后再解析、诊断或生成报告", 409);
}
export async function assertBatchCaptureContract(database: Database, batchId: string): Promise<void> {
	const row = (
		await database.query<{ config: unknown }>("SELECT config FROM experiment_batches WHERE id=$1", [batchId])
	).rows[0];
	if (!row) throw new HttpInputError("采集批次不存在", 404);
	assertCurrentCaptureContract(parseJsonColumn(row.config));
}
