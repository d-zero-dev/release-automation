/**
 * A finished Full CI run of the Nightly for one line.
 * @example
 * const run: NightlyRun = { sha: 'abc', conclusion: 'success', finishedAt: new Date() };
 */
export interface NightlyRun {
	/** The commit the run tested. */
	readonly sha: string;
	readonly conclusion: 'success' | 'failure';
	readonly finishedAt: Date;
}

/**
 * Decides whether the Nightly runs the Full CI of a line, or reuses the
 * last result: a success on the same commit is reused, a failure is tested
 * again, a new commit is always tested.
 * @param headSha - The head of the line's branch
 * @param runs - The finished runs of the line, newest first
 * @param force - Whether a person asked to run anyway
 * @returns `run` or `reuse`
 * @example
 * nightlyAction('abc', [{ sha: 'abc', conclusion: 'success', finishedAt: new Date() }], false); // 'reuse'
 */
export function nightlyAction(
	headSha: string,
	runs: readonly NightlyRun[],
	force: boolean,
): 'run' | 'reuse' {
	const last = runs[0];
	if (force || last === undefined) {
		return 'run';
	}
	return last.sha === headSha && last.conclusion === 'success' ? 'reuse' : 'run';
}

/**
 * Tells whether a line is blocked by its Nightly: the newest finished run
 * failed. Only a later success clears it, whether it ran on schedule or by
 * hand; the state of the Issue does not count.
 * @param runs - The finished runs of the line, newest first
 * @returns Whether new Release PRs of the line are stopped
 * @example
 * isBlocked([{ sha: 'abc', conclusion: 'failure', finishedAt: new Date() }]); // true
 */
export function isBlocked(runs: readonly NightlyRun[]): boolean {
	return runs[0]?.conclusion === 'failure';
}

/** The job of the Full CI that fails whenever another job does. */
export const FULL_CI_OK_JOB = 'full-ci-ok';

/** How many times the Nightly runs the jobs again that no runner took. */
export const RUNNER_RETRIES = 3;

/**
 * A job of a finished Full CI run.
 * @example
 * const job: FullCiJob = { name: 'full (macOS-latest)', conclusion: 'cancelled', started: false };
 */
export interface FullCiJob {
	readonly name: string;
	readonly conclusion: string | null;
	/** Whether a runner took the job. */
	readonly started: boolean;
}

/**
 * A finished attempt of a Full CI run.
 * @example
 * const run: FinishedFullCi = { conclusion: 'success', attempt: 1, jobs: [] };
 */
export interface FinishedFullCi {
	readonly conclusion: string | null;
	/** Which attempt of the run it is, starting at 1. */
	readonly attempt: number;
	readonly jobs: readonly FullCiJob[];
}

/**
 * Tells whether the Nightly runs the failed jobs of a Full CI run again
 * (rule 33). It does when the run failed only because no runner took some of
 * its jobs: GitHub cancels a job that it finds no runner for, which says
 * nothing about the code but would stop the Release PRs of the line. A run in
 * which another job failed stands, since it would fail again, and so does one
 * that still finds no runner after {@link RUNNER_RETRIES} retries.
 * @param run - The finished attempt
 * @returns Whether to run its failed jobs again
 * @example
 * const jobs = [{ name: 'full (macOS-latest)', conclusion: 'cancelled', started: false }];
 * needsRunnerRetry({ conclusion: 'failure', attempt: 1, jobs }); // true
 */
export function needsRunnerRetry(run: FinishedFullCi): boolean {
	if (run.conclusion !== 'failure' || run.attempt > RUNNER_RETRIES) {
		return false;
	}
	const failed = run.jobs.filter(
		({ name, conclusion, started }) =>
			conclusion !== 'success' &&
			conclusion !== 'skipped' &&
			// It ran, and failed because of the others.
			!(name === FULL_CI_OK_JOB && started),
	);
	return (
		failed.length > 0 &&
		failed.every(({ conclusion, started }) => conclusion === 'cancelled' && !started)
	);
}

/** How long without a successful run of the Nightly workflow before it counts as stopped. */
export const NIGHTLY_STALE_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Tells whether the Nightly stopped (rule 35): GitHub disables the schedule
 * of a public repository after 60 days without activity, or the workflow fails
 * before it starts the Full CI. Either would leave the gate on stale results.
 * The runs are those of the Nightly workflow itself, not of the Full CI, which
 * it does not start while the last success is on the head of the line. The
 * time counts from the newest successful run; when there is none, from when
 * the workflow was added, so a Nightly set up a moment ago is not taken as
 * stopped while one that never ran is.
 * @param runs - The successful runs of the Nightly workflow, newest first
 * @param now - The current time
 * @param since - When the Nightly workflow was added; without it, a Nightly with no run counts as stopped
 * @returns Whether more than {@link NIGHTLY_STALE_MS} passed since the newest run, or since `since` when there is no run
 * @example
 * isStale([], new Date('2026-11-27T12:00:00Z'), new Date('2026-11-27T00:00:00Z')); // false
 */
export function isStale(
	runs: readonly Pick<NightlyRun, 'finishedAt'>[],
	now: Date,
	since?: Date,
): boolean {
	const from = runs[0]?.finishedAt ?? since;
	return from === undefined || now.getTime() - from.getTime() > NIGHTLY_STALE_MS;
}

/**
 * The marker that identifies the `release-blocker` Issue of a line.
 * @param branch - The branch of the line
 * @returns An HTML comment placed at the top of the Issue body
 * @example
 * blockerMarker('v3'); // '<!-- release-blocker:v3 -->'
 */
export function blockerMarker(branch: string): string {
	return `<!-- release-blocker:${branch} -->`;
}
