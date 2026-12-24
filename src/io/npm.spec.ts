import { afterEach, describe, expect, test, vi } from 'vitest';

import { fetchPackument } from './npm.js';

/**
 * @param answers - The responses of the registry, in order
 * @returns The URLs of the requests
 */
function answerWith(...answers: Response[]): string[] {
	const urls: string[] = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
		urls.push(typeof input === 'string' ? input : 'not a string');
		const answer = answers.shift();
		return answer === undefined
			? Promise.reject(new Error('no more answers'))
			: Promise.resolve(answer);
	});
	return urls;
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('fetchPackument', () => {
	test('reads the versions, the dist-tags and the times', async () => {
		const urls = answerWith(
			Response.json({
				versions: { '1.0.0': {} },
				'dist-tags': { latest: '1.0.0' },
				time: { '1.0.0': '2026-12-24T00:00:00Z' },
			}),
		);
		await expect(fetchPackument('@example/a')).resolves.toEqual({
			versions: ['1.0.0'],
			distTags: { latest: '1.0.0' },
			times: { '1.0.0': '2026-12-24T00:00:00Z' },
		});
		expect(urls).toEqual(['https://registry.npmjs.org/@example%2Fa']);
	});

	test('a package that was never published is null', async () => {
		answerWith(new Response('{}', { status: 404 }));
		await expect(fetchPackument('a')).resolves.toBeNull();
	});

	test('reads again after a 5xx, and names the package when it stays', async () => {
		vi.useFakeTimers();
		const urls = answerWith(
			new Response('', { status: 503 }),
			new Response('', { status: 503 }),
			new Response('', { status: 503 }),
		);
		const result = expect(fetchPackument('a')).rejects.toThrow('npm registry 503 for a');
		await vi.runAllTimersAsync();
		await result;
		expect(urls).toHaveLength(3);
	});
});
