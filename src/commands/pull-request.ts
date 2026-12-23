import type { GitHub } from '../io/github.js';

import { VERIFY_CHECK } from './context.js';

/**
 * A pull request, with what decides whether it merges by itself.
 * @example
 * const { approvedAt } = await readPullRequest(gh, 42);
 */
export interface PullRequestState {
	/** The GraphQL id. */
	readonly id: string;
	/** `OPEN`, `CLOSED` or `MERGED`. */
	readonly state: string;
	readonly draft: boolean;
	/** The branch it merges into. */
	readonly base: string;
	/** The commit at its head. */
	readonly sha: string;
	/** The slug of the App that opened it; `null` when a person did. */
	readonly app: string | null;
	/** Whether auto-merge is enabled, or the pull request is in the merge queue. */
	readonly autoMerge: boolean;
	/**
	 * When each approval was given that still stands and that a person who can
	 * write to the repository gave. On a public repository anyone can approve,
	 * and GitHub does not count those approvals either.
	 */
	readonly approvedAt: readonly Date[];
}

const PULL_REQUEST = `query($owner: String!, $name: String!, $number: Int!) {
	repository(owner: $owner, name: $name) {
		pullRequest(number: $number) {
			id
			state
			isDraft
			isInMergeQueue
			baseRefName
			headRefOid
			author { __typename login }
			autoMergeRequest { enabledAt }
			latestOpinionatedReviews(first: 100, writersOnly: true) {
				nodes { state submittedAt author { __typename } }
			}
		}
	}
}`;

/**
 * Reads a pull request.
 * @param gh - The client
 * @param number - The number of the pull request
 * @returns Its state
 * @example
 * await readPullRequest(gh, 42);
 */
export async function readPullRequest(
	gh: GitHub,
	number: number,
): Promise<PullRequestState> {
	const [owner, name] = gh.repository.split('/');
	const { repository } = await gh.graphql<{
		repository: {
			pullRequest: {
				id: string;
				state: string;
				isDraft: boolean;
				isInMergeQueue: boolean;
				baseRefName: string;
				headRefOid: string;
				author: { __typename: string; login: string } | null;
				autoMergeRequest: object | null;
				latestOpinionatedReviews: {
					nodes: {
						state: string;
						submittedAt: string;
						author: { __typename: string } | null;
					}[];
				};
			};
		};
	}>(PULL_REQUEST, { owner, name, number });
	const pr = repository.pullRequest;
	return {
		id: pr.id,
		state: pr.state,
		draft: pr.isDraft,
		base: pr.baseRefName,
		sha: pr.headRefOid,
		app: pr.author?.__typename === 'Bot' ? pr.author.login : null,
		autoMerge: pr.autoMergeRequest !== null || pr.isInMergeQueue,
		approvedAt: pr.latestOpinionatedReviews.nodes
			.filter(
				({ state, author }) => state === 'APPROVED' && author?.__typename === 'User',
			)
			.map(({ submittedAt }) => new Date(submittedAt)),
	};
}

/**
 * Enables auto-merge (merge commit) on a pull request. On a branch with a
 * merge queue, GitHub adds a pull request that is ready to the queue instead.
 * @param gh - The client
 * @param id - The GraphQL id of the pull request
 * @param sha - The commit its approvals were read for; GitHub refuses when another one is at its head by now
 * @example
 * const { id, sha } = await readPullRequest(gh, 42);
 * await enableAutoMerge(gh, id, sha);
 */
export async function enableAutoMerge(
	gh: GitHub,
	id: string,
	sha?: string,
): Promise<void> {
	await gh.graphql(
		'mutation($id: ID!, $sha: GitObjectID) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: MERGE, expectedHeadOid: $sha }) { clientMutationId } }',
		{ id, sha },
	);
}

/**
 * Disables auto-merge on a pull request.
 * @param gh - The client
 * @param id - The GraphQL id of the pull request
 * @example
 * await disableAutoMerge(gh, (await readPullRequest(gh, 42)).id);
 */
export async function disableAutoMerge(gh: GitHub, id: string): Promise<void> {
	await gh.graphql(
		'mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }',
		{ id },
	);
}

/**
 * Tells whether a Release PR passed the check that the automation generated
 * it. Only `main` requires that check, and the publish refuses a release
 * without it, after the merge.
 * @param gh - The client
 * @param sha - The commit at the head of the Release PR
 * @returns Whether the check succeeded
 * @example
 * await isReleaseVerified(gh, pr.head.sha);
 */
export async function isReleaseVerified(gh: GitHub, sha: string): Promise<boolean> {
	const checks = await gh.rest<{ check_runs: { conclusion: string | null }[] }>(
		'GET',
		`/repos/{repo}/commits/${sha}/check-runs?check_name=${VERIFY_CHECK}`,
	);
	return checks.check_runs.some(({ conclusion }) => conclusion === 'success');
}
