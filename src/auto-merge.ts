import type { CheckResult } from './pr-checks.js';
import type { ReleaseApprovals } from './types.js';

/**
 * What {@link canAutoMerge} reads about a pull request.
 * @example
 * const pr: ApprovedPr = {
 * 	state: 'OPEN',
 * 	draft: false,
 * 	base: 'dev',
 * 	enabled: false,
 * 	release: false,
 * 	approvals: 1,
 * };
 */
export interface ApprovedPr {
	/** `OPEN`, `CLOSED` or `MERGED`. */
	readonly state: string;
	readonly draft: boolean;
	/** The branch it merges into. */
	readonly base: string;
	/** Whether auto-merge is enabled, or the pull request is in the merge queue. */
	readonly enabled: boolean;
	/** Whether the Release App opened it, which makes it a Release PR. */
	readonly release: boolean;
	/** How many people who can write to the repository approve it. */
	readonly approvals: number;
}

/**
 * Tells whether a pull request that people approved merges by itself from now
 * on (rules 14 and 21): one approval is enough, and a Release PR takes the
 * number that `classify` derives from the code owners. The Approve App does
 * not count, so an update that Renovate does not merge by itself waits for a
 * person. Only pull requests into the branch of a line, or the branch it is
 * published from, are considered.
 * @param pr - The pull request
 * @param rules - What the repository asks for
 * @param rules.branches - The branches of the lines and those they are published from
 * @param rules.releaseApprovals - How many people approve a Release PR; 0 when the maintainer merges it by hand
 * @returns Whether to enable auto-merge, and why not
 * @example
 * canAutoMerge(pr, { branches: ['dev', 'main'], releaseApprovals: 2 }).ok; // true
 */
export function canAutoMerge(
	pr: ApprovedPr,
	rules: {
		readonly branches: readonly string[];
		readonly releaseApprovals: ReleaseApprovals;
	},
): CheckResult {
	const reasons: string[] = [];
	if (pr.state !== 'OPEN') {
		reasons.push('not open');
	}
	if (pr.draft) {
		reasons.push('a draft');
	}
	if (pr.enabled) {
		reasons.push('auto-merge is already enabled');
	}
	if (!rules.branches.includes(pr.base)) {
		reasons.push(`merges into ${pr.base}, which is not the branch of a line`);
	}
	const needed = pr.release ? rules.releaseApprovals : 1;
	if (needed === 0) {
		reasons.push('a solo maintainer merges a Release PR by hand');
	} else if (pr.approvals < needed) {
		reasons.push(`${pr.approvals} of ${needed} approvals`);
	}
	return { ok: reasons.length === 0, reasons };
}

/**
 * Decides whether auto-merge has to be enabled on a Release PR that already
 * exists. In a collaborative repository a Release PR merges by itself once it
 * has its approval and Full CI (rule 21), so every open Release PR needs
 * auto-merge. It is enabled when the PR is opened, but that can fail: GitHub
 * refuses it while the PR can already be merged, which is the case on a
 * `main` that has no ruleset yet. The PR then stays without auto-merge, and
 * the runs that follow find it up to date and do nothing. Enabling it again
 * on every run fixes that. A solo maintainer merges by hand, so nothing is
 * enabled.
 * @param input - What the pull request shows
 * @param input.collaborative - Whether the repository has more than one code owner
 * @param input.state - The state of the pull request (`open`, `closed`)
 * @param input.autoMerge - The `auto_merge` of the pull request: `null` while it is not enabled
 * @returns Whether to enable auto-merge
 * @example
 * needsAutoMerge({ collaborative: true, state: 'open', autoMerge: null }); // true
 * needsAutoMerge({ collaborative: true, state: 'open', autoMerge: {} }); // false
 * needsAutoMerge({ collaborative: false, state: 'open', autoMerge: null }); // false
 */
export function needsAutoMerge(input: {
	readonly collaborative: boolean;
	readonly state: string;
	readonly autoMerge: object | null;
}): boolean {
	return input.collaborative && input.state === 'open' && input.autoMerge === null;
}

/**
 * Recognizes the refusal GitHub gives to enabling auto-merge on a pull
 * request that can already be merged ("is in clean status", or "is in unstable
 * status" while a check that is not required did not pass). This is not a
 * failure of the run: the PR is ready. Any other error still fails the run.
 * @param error - What the GraphQL call threw
 * @returns Whether it is that refusal
 * @example
 * isCleanStatusRefusal(new Error('Pull request is in clean status')); // true
 * isCleanStatusRefusal(new Error('Resource not accessible')); // false
 */
export function isCleanStatusRefusal(error: unknown): boolean {
	return error instanceof Error && /is in (?:clean|unstable) status/.test(error.message);
}

/**
 * Recognizes the refusal GitHub gives to an App without the `workflows`
 * permission when it enables auto-merge on, or merges, a pull request that
 * changes a file in `.github/workflows/`. A person merges such a pull request.
 * GitHub lets the App merge a Release PR, whose workflow files another branch
 * of the repository has already.
 * @param error - What the call threw
 * @returns Whether it is that refusal
 * @example
 * isWorkflowRefusal(new Error('refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission')); // true
 */
export function isWorkflowRefusal(error: unknown): boolean {
	return (
		error instanceof Error &&
		error.message.includes('refusing to allow a GitHub App to create or update workflow')
	);
}
