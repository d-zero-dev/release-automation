import type { GitHub } from '../io/github.js';
import type { PullRequestState } from './pull-request.js';

import { canAutoMerge, isCleanStatusRefusal, isWorkflowRefusal } from '../auto-merge.js';

import {
	classifiedLines,
	github,
	localGit,
	requireEnv,
	summary,
	VERIFY_CHECK,
} from './context.js';
import { enableAutoMerge, isReleaseVerified, readPullRequest } from './pull-request.js';

/**
 * Lets a pull request that people approved merge by itself, as the Release
 * App (`RELEASE_APP_TOKEN`), when {@link canAutoMerge} allows it. Meant to run
 * after each approval. The workflow that an approval starts runs the code of
 * the pull request, so the number it hands over is not trusted: the approvals
 * and everything else come from the API.
 * @param options - The pull request
 * @param options.pr - Its number
 * @example
 * await autoMergeCommand({ pr: 42 });
 */
export async function autoMergeCommand(options: { readonly pr: number }): Promise<void> {
	const { lines, releaseApprovals } = classifiedLines(localGit(), new Date());
	const gh = github('RELEASE_APP_TOKEN');
	const pr = await readPullRequest(gh, options.pr);
	const release = pr.app === requireEnv('RELEASE_APP_SLUG');
	const result = canAutoMerge(
		{
			state: pr.state,
			draft: pr.draft,
			base: pr.base,
			enabled: pr.autoMerge,
			release,
			approvals: pr.approvedAt.length,
		},
		{
			branches: lines.flatMap(({ branch, publishBranch }) => [branch, publishBranch]),
			releaseApprovals,
		},
	);
	if (!result.ok) {
		await summary(`#${options.pr}: left alone (${result.reasons.join('; ')})`);
		return;
	}
	try {
		await summary(`#${options.pr}: ${await mergeWhenReady(gh, options.pr, pr, release)}`);
	} catch (error) {
		if (!isWorkflowRefusal(error)) {
			throw error;
		}
		await summary(
			`#${options.pr}: changes a workflow file, which the Release App may not merge; a person merges it`,
		);
	}
}

/**
 * Enables auto-merge, or merges a pull request that has nothing left to wait
 * for: GitHub enables auto-merge only while something keeps it from merging.
 * @param gh - The client
 * @param number - The number of the pull request
 * @param pr - The pull request
 * @param release - Whether it is a Release PR
 * @returns What was done
 */
async function mergeWhenReady(
	gh: GitHub,
	number: number,
	pr: PullRequestState,
	release: boolean,
): Promise<string> {
	try {
		await enableAutoMerge(gh, pr.id, pr.sha);
		return 'enabled auto-merge';
	} catch (error) {
		if (!isCleanStatusRefusal(error)) {
			throw error;
		}
	}
	// Without a rule that requires checks, a pull request is ready before its CI ran.
	const rules = await gh.paginate<{ type: string }>(
		`/repos/{repo}/rules/branches/${encodeURIComponent(pr.base)}`,
	);
	if (!rules.some(({ type }) => type === 'required_status_checks')) {
		return `not merged: no check is required on ${pr.base}; a person merges it`;
	}
	if (release && !(await isReleaseVerified(gh, pr.sha))) {
		return `not merged: ${VERIFY_CHECK} has not succeeded, and the release would not be published`;
	}
	await gh.rest('PUT', `/repos/{repo}/pulls/${number}/merge`, {
		merge_method: 'merge',
		sha: pr.sha,
	});
	return 'merged';
}
