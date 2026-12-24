import type { ClassifiedLine } from '../classify.js';
import type { IssueDraft } from '../issue-body.js';
import type { GitHub } from '../io/github.js';
import type { LocalGit } from '../io/git.js';
import type { ReleaseApprovals } from '../types.js';

import { classify } from '../classify.js';
import { issuesToRewrite } from '../issue-body.js';
import { createGit } from '../io/git.js';
import { createGitHub } from '../io/github.js';
import { readFacts } from '../io/repo.js';

/** The label of Release PRs. */
export const RELEASE_LABEL = 'release';

/** The label of a Release PR closed because a successor replaced it. */
export const REPLACED_LABEL = 'release-replaced';

/** The label of the Issues that stop Release PRs of a line. */
export const BLOCKER_LABEL = 'release-blocker';

/** The name of the check that verifies a Release PR. */
export const VERIFY_CHECK = 'release-pr-verified';

/** The file name of the Full CI workflow the Nightly dispatches. */
export const FULL_CI_WORKFLOW = 'full-ci.yml';

/** The file name of the Nightly workflow, whose schedule starts the Full CI of each line. */
export const NIGHTLY_WORKFLOW = 'nightly.yml';

/**
 * Reads an environment variable that must be set.
 * @param name - The variable
 * @returns Its value
 * @throws {Error} When it is not set
 * @example
 * requireEnv('GITHUB_REPOSITORY');
 */
export function requireEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === '') {
		throw new Error(`${name} is not set`);
	}
	return value;
}

/**
 * Git access for the working directory.
 * @returns The access
 * @example
 * const git = localGit();
 */
export function localGit(): LocalGit {
	return createGit(process.cwd());
}

/**
 * A GitHub client authenticated with the token in an environment variable.
 * @param tokenVariable - The variable that holds the token
 * @returns The client for `GITHUB_REPOSITORY`
 * @example
 * const gh = github('RELEASE_APP_TOKEN');
 */
export function github(tokenVariable: string): GitHub {
	return createGitHub({
		token: requireEnv(tokenVariable),
		repository: requireEnv('GITHUB_REPOSITORY'),
	});
}

/**
 * Classifies the repository and refuses to go on while it has errors.
 * @param git - Git access
 * @param now - The current time
 * @param rev - The revision the definition is read from; `origin/dev` by default
 * @returns The lines, whether there is more than one code owner, and how many people approve a Release PR
 * @throws {Error} When the classification has errors
 * @example
 * const { lines } = classifiedLines(git, new Date());
 */
export function classifiedLines(
	git: LocalGit,
	now: Date,
	rev?: string,
): {
	lines: readonly ClassifiedLine[];
	collaborative: boolean;
	releaseApprovals: ReleaseApprovals;
} {
	const result = classify(readFacts(git, now, rev));
	if (result.errors.length > 0) {
		throw new Error(
			`The repository does not follow the rules yet:\n${result.errors.map((e) => `- ${e.message}`).join('\n')}`,
		);
	}
	return {
		lines: result.lines,
		collaborative: result.review?.mode === 'collaborative',
		releaseApprovals: result.review?.releaseApprovals ?? 0,
	};
}

/**
 * An Issue as the API returns it.
 * @example
 * const issue: Issue = { number: 1, body: '', state: 'open', labels: [] };
 */
export interface Issue {
	readonly number: number;
	readonly body: string | null;
	readonly state: string;
	readonly labels: readonly { readonly name: string }[];
	readonly pull_request?: unknown;
}

/**
 * Finds the open Issues whose body holds a marker.
 * @param gh - The client
 * @param marker - The marker
 * @returns The Issues
 * @example
 * await openIssuesWith(gh, '<!-- release-blocker:dev -->');
 */
export async function openIssuesWith(gh: GitHub, marker: string): Promise<Issue[]> {
	return issuesWith(gh, marker, 'open');
}

/**
 * @param gh - The client
 * @param marker - The marker
 * @param state - The state of the Issues
 * @returns The Issues whose body holds the marker
 */
