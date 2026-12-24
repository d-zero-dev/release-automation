import type { AddressInfo } from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { createServer } from 'node:http';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { createGitHub, GitHubError } from './github.js';

/** Closes the servers of the running test. */
let closers: (() => void)[] = [];

/**
 * Starts a server that answers each request with the next handler, and the
 * last one from then on.
 * @param handlers - The handlers
 * @returns The base URL and the methods of the requests so far
 */
async function serve(
	...handlers: ((request: IncomingMessage, response: ServerResponse) => void)[]
): Promise<{ base: string; methods: string[] }> {
	const methods: string[] = [];
	const server = createServer((request, response) => {
		const handler = handlers[Math.min(methods.length, handlers.length - 1)];
		methods.push(request.method ?? '');
		handler?.(request, response);
	});
	closers.push(() => {
		server.closeAllConnections();
		server.close();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, methods };
}

const answer =
	(status: number, body: string) =>
	(_request: IncomingMessage, response: ServerResponse) => {
		response.writeHead(status);
		response.end(body);
	};
const silent = () => {};
// Sends the headers and part of the body, and nothing more.
const stalled = (_request: IncomingMessage, response: ServerResponse) => {
	response.writeHead(200);
	response.write('{"a":');
};
const hangUp = (request: IncomingMessage) => {
	request.socket.destroy();
};

// `timeoutMs` is only for the tests in which no answer comes: a slow machine
// takes longer than that for a real one.
const client = (options: { token?: string; waits?: number[]; timeoutMs?: number } = {}) =>
	createGitHub({
		token: options.token ?? 'secret-token',
		repository: 'o/r',
		...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
		sleep: (ms) => {
			options.waits?.push(ms);
			return Promise.resolve();
		},
	});

afterEach(() => {
	for (const close of closers) {
		close();
	}
	closers = [];
	vi.restoreAllMocks();
});

describe('createGitHub', () => {
	test('gives up on a server that does not answer, and names the request without the token', async () => {
		const { base, methods } = await serve(silent);
		const waits: number[] = [];
		const error = await client({ waits, timeoutMs: 100 })
			.rest('GET', `${base}/repos/{repo}/pulls`)
			.catch((error_: unknown) => error_);
		expect(String(error)).toContain(`GET ${base}/repos/{repo}/pulls`);
		expect(String(error)).toMatch(/timeout/i);
		expect(String(error)).not.toContain('secret-token');
		expect(methods).toEqual(['GET', 'GET', 'GET']);
		expect(waits).toEqual([2000, 4000]);
	});

	test('gives up on a body that stops halfway', async () => {
		const { base } = await serve(stalled);
		await expect(client({ timeoutMs: 100 }).rest('GET', `${base}/x`)).rejects.toThrow(
			/timeout/i,
		);
	});

	test.each([
		['a dropped connection', hangUp],
		['a 502', answer(502, 'Server Error')],
	])('reads again after %s', async (_name, failure) => {
		const { base, methods } = await serve(failure, answer(200, '{"a":1}'));
		await expect(client().rest('GET', `${base}/x`)).resolves.toEqual({ a: 1 });
		expect(methods).toEqual(['GET', 'GET']);
	});

	test('reads again after no answer', async () => {
		const { base, methods } = await serve(silent, answer(200, '{"a":1}'));
		await expect(client({ timeoutMs: 1000 }).rest('GET', `${base}/x`)).resolves.toEqual({
			a: 1,
		});
		expect(methods).toEqual(['GET', 'GET']);
	});

	test('waits 30 seconds for an answer when nothing else is said', async () => {
		const timeout = vi.spyOn(AbortSignal, 'timeout');
		const { base } = await serve(answer(200, '{}'));
		await client().rest('GET', `${base}/x`);
		expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
	});

	test('says why when every address of a host refuses', async () => {
		// `localhost` is two addresses on most machines, and Node then reports the
		// refusals in an error without a message.
		const { base } = await serve(silent);
		for (const close of closers) {
			close();
		}
		const url = `${base.replace('127.0.0.1', 'localhost')}/x`;
		await expect(client().rest('POST', url)).rejects.toThrow(/ECONNREFUSED/);
	});

	test.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
		'does not send %s again, which may have been done already',
		async (method) => {
			const unanswered = await serve(silent);
			await expect(
				client({ timeoutMs: 100 }).rest(method, `${unanswered.base}/x`),
			).rejects.toThrow(/timeout/i);
			expect(unanswered.methods).toEqual([method]);

			const failing = await serve(answer(502, 'Server Error'));
			await expect(client().rest(method, `${failing.base}/x`)).rejects.toMatchObject({
				status: 502,
			});
			expect(failing.methods).toEqual([method]);
		},
	);

	test('an answer below 500 is final', async () => {
		const { base, methods } = await serve(answer(404, 'Not Found'));
		const error = await client()
			.rest('GET', `${base}/repos/{repo}/x`)
			.catch((error_: unknown) => error_);
		expect(error).toBeInstanceOf(GitHubError);
		expect(error).toMatchObject({ status: 404 });
		expect(String(error)).toContain(`404: GET ${base}/repos/{repo}/x: Not Found`);
		expect(methods).toEqual(['GET']);
	});

	test('a 5xx that stays is a GitHubError with its status', async () => {
		const { base, methods } = await serve(answer(503, 'Unavailable'));
		await expect(client().rest('GET', `${base}/x`)).rejects.toMatchObject({
			status: 503,
		});
		expect(methods).toHaveLength(3);
	});

	test.each(['secret\ntoken', 'secret\ntoken\n', 'secret\r\ntoken\r\n'])(
		'the token %j, which cannot be a header, does not show in the error',
		async (token) => {
			const error = await client({ token })
				.rest('GET', 'http://127.0.0.1:9/x')
				.catch((error_: unknown) => error_);
			expect(error).toBeInstanceOf(Error);
			expect(String(error)).not.toMatch(/secret|token/);
		},
	);

	test('follows the pages of a list', async () => {
		const { base } = await serve(
			(request, response) => {
				response.writeHead(200, {
					link: `<http://${request.headers.host ?? ''}/x?page=2>; rel="next"`,
				});
				response.end('[1,2]');
			},
			answer(200, '[3]'),
		);
		await expect(client().paginate(`${base}/x`)).resolves.toEqual([1, 2, 3]);
	});
});
