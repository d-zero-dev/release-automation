import type { ApprovedPr } from './auto-merge.js';

import { describe, expect, test } from 'vitest';

import {
	canAutoMerge,
	isCleanStatusRefusal,
	isWorkflowRefusal,
	mustStopAutoMerge,
	needsAutoMerge,
	waitsForApprovals,
} from './auto-merge.js';

describe('needsAutoMerge', () => {
	test('a collaborative repository enables auto-merge on an open Release PR that has none', () => {
		expect(needsAutoMerge({ collaborative: true, state: 'open', autoMerge: null })).toBe(
			true,
		);
	});

	test('auto-merge that is already enabled is left alone', () => {
		expect(needsAutoMerge({ collaborative: true, state: 'open', autoMerge: {} })).toBe(
			false,
		);
	});

	test('a solo maintainer merges by hand, so auto-merge is never enabled', () => {
		expect(needsAutoMerge({ collaborative: false, state: 'open', autoMerge: null })).toBe(
			false,
		);
	});

	test.each(['closed', 'merged'])('a %s pull request is left alone', (state) => {
		expect(needsAutoMerge({ collaborative: true, state, autoMerge: null })).toBe(false);
	});
});

describe('isCleanStatusRefusal', () => {
	test('recognizes the refusal of a pull request that can already be merged', () => {
		expect(
			isCleanStatusRefusal(
				new Error(
					'GitHub GraphQL: [{"type":"UNPROCESSABLE","path":["enablePullRequestAutoMerge"],"message":"Pull request Pull request is in clean status"}]',
				),
			),
		).toBe(true);
	});

	test('any other error is not a refusal to ignore', () => {
		expect(
			isCleanStatusRefusal(
				new Error(
					'GitHub GraphQL: [{"type":"FORBIDDEN","message":"Resource not accessible"}]',
				),
			),
		).toBe(false);
	});

	test('a value that is not an error is not a refusal to ignore', () => {
		expect(isCleanStatusRefusal('is in clean status')).toBe(false);
	});
});

describe('auto-merge that waits for approvals', () => {
	test('a Release PR that waits is left without auto-merge', () => {
		const open = { collaborative: true, state: 'open', autoMerge: null };
		expect(needsAutoMerge({ ...open, waiting: true })).toBe(false);
		expect(needsAutoMerge({ ...open, waiting: false })).toBe(true);
	});

	test('auto-merge that is on already is turned off while the Release PR waits', () => {
		const open = { state: 'open', autoMerge: {} };
		expect(mustStopAutoMerge({ ...open, waiting: true })).toBe(true);
		expect(mustStopAutoMerge({ ...open, waiting: false })).toBe(false);
		expect(mustStopAutoMerge({ ...open, autoMerge: null, waiting: true })).toBe(false);
		expect(mustStopAutoMerge({ ...open, state: 'closed', waiting: true })).toBe(false);
	});

	test('on a branch that ordinary pull requests enter too, a Release PR waits for its second approval', () => {
		const shared = { sameBranch: true, releaseApprovals: 2 } as const;
		expect(waitsForApprovals({ ...shared, approvals: 0 })).toBe(true);
		expect(waitsForApprovals({ ...shared, approvals: 1 })).toBe(true);
		expect(waitsForApprovals({ ...shared, approvals: 2 })).toBe(false);
	});

	test('GitHub holds the merge where the branch asks for as many approvals', () => {
		expect(
			waitsForApprovals({ sameBranch: false, releaseApprovals: 2, approvals: 0 }),
		).toBe(false);
		expect(
			waitsForApprovals({ sameBranch: true, releaseApprovals: 1, approvals: 0 }),
		).toBe(false);
	});
});

describe('canAutoMerge', () => {
	const approved: ApprovedPr = {
		state: 'OPEN',
		draft: false,
		base: 'dev',
		enabled: false,
		release: false,
		approvals: 1,
	};
	const rules = { branches: ['dev', 'main', 'v6'], releaseApprovals: 2 } as const;

	test('one approval is enough for an ordinary pull request', () => {
		expect(canAutoMerge(approved, rules)).toEqual({ ok: true, reasons: [] });
		expect(canAutoMerge({ ...approved, approvals: 0 }, rules)).toEqual({
			ok: false,
			reasons: ['0 of 1 approvals'],
		});
	});

	test('it does not depend on the number of code owners', () => {
		expect(canAutoMerge(approved, { ...rules, releaseApprovals: 0 }).ok).toBe(true);
	});

	test.each([
		[2, 1, false],
		[2, 2, true],
		[1, 0, false],
		[1, 1, true],
	] as const)(
		'a Release PR that needs %i approvals and has %i: %s',
		(releaseApprovals, approvals, ok) => {
			const pr = { ...approved, base: 'v6', release: true, approvals };
			expect(canAutoMerge(pr, { ...rules, releaseApprovals }).ok).toBe(ok);
		},
	);

	test('a solo maintainer merges a Release PR by hand, whoever approves it', () => {
		const pr = { ...approved, base: 'main', release: true, approvals: 1 };
		expect(canAutoMerge(pr, { ...rules, releaseApprovals: 0 })).toEqual({
			ok: false,
			reasons: ['a solo maintainer merges a Release PR by hand'],
		});
	});

	test.each<[string, Partial<ApprovedPr>]>([
		['not open', { state: 'MERGED' }],
		['a draft', { draft: true }],
		['auto-merge is already enabled', { enabled: true }],
		['merges into topic, which is not the branch of a line', { base: 'topic' }],
	])('is left alone: %s', (reason, overrides) => {
		expect(canAutoMerge({ ...approved, ...overrides }, rules)).toEqual({
			ok: false,
			reasons: [reason],
		});
	});
});

describe('refusals of GitHub', () => {
	test('a check that is not required and did not pass does not keep a pull request from merging', () => {
		expect(
			isCleanStatusRefusal(
				new Error(
					'GitHub GraphQL: [{"type":"UNPROCESSABLE","path":["enablePullRequestAutoMerge"],"message":"Pull request Pull request is in unstable status"}]',
				),
			),
		).toBe(true);
	});

	test('recognizes the refusal to touch a workflow file', () => {
		expect(
			isWorkflowRefusal(
				new Error(
					'GitHub GraphQL: [{"type":"UNPROCESSABLE","path":["enablePullRequestAutoMerge"],"message":"Pull request refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission"}]',
				),
			),
		).toBe(true);
	});

	test.each([
		new Error('GitHub GraphQL: [{"message":"Resource not accessible by integration"}]'),
		new Error('GitHub GraphQL: [{"message":"Pull request is in clean status"}]'),
		'refusing to allow a GitHub App to create or update workflow',
	])('anything else is not that refusal: %s', (error) => {
		expect(isWorkflowRefusal(error)).toBe(false);
	});
});
