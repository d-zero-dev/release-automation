import type { FullCiJob, NightlyRun } from './nightly.js';

import { describe, expect, test } from 'vitest';

import {
	isBlocked,
	isStale,
	needsRunnerRetry,
	nightlyAction,
	RUNNER_RETRIES,
} from './nightly.js';

const NOW = new Date('2026-11-25T00:00:00Z');
const run = (
	sha: string,
	conclusion: NightlyRun['conclusion'],
	hoursAgo = 1,
): NightlyRun => ({
	sha,
	conclusion,
	finishedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000),
});

describe('nightlyAction', () => {
	test('reuses a success on the same commit', () => {
		expect(nightlyAction('a', [run('a', 'success')], false)).toBe('reuse');
	});

	test('tests a failed commit again', () => {
		expect(nightlyAction('a', [run('a', 'failure')], false)).toBe('run');
	});

	test('tests a new commit', () => {
		expect(nightlyAction('b', [run('a', 'success')], false)).toBe('run');
		expect(nightlyAction('a', [], false)).toBe('run');
	});

	test('a person may run it anyway', () => {
		expect(nightlyAction('a', [run('a', 'success')], true)).toBe('run');
	});
});

describe('isBlocked', () => {
	test('follows the newest run only', () => {
		expect(isBlocked([run('b', 'failure'), run('a', 'success')])).toBe(true);
		expect(isBlocked([run('b', 'success'), run('a', 'failure')])).toBe(false);
		expect(isBlocked([])).toBe(false);
	});
});

describe('isStale', () => {
	test('a Nightly that has not finished for more than two days stopped', () => {
		expect(isStale([run('a', 'success', 47)], NOW)).toBe(false);
		expect(isStale([run('a', 'success', 49)], NOW)).toBe(true);
		expect(isStale([], NOW)).toBe(true);
	});

	test('a Nightly that never ran counts from when its workflow was added', () => {
		const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
		expect(isStale([], NOW, hoursAgo(47))).toBe(false);
		expect(isStale([], NOW, hoursAgo(49))).toBe(true);
	});

	test('a finished run decides, whenever the workflow was added', () => {
		const added = new Date(NOW.getTime() - 3_600_000);
		expect(isStale([run('a', 'success', 49)], NOW, added)).toBe(true);
		expect(isStale([run('a', 'success', 47)], NOW, added)).toBe(false);
	});
});

describe('needsRunnerRetry', () => {
	const job = (
		name: string,
		conclusion: FullCiJob['conclusion'],
		started = true,
	): FullCiJob => ({ name, conclusion, started });
	const linux = job('full (ubuntu-latest)', 'success');
	const noRunner = job('full (macOS-latest)', 'cancelled', false);
	const aggregate = job('full-ci-ok', 'failure');

	test('a run that failed only because no runner took a job runs again', () => {
		expect(
			needsRunnerRetry({
				conclusion: 'failure',
				attempt: 1,
				jobs: [linux, noRunner, job('test-macos', 'cancelled', false), aggregate],
			}),
		).toBe(true);
	});

	test('a job that failed on its runner decides the run', () => {
		expect(
			needsRunnerRetry({
				conclusion: 'failure',
				attempt: 1,
				jobs: [job('full (ubuntu-latest)', 'failure'), noRunner, aggregate],
			}),
		).toBe(false);
	});

	test('a job that was cancelled on its runner is not one without a runner', () => {
		expect(
			needsRunnerRetry({
				conclusion: 'failure',
				attempt: 1,
				jobs: [linux, job('full (macOS-latest)', 'cancelled'), aggregate],
			}),
		).toBe(false);
	});

	test('a run whose jobs all succeeded, but for the one that aggregates them, is left as it is', () => {
		expect(
			needsRunnerRetry({ conclusion: 'failure', attempt: 1, jobs: [linux, aggregate] }),
		).toBe(false);
	});

	test('the job that aggregates them runs again when no runner took it', () => {
		expect(
			needsRunnerRetry({
				conclusion: 'failure',
				attempt: 1,
				jobs: [linux, job('full-ci-ok', 'cancelled', false)],
			}),
		).toBe(true);
	});

	test('a skipped job does not count', () => {
		expect(
			needsRunnerRetry({
				conclusion: 'failure',
				attempt: 1,
				jobs: [job('smoke', 'skipped', false), noRunner, aggregate],
			}),
		).toBe(true);
	});

	test('stops after the last retry', () => {
		const jobs = [linux, noRunner, aggregate];
		expect(
			needsRunnerRetry({ conclusion: 'failure', attempt: RUNNER_RETRIES, jobs }),
		).toBe(true);
		expect(
			needsRunnerRetry({ conclusion: 'failure', attempt: RUNNER_RETRIES + 1, jobs }),
		).toBe(false);
	});

	test.each(['success', 'cancelled', null])(
		'a run that ended in %s is left as it is',
		(conclusion) => {
			expect(
				needsRunnerRetry({ conclusion, attempt: 1, jobs: [linux, noRunner, aggregate] }),
			).toBe(false);
		},
	);
});
