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
 * request that can already be merged ("is in clean status"). On a Release PR
 * that exists, this is not a failure of the run: the PR is ready, and a
 * person merges it. Any other error still fails the run.
 * @param error - What the GraphQL call threw
 * @returns Whether it is that refusal
 * @example
 * isCleanStatusRefusal(new Error('Pull request is in clean status')); // true
 * isCleanStatusRefusal(new Error('Resource not accessible')); // false
 */
export function isCleanStatusRefusal(error: unknown): boolean {
	return error instanceof Error && error.message.includes('is in clean status');
}
