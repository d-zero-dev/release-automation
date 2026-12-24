import type { GitHub } from '../io/github.js';

import { describe, expect, test, vi } from 'vitest';

import { ensureIssue, ensureIssueOnce } from './context.js';

const DRAFT = {
	marker: '<!-- release-automation:rotation:v5 -->',
	title: 'Rotate the release lines after v5.0.0',
	body: '<!-- release-automation:rotation:v5 -->\n\nbody',
};
const OPEN = { number: 1, body: DRAFT.body, state: 'open', labels: [] };
const CLOSED = { ...OPEN, number: 2, state: 'closed' };
const PULL = { ...OPEN, number: 3, pull_request: {} };
const OTHER = { ...OPEN, number: 4, body: '<!-- release-automation:rotation:v4 -->' };

/**
 * @param open - What the list of the open Issues holds
 * @param all - What the list of every Issue holds
 * @returns A client, and the bodies of its POST requests
 */
function fakeGitHub(
	open: readonly object[],
	all: readonly object[],
): { gh: GitHub; posted: unknown[] } {
	const posted: unknown[] = [];
	const lists: Record<string, readonly object[]> = {
		'/repos/{repo}/issues?state=open': open,
		'/repos/{repo}/issues?state=all': all,
	};
	const gh = {
		paginate: vi.fn((path: string) => Promise.resolve(lists[path])),
		rest: vi.fn((_method: string, _path: string, body: unknown) => {
			posted.push(body);
			return Promise.resolve();
		}),
	} as unknown as GitHub;
	return { gh, posted };
}

describe('ensureIssueOnce', () => {
	test.each([
		['open', OPEN],
		['closed', CLOSED],
	])('opens none next to one that is %s', async (_name, known) => {
		const { gh, posted } = fakeGitHub([], [OTHER, known]);
		await expect(ensureIssueOnce(gh, DRAFT)).resolves.toBe(false);
		expect(posted).toEqual([]);
	});

	test('opens one when only a pull request or another major has a marker', async () => {
		const { gh, posted } = fakeGitHub([], [PULL, OTHER]);
		await expect(ensureIssueOnce(gh, DRAFT)).resolves.toBe(true);
		expect(posted).toEqual([{ title: DRAFT.title, body: DRAFT.body }]);
	});
});

describe('ensureIssue', () => {
	test('opens one again after the last was closed', async () => {
		const { gh, posted } = fakeGitHub([], [CLOSED]);
		await expect(ensureIssue(gh, DRAFT, ['x'])).resolves.toBe(true);
		expect(posted).toEqual([{ title: DRAFT.title, body: DRAFT.body, labels: ['x'] }]);
	});
});
