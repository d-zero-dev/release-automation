import { describe, expect, test } from 'vitest';

import { isCleanStatusRefusal, needsAutoMerge } from './auto-merge.js';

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
