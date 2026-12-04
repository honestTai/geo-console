export type GeoApiClientOptions = {
	apiUrl: string;
	apiToken?: string;
	adminEmail?: string;
	adminPassword?: string;
	fetchImpl?: typeof fetch;
};

export class GeoApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly requestId: string | null = null,
		readonly details?: unknown,
	) {
		super(message);
		this.name = "GeoApiError";
	}
}

export class GeoApiClient {
	readonly apiUrl: string;
	private readonly staticToken: string;
	private readonly adminEmail: string;
	private readonly adminPassword: string;
	private readonly fetchFn: typeof fetch;
	private sessionToken: string | null = null;

	constructor(options: GeoApiClientOptions) {
		this.apiUrl = options.apiUrl.replace(/\/+$/, "");
		this.staticToken = options.apiToken?.trim() ?? "";
		this.adminEmail = options.adminEmail?.trim() ?? "";
		this.adminPassword = options.adminPassword?.trim() ?? "";
		this.fetchFn = options.fetchImpl ?? fetch;
	}

	static fromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): GeoApiClient {
		return new GeoApiClient({
			apiUrl: env.GEO_API_URL?.trim() || "http://127.0.0.1:3010",
			apiToken: env.GEO_API_TOKEN?.trim(),
			adminEmail: env.GEO_ADMIN_EMAIL?.trim(),
			adminPassword: env.GEO_ADMIN_PASSWORD?.trim(),
			fetchImpl,
		});
	}

	private activeBearerToken(): string | null {
		if (this.staticToken) return this.staticToken;
		return this.sessionToken;
	}

	private async ensureLoginToken(): Promise<boolean> {
		if (this.staticToken || !this.adminEmail || !this.adminPassword) return false;
		const res = await this.fetchFn(`${this.apiUrl}/api/auth/login`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-geo-client": "mcp",
			},
			body: JSON.stringify({ email: this.adminEmail, password: this.adminPassword }),
		});
		if (!res.ok) {
			const parsed = await safeJson(res);
			const msg = extractErrorMessage(parsed) || `管理员自动登录失败（HTTP ${res.status}）`;
			throw new GeoApiError(msg, res.status, res.headers.get("x-request-id"), parsed);
		}
		const body = (await safeJson(res)) as { sessionToken?: string } | null;
		if (!body?.sessionToken) {
			throw new GeoApiError("服务端未返回 MCP 会话令牌，请确认服务端已升级至最新单管理员版本", 500);
		}
		this.sessionToken = body.sessionToken;
		return true;
	}

	async request<T = unknown>(
		method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
		path: string,
		options?: { query?: Record<string, string | number | boolean | null | undefined>; body?: unknown },
	): Promise<T> {
		const url = buildUrl(this.apiUrl, path, options?.query);
		const send = async (): Promise<Response> => {
			const headers: Record<string, string> = {
				"x-geo-client": "mcp",
			};
			const token = this.activeBearerToken();
			if (token) headers.authorization = `Bearer ${token}`;
			let bodyStr: string | undefined;
			if (options?.body !== undefined) {
				headers["content-type"] = "application/json";
				bodyStr = JSON.stringify(options.body);
			}
			return this.fetchFn(url, { method, headers, body: bodyStr });
		};

		let res = await send();
		if (res.status === 401 && !this.staticToken && this.adminEmail && this.adminPassword) {
			this.sessionToken = null;
			if (await this.ensureLoginToken()) {
				res = await send();
			}
		}

		const requestId = res.headers.get("x-request-id");
		const parsed = await safeJson(res);
		if (!res.ok) {
			const message =
				extractErrorMessage(parsed) ||
				(res.status === 401
					? "未认证：本地服务若启用了密码，请配置 GEO_API_TOKEN 或 GEO_ADMIN_EMAIL + GEO_ADMIN_PASSWORD"
					: `请求失败（HTTP ${res.status}）`);
			throw new GeoApiError(message, res.status, requestId, parsed);
		}
		return parsed as T;
	}
}

function buildUrl(
	base: string,
	path: string,
	query?: Record<string, string | number | boolean | null | undefined>,
): string {
	const normalizedPath = path.startsWith("/") ? path : `/${path}`;
	const url = new URL(`${base}${normalizedPath}`);
	if (query) {
		for (const [key, value] of Object.entries(query)) {
			if (value === undefined || value === null || value === "") continue;
			url.searchParams.set(key, String(value));
		}
	}
	return url.toString();
}

async function safeJson(res: Response): Promise<unknown> {
	const text = await res.text();
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return { raw: text };
	}
}

function extractErrorMessage(payload: unknown): string | null {
	if (!payload || typeof payload !== "object") return null;
	const obj = payload as Record<string, unknown>;
	if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
	if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
	return null;
}
