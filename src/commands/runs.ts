import type { GitHub } from '../io/github.js';
import type { FinishedFullCi, NightlyRun } from '../nightly.js';

import { GitHubError } from '../io/github.js';

import { FULL_CI_WORKFLOW, NIGHTLY_WORKFLOW } from './context.js';

/**
 * Reads when the Nightly workflow was added to the repository, which
 * {@link isStale} counts from while the workflow has no successful run.
 * @param gh - The client
 * @returns The time, or undefined when the repository has no Nightly workflow
 * @example
 * isStale(await successfulNightlies(gh), new Date(), await nightlyAddedAt(gh));
 */
export async function nightlyAddedAt(gh: GitHub): Promise<Date | undefined> {
	try {
		const workflow = await gh.rest<{ created_at: string }>(
			'GET',
			`/repos/{repo}/actions/workflows/${NIGHTLY_WORKFLOW}`,
		);
		return new Date(workflow.created_at);
	} catch (error) {
		if (error instanceof GitHubError && error.status === 404) {
			return undefined;
		}
		throw error;
	}
}

/**
 * Reads the finished Nightly runs of a line: the Full CI runs started by
 * `workflow_dispatch` on the line's branch, newest first. A run that was
 * cancelled or skipped tells nothing about the code and is left out.
 * @param gh - The client
 * @param branch - The branch of the line
 * @returns The runs
 * @example
 * isBlocked(await nightlyRuns(gh, 'dev'));
 */
export async function nightlyRuns(gh: GitHub, branch: string): Promise<NightlyRun[]> {
	const response = await gh.rest<{
		workflow_runs: {
			head_sha: string;
			conclusion: string | null;
			updated_at: string;
		}[];
	}>(
		'GET',
		`/repos/{repo}/actions/workflows/${FULL_CI_WORKFLOW}/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&status=completed&per_page=20`,
	);
	return response.workflow_runs
		.filter((run) => run.conclusion === 'success' || run.conclusion === 'failure')
		.map((run) => ({
			sha: run.head_sha,
			conclusion: run.conclusion as NightlyRun['conclusion'],
			finishedAt: new Date(run.updated_at),
		}));
}

/**
 * Reads the newest successful runs of the Nightly workflow that were started
 * by its schedule or by hand. A run that the end of a Full CI started only
 * reports, so it does not show that the schedule works.
 * @param gh - The client
 * @returns The runs, newest first
 * @example
 * isStale(await successfulNightlies(gh), new Date());
 */
export async function successfulNightlies(
	gh: GitHub,
): Promise<Pick<NightlyRun, 'finishedAt'>[]> {
	const runs: { finishedAt: Date }[] = [];
	for (const event of ['schedule', 'workflow_dispatch']) {
		const response = await gh.rest<{ workflow_runs: { updated_at: string }[] }>(
			'GET',
			`/repos/{repo}/actions/workflows/${NIGHTLY_WORKFLOW}/runs?event=${event}&status=success&per_page=1`,
		);
		runs.push(
			...response.workflow_runs.map((run) => ({ finishedAt: new Date(run.updated_at) })),
		);
	}
	return runs.toSorted((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime());
}

/**
 * Starts the Full CI of a line, by `workflow_dispatch` on the line's branch.
 * @param gh - The client
 * @param branch - The branch of the line
 * @returns The id of the run
 * @example
 * const id = await startFullCi(gh, 'dev');
 */
export async function startFullCi(gh: GitHub, branch: string): Promise<number> {
	const run = await gh.rest<{ workflow_run_id: number }>(
		'POST',
		`/repos/{repo}/actions/workflows/${FULL_CI_WORKFLOW}/dispatches`,
		{ ref: branch, return_run_details: true },
	);
	return run.workflow_run_id;
}

/**
 * Reads the latest attempt of a Full CI run once it finished.
 * @param gh - The client
 * @param id - The id of the run
 * @returns The attempt, or `null` while it runs
 * @example
 * const run = await finishedFullCi(gh, id);
 */
export async function finishedFullCi(
	gh: GitHub,
	id: number,
): Promise<FinishedFullCi | null> {
	const run = await gh.rest<{
		status: string;
		conclusion: string | null;
		run_attempt: number;
	}>('GET', `/repos/{repo}/actions/runs/${id}`);
	if (run.status !== 'completed') {
		return null;
	}
	const jobs = await gh.paginate<{
		name: string;
		conclusion: string | null;
		runner_id: number | null;
		steps?: unknown[];
	}>(`/repos/{repo}/actions/runs/${id}/attempts/${run.run_attempt}/jobs`);
	return {
		conclusion: run.conclusion,
		attempt: run.run_attempt,
		jobs: jobs.map((job) => ({
			name: job.name,
			conclusion: job.conclusion,
			// A job that no runner took has the runner id 0 and no steps.
			started: Boolean(job.runner_id) || (job.steps ?? []).length > 0,
		})),
	};
}
