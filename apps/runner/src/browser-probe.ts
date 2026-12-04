/**
 * Safe loopback-only Chrome DevTools Protocol (`/json/version`) runtime probe.
 * Never reads cookies, storage state, or open tabs — only checks local CDP endpoint reachability
 * and browser version metadata for `refresh_browser_runtime`.
 */
export async function probeLocalBrowserRuntime(
	cdpUrl: string,
	fetchImpl: typeof fetch = fetch,
): Promise<{
	runtimeStatus: "ready" | "offline";
	diagnostics: { browserVersion?: string; protocolVersion?: string; checkedUrl: string; error?: string };
}> {
	let parsed: URL;
	try {
		parsed = new URL(cdpUrl.trim() || "http://127.0.0.1:9222");
	} catch {
		throw new Error("invalid_cdp_url");
	}
	const host = parsed.hostname.toLowerCase();
	if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]") {
		throw new Error("cdp_must_be_loopback");
	}
	const versionUrl = `${parsed.origin}/json/version`;
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), 2_500);
	timer.unref();
	try {
		const res = await fetchImpl(versionUrl, { method: "GET", signal: abort.signal });
		if (!res.ok) {
			return {
				runtimeStatus: "offline",
				diagnostics: { checkedUrl: versionUrl, error: `http_${res.status}` },
			};
		}
		const payload = (await res.json()) as Record<string, unknown>;
		return {
			runtimeStatus: "ready",
			diagnostics: {
				checkedUrl: versionUrl,
				browserVersion: typeof payload.Browser === "string" ? payload.Browser : "unknown",
				protocolVersion: typeof payload["Protocol-Version"] === "string" ? payload["Protocol-Version"] : "unknown",
			},
		};
	} catch (error) {
		return {
			runtimeStatus: "offline",
			diagnostics: {
				checkedUrl: versionUrl,
				error: error instanceof Error ? error.message : String(error),
			},
		};
	} finally {
		clearTimeout(timer);
	}
}
