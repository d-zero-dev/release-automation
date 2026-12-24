import { retry } from '../retry.js';

/**
 * How long a request may take, body included. Without a limit, `fetch` waits
 * five minutes for a server that does not answer. GitHub ends a request itself
 * after ten seconds, so one that takes longer than this gets no answer.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/** How many times a read is tried in all. */
export const READ_ATTEMPTS = 3;

/**
 * A response with its body read.
 * @example
 * const response: HttpResponse = { status: 200, ok: true, headers: new Headers(), text: '{}' };
 */
export interface HttpResponse {
	readonly status: number;
	readonly ok: boolean;
	readonly headers: Headers;
	readonly text: string;
}

/**
 * The limits of a request; replaced in tests.
 * @example
 * const limits: RequestLimits = { timeoutMs: 100, sleep: () => Promise.resolve() };
 */
export interface RequestLimits {
	/** {@link REQUEST_TIMEOUT_MS} by default. */
	readonly timeoutMs?: number;
	/** Waits between the tries. */
	readonly sleep?: (ms: number) => Promise<void>;
}

/** Carries a 5xx through {@link retry}, which tries again on an error only. */
class ServerFailure extends Error {
	readonly response: HttpResponse;

	/**
	 * @param response - The response
	 */
	constructor(response: HttpResponse) {
		super(`HTTP ${response.status}`);
		this.response = response;
	}
}

/**
 * Sends a request and reads the body. A GET is tried again when the connection
 * fails, no answer comes in time, or the server answers with a 5xx. The other
 * methods are sent once: the server may have done what they ask even though the
 * answer did not arrive.
 * @param input - The request
 * @param input.name - What the error calls the URL
 * @param input.url - The URL
 * @param input.method - The HTTP method
 * @param input.headers - The headers
 * @param input.body - The body
 * @param limits - The limits
 * @returns The response, whatever its status
 * @throws {Error} When no response arrives. The message names the request and
 *   the reason; the value of the `authorization` header does not show in it
 * @example
 * await send({ name: '/x', url: 'https://example.com/x', method: 'GET', headers: {} });
 */
export async function send(
	input: {
		readonly name: string;
		readonly url: string;
		readonly method: string;
		readonly headers: Readonly<Record<string, string>>;
		readonly body?: string;
	},
	limits: RequestLimits = {},
): Promise<HttpResponse> {
	const { method, headers, body } = input;
	const isRead = method === 'GET';
	const once = async (): Promise<HttpResponse> => {
		const response = await fetch(input.url, {
			method,
			headers,
			...(body === undefined ? {} : { body }),
			signal: AbortSignal.timeout(limits.timeoutMs ?? REQUEST_TIMEOUT_MS),
		});
		const result = {
			status: response.status,
			ok: response.ok,
			headers: response.headers,
			text: await response.text(),
		};
		if (isRead && result.status >= 500) {
			throw new ServerFailure(result);
		}
		return result;
	};
	try {
		return await retry(once, {
			attempts: isRead ? READ_ATTEMPTS : 1,
			baseDelayMs: 2000,
			...(limits.sleep === undefined ? {} : { sleep: limits.sleep }),
		});
	} catch (error) {
		if (error instanceof ServerFailure) {
			return error.response;
		}
		// The original error is not attached as `cause`: `fetch` repeats a header
		// it does not take, and with it the token.
		throw new Error(
			`${method} ${input.name}: ${withoutSecret(failureReason(error), headers['authorization'])}`,
		);
	}
}

/**
 * @param error - What `fetch` threw
 * @returns Its message, with the one of its cause: `fetch` itself says only "fetch failed"
 */
function failureReason(error: unknown): string {
	if (!(error instanceof Error)) {
		return String(error);
	}
	const { cause } = error;
	if (!(cause instanceof Error)) {
		return error.message;
	}
	// The cause has no message of its own when each address of the host refuses.
	const reasons =
		cause instanceof AggregateError
			? cause.errors.map((each) => (each instanceof Error ? each.message : String(each)))
			: [];
	return `${error.message} (${[cause.message, ...reasons].filter(Boolean).join('; ')})`;
}

/**
 * @param text - A message
 * @param header - The value of the `authorization` header
 * @returns The message without any word of the value. The words are taken out one
 *   by one, because `fetch` trims a value before it repeats it
 */
function withoutSecret(text: string, header: string | undefined): string {
	const words = (header ?? '').split(/\s+/).filter(Boolean);
	let result = text;
	for (const word of words.toSorted((a, b) => b.length - a.length)) {
		result = result.replaceAll(word, '***');
	}
	return result;
}
