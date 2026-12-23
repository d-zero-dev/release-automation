import type { ClassifiedLine } from '../classify.js';
import type { GitHub } from '../io/github.js';
import type { LocalGit } from '../io/git.js';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { GitHubError } from '../io/github.js';

import { classifiedLines, github, localGit } from './context.js';
import { nightlyDispatchCommand, watchFullCi } from './nightly.js';
import { finishedFullCi, startFullCi, successfulNightlies } from './runs.js';

vi.mock('./context.js', async (importOriginal) => ({
	...(await importOriginal<object>()),
	classifiedLines: vi.fn(),
	github: vi.fn(),
	localGit: vi.fn(),
}));

beforeEach(() => {
	vi.stubEnv('GITHUB_STEP_SUMMARY', '');
	vi.spyOn(console, 'log').mockImplementation(() => {});
});

const LINUX = {
	name: 'full (ubuntu-latest)',
	conclusion: 'success',
	runner_id: 7,
	steps: [{}, {}],
};
const NO_RUNNER = {
	name: 'full (macOS-latest)',
	conclusion: 'cancelled',
	runner_id: 0,
	steps: [],
};
const AGGREGATE = {
	name: 'full-ci-ok',
	conclusion: 'failure',
	runner_id: 8,
	steps: [{}],
};

/** What the API answers to one look at a run. */
type Answer =
	| {
			readonly status: string;
			readonly conclusion: string | null;
			readonly run_attempt: number;
	  }
	| Error;

const failed = (attempt: number): Answer => ({
	status: 'completed',
	conclusion: 'failure',
	run_attempt: attempt,
});
const running = (attempt: number): Answer => ({
	status: 'in_progress',
	conclusion: null,
	run_attempt: attempt,
});
const passed = (attempt: number): Answer => ({
	status: 'completed',
	conclusion: 'success',
	run_attempt: attempt,
});

/**
 * @param answers - The state of the run at each look; the last one stays
 * @param options - What differs from a run that only lacks a runner
 * @param options.jobs - The jobs of every attempt
 * @param options.failedPosts - How many of the first requests for a retry are answered with an error
 * @returns A fake client, and the calls it took
 */
function fakeRun(
	answers: readonly Answer[],
	options: { readonly jobs?: readonly object[]; readonly failedPosts?: number } = {},
) {
	const calls: string[] = [];
	const reruns = () => calls.filter((call) => call.startsWith('POST'));
	let look = 0;
	const gh = {
		rest: (method: string, path: string) => {
			calls.push(`${method} ${path}`);
			if (method === 'POST') {
				return reruns().length > (options.failedPosts ?? 0)
					? Promise.resolve({})
					: Promise.reject(new GitHubError(502, 'Server Error'));
			}
			const answer = answers[Math.min(look++, answers.length - 1)];
			return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
		},
		paginate: () => Promise.resolve(options.jobs ?? [LINUX, NO_RUNNER, AGGREGATE]),
	} as unknown as GitHub;
	return { gh, calls, reruns };
}

/** Does not wait. */
const noWait = () => Promise.resolve();
const RERUN = 'POST /repos/{repo}/actions/runs/1/rerun-failed-jobs';

describe('watchFullCi', () => {
	test('runs the jobs again that no runner took, and ends with the run', async () => {
		const { gh, calls, reruns } = fakeRun([
			running(1),
			failed(1),
			running(2),
			failed(2),
			running(3),
			passed(3),
		]);
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([RERUN, RERUN]);
		expect(calls).toHaveLength(8);
	});

	test('an attempt that is still shown after its retry is not run again', async () => {
		const { gh, reruns } = fakeRun([failed(1), failed(1), running(2), passed(2)]);
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([RERUN]);
	});

	test('gives up when the last retry finds no runner either', async () => {
		const { gh, reruns } = fakeRun([failed(1), failed(2), failed(3), failed(4)]);
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([RERUN, RERUN, RERUN]);
	});

	test('a failure of a job that ran ends the wait', async () => {
		const { gh, reruns } = fakeRun([failed(1)], {
			jobs: [{ ...LINUX, conclusion: 'failure' }, NO_RUNNER, AGGREGATE],
		});
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([]);
	});

	test('goes on after an error of the API', async () => {
		const { gh } = fakeRun([new GitHubError(502, 'Server Error'), passed(1)]);
		await expect(watchFullCi(gh, 'dev', 1, noWait)).resolves.toBeUndefined();
	});

	test('asks for a retry again that GitHub answered with an error', async () => {
		const { gh, reruns } = fakeRun([failed(1), failed(1), running(2), passed(2)], {
			failedPosts: 1,
		});
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([RERUN, RERUN]);
	});

	test('does not ask again for a retry that started in spite of the error', async () => {
		const { gh, reruns } = fakeRun([failed(1), running(2), passed(2)], {
			failedPosts: 1,
		});
		await watchFullCi(gh, 'dev', 1, noWait);
		expect(reruns()).toEqual([RERUN]);
	});

	test('fails when the API keeps failing', async () => {
		const { gh } = fakeRun([new GitHubError(403, 'Resource not accessible')]);
		await expect(watchFullCi(gh, 'dev', 1, noWait)).rejects.toThrow('not accessible');
	});

	test('stops waiting for a run that does not end, before the job of the Nightly is stopped', async () => {
		const { gh, reruns } = fakeRun([running(1)]);
		let waited = 0;
		await watchFullCi(gh, 'dev', 1, (ms) => {
			waited += ms;
			return Promise.resolve();
		});
		expect(waited).toBe(5 * 60 * 60 * 1000);
		expect(reruns()).toEqual([]);
	});
});