async function issuesWith(
	gh: GitHub,
	marker: string,
	state: 'open' | 'all',
): Promise<Issue[]> {
	const issues = await gh.paginate<Issue>(`/repos/{repo}/issues?state=${state}`);
	return issues.filter(
		(issue) => issue.pull_request === undefined && (issue.body ?? '').includes(marker),
	);
}

/**
 * Opens an Issue unless one with the same marker is open.
 * @param gh - The client
 * @param issue - The Issue
 * @param issue.marker - The marker the body starts with
 * @param issue.title - The title
 * @param issue.body - The body
 * @param labels - Labels to add
 * @returns Whether an Issue was opened
 * @example
 * await ensureIssue(gh, eolIssue, []);
 */
export async function ensureIssue(
	gh: GitHub,
	issue: IssueDraft,
	labels: readonly string[],
): Promise<boolean> {
	const open = await openIssuesWith(gh, issue.marker);
	if (open.length > 0) {
		return false;
	}
	await gh.rest('POST', '/repos/{repo}/issues', {
		title: issue.title,
		body: issue.body,
		labels,
	});
	return true;
}

/**
 * Opens an Issue unless there is one with the same marker, open or closed. For
 * Issues that report an event, unlike {@link ensureIssue}, whose Issues report
 * a state that may come back after one was closed.
 * @param gh - The client
 * @param issue - The Issue
 * @returns Whether an Issue was opened
 * @example
 * await ensureIssueOnce(gh, rotationIssue(...));
 */
export async function ensureIssueOnce(gh: GitHub, issue: IssueDraft): Promise<boolean> {
	const known = await issuesWith(gh, issue.marker, 'all');
	if (known.length > 0) {
		return false;
	}
	await gh.rest('POST', '/repos/{repo}/issues', {
		title: issue.title,
		body: issue.body,
	});
	return true;
}

/**
 * Opens an Issue, or rewrites the body of the open Issues with the same
 * marker when it differs and comments on them. For Issues that report the
 * latest state, unlike {@link ensureIssue}, which keeps the first report.
 * The comment is there because editing a body notifies no one. The title and
 * the labels of an open Issue are left as they are.
 * @param gh - The client
 * @param issue - The Issue
 * @param comment - The comment left on each rewritten Issue
 * @example
 * await upsertIssue(gh, auditIssue('dev', findings), 'The audit of `dev` changed.');
 */
export async function upsertIssue(
	gh: GitHub,
	issue: IssueDraft,
	comment: string,
): Promise<void> {
	const open = await openIssuesWith(gh, issue.marker);
	if (open.length === 0) {
		await gh.rest('POST', '/repos/{repo}/issues', {
			title: issue.title,
			body: issue.body,
		});
		return;
	}
	for (const number of issuesToRewrite(open, issue.body)) {
		await gh.rest('PATCH', `/repos/{repo}/issues/${number}`, { body: issue.body });
		await gh.rest('POST', `/repos/{repo}/issues/${number}/comments`, { body: comment });
	}
}

/**
 * Closes the open Issues with a marker.
 * @param gh - The client
 * @param marker - The marker
 * @param comment - The comment left on each
 * @returns The number of Issues closed
 * @example
 * await closeIssuesWith(gh, blockerMarker('dev'), 'The Nightly passed again.');
 */
export async function closeIssuesWith(
	gh: GitHub,
	marker: string,
	comment: string,
): Promise<number> {
	const issues = await openIssuesWith(gh, marker);
	for (const issue of issues) {
		await gh.rest('POST', `/repos/{repo}/issues/${issue.number}/comments`, {
			body: comment,
		});
		await gh.rest('PATCH', `/repos/{repo}/issues/${issue.number}`, { state: 'closed' });
	}
	return issues.length;
}

/**
 * Writes a line to the job summary when running in GitHub Actions, and to
 * standard output always.
 * @param text - The text
 * @example
 * summary('dev: Release PR opened');
 */
export async function summary(text: string): Promise<void> {
	// oxlint-disable-next-line no-console -- the CLI reports to its caller
	console.log(text);
	const file = process.env['GITHUB_STEP_SUMMARY'];
	if (file) {
		const { appendFile } = await import('node:fs/promises');
		await appendFile(file, `${text}\n`);
	}
}
