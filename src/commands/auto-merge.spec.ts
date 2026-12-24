import type { ClassifiedLine } from '../classify.js';
import type { GitHub } from '../io/github.js';
import type { ReleaseApprovals } from '../types.js';

import { beforeEach, describe, expect, test, vi } from 'vitest';

import { autoMergeCommand } from './auto-merge.js';
import { classifiedLines, github } from './context.js';

vi.mock('./context.js', async (importOriginal) => ({
	...(await importOriginal<object>()),
	classifiedLines: vi.fn(),
	github: vi.fn(),
	localGit: vi.fn(),
	requireEnv: () => 'release-app',
	summary: vi.fn(),
}));

const LINES = [
	{ branch: 'dev', role: 'current', publishBranch: 'main' },
	{ branch: 'v6', role: 'next', publishBranch: 'v6' },
] as ClassifiedLine[];

const PERSON = { __typename: 'User', login: 'alice' };
const APPROVAL = {
	state: 'APPROVED',
	submittedAt: '2026-11-25T00:00:00Z',
	author: PERSON,
};

const CLEAN =
	'GitHub GraphQL: [{"message":"Pull request Pull request is in clean status"}]';
const WORKFLOW =
	'refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission';

/**
 * Runs the command on a pull request.
 * @param input - What GitHub shows and answers
 * @param input.pr - What differs from an approved pull request of a person
 * @param input.refusal - The error that enabling auto-merge gives
 * @param input.mergeRefusal - The error that merging gives
 * @param input.rules - The rules of the target branch
 * @param input.verified - The conclusion of the check that verifies a Release PR
 * @param input.releaseApprovals - How many people approve a Release PR
 * @returns What was written: `auto-merge <id> <sha>` or `merge <sha>`
 */
async function run(input: {
	readonly pr?: Readonly<Record<string, unknown>>;
	readonly refusal?: string;
	readonly mergeRefusal?: string;
	readonly rules?: readonly string[];
	readonly verified?: string | null;
	readonly releaseApprovals?: ReleaseApprovals;
}): Promise<string[]> {
	const written: string[] = [];
	vi.mocked(classifiedLines).mockReturnValue({
		lines: LINES,
		collaborative: true,
		releaseApprovals: input.releaseApprovals ?? 2,
	});
	vi.mocked(github).mockReturnValue({
		repository: 'example/repo',
		graphql: (query: string, variables: Record<string, unknown>) => {
			if (!query.startsWith('mutation')) {
				expect(variables).toEqual({ owner: 'example', name: 'repo', number: 42 });
				return Promise.resolve({
					repository: {
						pullRequest: {
							id: 'PR_42',
							state: 'OPEN',
							isDraft: false,
							isInMergeQueue: false,
							baseRefName: 'dev',
							headRefOid: 'abc',
							author: PERSON,
							autoMergeRequest: null,
							latestOpinionatedReviews: { nodes: [APPROVAL] },
							...input.pr,
						},
					},
				});
			}
			if (input.refusal !== undefined) {
				return Promise.reject(new Error(input.refusal));
			}
			written.push(`auto-merge ${String(variables['id'])} ${String(variables['sha'])}`);
			return Promise.resolve({});
		},
		paginate: () =>
			Promise.resolve(
				(input.rules ?? ['pull_request', 'required_status_checks']).map((type) => ({
					type,
				})),
			),
		rest: (method: string, path: string, body: Record<string, unknown>) => {
			if (method === 'GET') {
				expect(path).toBe(
					'/repos/{repo}/commits/abc/check-runs?check_name=release-pr-verified',
				);
				return Promise.resolve({ check_runs: [{ conclusion: input.verified ?? null }] });
			}
			expect(`${method} ${path}`).toBe('PUT /repos/{repo}/pulls/42/merge');
			if (input.mergeRefusal !== undefined) {
				return Promise.reject(new Error(input.mergeRefusal));
			}
			written.push(`merge ${String(body['sha'])}`);
			return Promise.resolve({});
		},
	} as unknown as GitHub);
	await autoMergeCommand({ pr: 42 });
	return written;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('autoMergeCommand', () => {
	test('enables auto-merge on a pull request that a person approved', async () => {
		await expect(run({})).resolves.toEqual(['auto-merge PR_42 abc']);
	});

	test.each([
		['nobody', []],
		['a bot', [{ ...APPROVAL, author: { __typename: 'Bot', login: 'approve-app' } }]],
		['a person who took it back', [{ ...APPROVAL, state: 'DISMISSED' }]],
		['a person who asks for changes', [{ ...APPROVAL, state: 'CHANGES_REQUESTED' }]],
		['a deleted account', [{ ...APPROVAL, author: null }]],
	])('leaves a pull request alone that is approved by %s', async (_who, nodes) => {
		await expect(run({ pr: { latestOpinionatedReviews: { nodes } } })).resolves.toEqual(
			[],
		);
	});

	test('leaves a pull request alone that merges by itself already', async () => {
		await expect(run({ pr: { isInMergeQueue: true } })).resolves.toEqual([]);
		await expect(
			run({ pr: { autoMergeRequest: { enabledAt: '2026-11-25T00:00:00Z' } } }),
		).resolves.toEqual([]);
	});

	test('a pull request that the Release App opened takes the approvals of a Release PR', async () => {
		const pr = {
			author: { __typename: 'Bot', login: 'release-app' },
			baseRefName: 'v6',
		};
		await expect(run({ pr })).resolves.toEqual([]);
		await expect(
			run({ pr: { ...pr, latestOpinionatedReviews: { nodes: [APPROVAL, APPROVAL] } } }),
		).resolves.toEqual(['auto-merge PR_42 abc']);
		await expect(run({ pr, releaseApprovals: 1 })).resolves.toEqual([
			'auto-merge PR_42 abc',
		]);
		await expect(run({ pr, releaseApprovals: 0 })).resolves.toEqual([]);
	});

	test('a person with the name of the Release App is not the App', async () => {
		const pr = { author: { __typename: 'User', login: 'release-app' } };
		await expect(run({ pr })).resolves.toEqual(['auto-merge PR_42 abc']);
	});

	test('merges a pull request that has nothing left to wait for, at the commit it read', async () => {
		await expect(run({ refusal: CLEAN })).resolves.toEqual(['merge abc']);
	});

	test('does not merge where no check is required', async () => {
		await expect(run({ refusal: CLEAN, rules: ['pull_request'] })).resolves.toEqual([]);
	});

	test('merges a Release PR only once it is verified', async () => {
		const release = {
			pr: { author: { __typename: 'Bot', login: 'release-app' }, baseRefName: 'v6' },
			releaseApprovals: 1,
			refusal: CLEAN,
		} as const;
		await expect(run({ ...release, verified: null })).resolves.toEqual([]);
		await expect(run({ ...release, verified: 'failure' })).resolves.toEqual([]);
		await expect(run({ ...release, verified: 'success' })).resolves.toEqual([
			'merge abc',
		]);
	});

	test('leaves a pull request that changes a workflow file to a person', async () => {
		await expect(run({ refusal: WORKFLOW })).resolves.toEqual([]);
		await expect(run({ refusal: CLEAN, mergeRefusal: WORKFLOW })).resolves.toEqual([]);
	});

	test('fails on any other refusal', async () => {
		await expect(run({ refusal: 'Resource not accessible' })).rejects.toThrow(
			'Resource not accessible',
		);
		await expect(
			run({ refusal: CLEAN, mergeRefusal: 'Head branch was modified' }),
		).rejects.toThrow('Head branch was modified');
	});
});