describe('nightlyDispatchCommand', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test('a line that cannot be started does not keep the others from being waited for', async () => {
		const waitedFor: string[] = [];
		vi.mocked(classifiedLines).mockReturnValue({
			lines: [{ branch: 'v6' }, { branch: 'dev' }] as ClassifiedLine[],
			collaborative: false,
			releaseApprovals: 0,
		});
		vi.mocked(localGit).mockReturnValue({ sha: () => 'abc' } as unknown as LocalGit);
		vi.mocked(github).mockReturnValue({
			rest: (method: string, path: string, body?: { ref: string }) => {
				if (method === 'POST') {
					return body?.ref === 'v6'
						? Promise.reject(new GitHubError(422, 'no workflow_dispatch trigger'))
						: Promise.resolve({ workflow_run_id: 7 });
				}
				if (path.includes('/workflows/')) {
					return Promise.resolve({ workflow_runs: [] });
				}
				waitedFor.push(path);
				return Promise.resolve(passed(1));
			},
			paginate: () => Promise.resolve([LINUX]),
		} as unknown as GitHub);
		const command = expect(
			nightlyDispatchCommand({ force: false, wait: true }),
		).rejects.toThrow('v6: GitHub API 422: no workflow_dispatch trigger');
		await vi.runAllTimersAsync();
		await command;
		expect(waitedFor).toEqual(['/repos/{repo}/actions/runs/7']);
	});
});

describe('the runs of the Nightly', () => {
	test('a run is started on the branch of its line, and gives its id', async () => {
		const rest = vi.fn().mockResolvedValue({ workflow_run_id: 42 });
		await expect(startFullCi({ rest } as unknown as GitHub, 'v3')).resolves.toBe(42);
		expect(rest).toHaveBeenCalledWith(
			'POST',
			'/repos/{repo}/actions/workflows/full-ci.yml/dispatches',
			{ ref: 'v3', return_run_details: true },
		);
	});

	test('a run is read once it finished, with the jobs of its latest attempt', async () => {
		await expect(finishedFullCi(fakeRun([running(1)]).gh, 1)).resolves.toBeNull();
		await expect(finishedFullCi(fakeRun([failed(2)]).gh, 1)).resolves.toEqual({
			conclusion: 'failure',
			attempt: 2,
			jobs: [
				{ name: 'full (ubuntu-latest)', conclusion: 'success', started: true },
				{ name: 'full (macOS-latest)', conclusion: 'cancelled', started: false },
				{ name: 'full-ci-ok', conclusion: 'failure', started: true },
			],
		});
	});

	test('the Nightly works while a run that its schedule or a person started succeeds', async () => {
		const updatedAt: Record<string, string> = {
			schedule: '2026-11-24T00:00:00Z',
			workflow_dispatch: '2026-11-25T00:00:00Z',
		};
		const gh = {
			rest: (_method: string, path: string) => {
				expect(path).toContain('&status=success&');
				const event = /[?&]event=([^&]+)/.exec(path)?.[1] ?? '';
				return Promise.resolve({
					workflow_runs:
						updatedAt[event] === undefined ? [] : [{ updated_at: updatedAt[event] }],
				});
			},
		} as unknown as GitHub;
		await expect(successfulNightlies(gh)).resolves.toEqual([
			{ finishedAt: new Date('2026-11-25T00:00:00Z') },
			{ finishedAt: new Date('2026-11-24T00:00:00Z') },
		]);
		delete updatedAt['workflow_dispatch'];
		await expect(successfulNightlies(gh)).resolves.toEqual([
			{ finishedAt: new Date('2026-11-24T00:00:00Z') },
		]);
	});
});
