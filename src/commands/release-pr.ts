import type { ClassifiedLine } from '../classify.js';
import type { GitHub } from '../io/github.js';
import type { LocalGit } from '../io/git.js';
import type { Promotion } from '../next-version.js';
import type { OpenReleasePr } from '../release-pr-decision.js';
import type { PublishMode } from '../types.js';

import {
	isCleanStatusRefusal,
	mustStopAutoMerge,
	needsAutoMerge,
	waitsForApprovals,
} from '../auto-merge.js';
import { baselineTag } from '../baseline-tag.js';
import { runShell } from '../io/exec.js';
import { fetchPackument } from '../io/npm.js';
import { publicPackages, publishModeAt, readLinesFile, versionAt } from '../io/repo.js';
import { PACKAGE_VERSION } from '../io/version.js';
import { mergedInTags } from '../merged-in-tags.js';
import { isBlocked, isStale } from '../nightly.js';
import { isPublishLeftOver } from '../publish-left-over.js';
import { decideReleasePr, promotionFor } from '../release-pr-decision.js';
import { releaseContent } from '../release-content.js';
import { CURRENT_BRANCH, DEFAULT_SECURITY_BATCH_MINUTES } from '../types.js';

import {
	classifiedLines,
	ensureIssue,
	github,
	localGit,
	RELEASE_LABEL,
	REPLACED_LABEL,
	requireEnv,
	summary,
} from './context.js';
import { generateRelease } from './generate.js';
import { disableAutoMerge, enableAutoMerge, readPullRequest } from './pull-request.js';
import { nightlyAddedAt, nightlyRuns, successfulNightlies } from './runs.js';

/** The label of a pull request that fixes a vulnerability. */
export const SECURITY_LABEL = 'security';

interface PullRequest {
	readonly number: number;
	readonly node_id: string;
	readonly body: string | null;
	readonly state: string;
	readonly merged_at: string | null;
	/** `null` while auto-merge is not enabled. */
	readonly auto_merge: object | null;
	readonly labels: readonly { readonly name: string }[];
	readonly base: { readonly ref: string; readonly repo: { readonly id: number } };
	readonly head: {
		readonly ref: string;
		readonly sha: string;
		/** `null` when the fork it comes from is gone. */
		readonly repo: { readonly id: number } | null;
	};
}

/**
 * The markers a Release PR body carries.
 * @param branch - The line branch
 * @returns The marker of the line
 * @example
 * lineMarker('dev'); // '<!-- release-automation:line:dev -->'
 */
export function lineMarker(branch: string): string {
	return `<!-- release-automation:line:${branch} -->`;
}

/**
 * Reads a value marker from a Release PR body.
 * @param body - The body
 * @param name - The marker name (`fingerprint`, `generator`, `promote`)
 * @returns The value, or `null`
 * @example
 * markerValue('<!-- release-automation:promote:rc -->', 'promote'); // 'rc'
 */
export function markerValue(body: string | null, name: string): string | null {
	return (
		new RegExp(`<!-- release-automation:${name}:([^ ]+) -->`).exec(body ?? '')?.[1] ??
		null
	);
}

/**
 * The branch a line's Release PR is pushed to.
 * @param branch - The line branch
 * @returns The head branch
 * @example
 * releaseBranch('dev'); // 'release/dev'
 */
export function releaseBranch(branch: string): string {
	return `release/${branch}`;
}

/**
 * The open Release PRs of the lines that have no label. A run opens a Release PR
 * and labels it with two requests, so one that ends in between, or gets no answer
 * to the first, leaves the PR without the label. The next runs would then not
 * find it, and fail to open another one of the same branch.
 * @param prs - The pull requests of the repository
 * @param lines - The lines
 * @returns Those to label
 * @example
 * withoutReleaseLabel(prs, lines).map(({ number }) => number); // [12]
 */
export function withoutReleaseLabel<
	T extends Pick<PullRequest, 'state' | 'body' | 'labels' | 'base' | 'head'>,
>(
	prs: readonly T[],
	lines: readonly Pick<ClassifiedLine, 'branch' | 'publishBranch'>[],
): T[] {
	return prs.filter(
		(pr) =>
			pr.state === 'open' &&
			// Anyone can open a pull request from a fork, with any body.
			pr.head.repo?.id === pr.base.repo.id &&
			!pr.labels.some(({ name }) => name === RELEASE_LABEL) &&
			lines.some(
				({ branch, publishBranch }) =>
					pr.head.ref === releaseBranch(branch) &&
					pr.base.ref === publishBranch &&
					(pr.body ?? '').includes(lineMarker(branch)),
			),
	);
}

/**
 * The revision of the last release of a line: `main` for the current line,
 * the tag of the version on the line's branch for the others (see
 * {@link baselineTag} for the first release of a line, which has no such tag).
 * A Lerna independent repository has one line, so it compares against its
 * publish branch whatever the role.
 * @param git - Git access
 * @param line - The line
 * @param mode - The publishing mode
 * @returns The revision
 * @throws {Error} When a non-current line states no version, or has no tag to compare against
 * @example
 * baselineOf(git, currentLine, 'lerna-fixed'); // 'origin/main'
 * baselineOf(git, nextLine, 'lerna-fixed'); // 'v5.4.2' before the first release of the line
 */
export function baselineOf(
	git: LocalGit,
	line: ClassifiedLine,
	mode: PublishMode,
): string {
	if (line.role === 'current' || mode === 'lerna-independent') {
		return `origin/${line.publishBranch}`;
	}
	const rev = `origin/${line.branch}`;
	const version = versionAt(git, rev);
	if (version === null) {
		throw new Error(`${line.branch} states no version`);
	}
	return baselineTag({
		version,
		tags: git.tags(rev),
		nearestTag: git.nearestTag(rev),
	});
}

/**
 * Runs the Release PR decision for every line, or one, and acts on it with
 * the Release App's token (`RELEASE_APP_TOKEN`). The checkout must hold every
 * branch and tag.
 * @param options - What to run
 * @param options.line - Only this line branch
 * @param options.manual - Whether a person started the run
 * @param options.promote - The stage a person asked for
 * @param options.dryRun - Decide and report without writing
 * @example
 * await releasePrCommand({ manual: false, promote: null, dryRun: false });
 */
export async function releasePrCommand(options: {
	readonly line?: string;
	readonly manual: boolean;
	readonly promote: Promotion | null;
	readonly dryRun: boolean;
}): Promise<void> {
	const now = new Date();
	const git = localGit();
	const gh = github('RELEASE_APP_TOKEN');
	const { lines, collaborative, releaseApprovals } = classifiedLines(git, now);
	const mode = publishModeAt(git, 'origin/dev');
	const linesFile = readLinesFile(git, 'origin/dev');
	const targets =
		options.line === undefined
			? lines
			: lines.filter(({ branch }) => branch === options.line);
	if (targets.length === 0) {
		throw new Error(`${options.line ?? ''} is not a line`);
	}

	const prs = await gh.paginate<PullRequest>(
		'/repos/{repo}/pulls?state=all&sort=updated&direction=desc',
	);
	const unlabeled = withoutReleaseLabel(prs, targets);
	for (const { number } of unlabeled) {
		await summary(`#${number} is a Release PR without the ${RELEASE_LABEL} label`);
		if (!options.dryRun) {
			await gh.rest('POST', `/repos/{repo}/issues/${number}/labels`, {
				labels: [RELEASE_LABEL],
			});
		}
	}
	const releasePrs = prs.filter(
		(pr) =>
			unlabeled.includes(pr) || pr.labels.some(({ name }) => name === RELEASE_LABEL),
	);

	const nightlyAdded = await nightlyAddedAt(gh);
	const nightlies = nightlyAdded === undefined ? [] : await successfulNightlies(gh);
	if (isStale(nightlies, now, nightlyAdded)) {
		await summary('The Nightly has not succeeded for two days');
		if (!options.dryRun) {
			// The schedule runs on the default branch and covers every line, so
			// there is one Issue for the repository, under the marker of that branch.
			const marker = `<!-- release-automation:nightly-stale:${CURRENT_BRANCH} -->`;
			await ensureIssue(
				gh,
				{
					marker,
					title: 'The Nightly has not succeeded for two days',
					body: `${marker}\n\nNo run of the Nightly workflow that its schedule or a person started succeeded in the last two days. Either its runs fail, or GitHub disabled the schedule, as it does in a public repository after 60 days without activity. Look at the workflow in the Actions tab, fix it or enable it again, then close this Issue.\n`,
				},
				[],
			);
		}
	}

	const skipped: string[] = [];
	for (const line of targets) {
		const runs = await nightlyRuns(gh, line.branch);
		let baseline: string;
		try {
			baseline = baselineOf(git, line, mode);
		} catch (error) {
			// A line with no baseline stops only itself, so the other lines still get
			// their Release PR; the run fails at the end so that it is not missed.
			const reason = error instanceof Error ? error.message : String(error);
			await summary(`${line.branch}: no baseline, skipped (${reason})`);
			skipped.push(line.branch);
			continue;
		}
		const head = `origin/${line.branch}`;
		const content = releaseContent(git, baseline, head);
		const securityLandedAt: Date[] = [];
		for (const carrier of content.carriers) {
			const pulls = await gh.rest<PullRequest[]>(
				'GET',
				`/repos/{repo}/commits/${carrier.sha}/pulls`,
			);
			if (pulls.some((pr) => pr.labels.some(({ name }) => name === SECURITY_LABEL))) {
				securityLandedAt.push(new Date(carrier.time * 1000));
			}
		}

		const mine = releasePrs.filter((pr) =>
			(pr.body ?? '').includes(lineMarker(line.branch)),
		);
		const open = mine.find((pr) => pr.state === 'open') ?? null;
		const declined = mine
			.filter(
				(pr) =>
					pr.state === 'closed' &&
					pr.merged_at === null &&
					!pr.labels.some(({ name }) => name === REPLACED_LABEL),
			)
			.map((pr) => markerValue(pr.body, 'fingerprint'))
			.filter((value): value is string => value !== null);

		const openPr = open === null ? null : await describeOpenPr(gh, git, open);
		const decision = decideReleasePr({
			now,
			manual: options.manual,
			fingerprint: content.fingerprint,
			generator: PACKAGE_VERSION,
			userFacingSince:
				content.carriers[0] === undefined
					? null
					: new Date(content.carriers[0].time * 1000),
			securityLandedAt,
			openPr,
			declinedFingerprints: declined,
			nightlyFailing: isBlocked(runs),
			syncPending:
				line.role === 'current' && !git.isAncestor('origin/main', 'origin/dev'),
			publishIncomplete: await publishIncomplete(git, line, mode),
			securityBatchMinutes:
				linesFile?.securityBatchMinutes ?? DEFAULT_SECURITY_BATCH_MINUTES,
		});
		await summary(`${line.branch}: ${JSON.stringify(decision)}`);
		if (options.dryRun) {
			continue;
		}

		const waits = (approvals: number) =>
			waitsForApprovals({
				sameBranch: line.branch === line.publishBranch,
				releaseApprovals,
				approvals,
			});
		// Enabling auto-merge when the PR is opened can fail (GitHub refuses it
		// while the PR can already be merged), and a run that finds the PR up to
		// date does nothing else, so the PR is checked on every run.
		if (open !== null && decision.action !== 'replace') {
			const { state, auto_merge: autoMerge } = open;
			const waiting = waits(openPr?.approvals ?? 0);
			if (mustStopAutoMerge({ state, autoMerge, waiting })) {
				await disableAutoMerge(gh, open.node_id);
				await summary(
					`${line.branch}: disabled auto-merge on #${open.number} until it has ${releaseApprovals} approvals`,
				);
			} else if (needsAutoMerge({ collaborative, state, autoMerge, waiting })) {
				try {
					await enableAutoMerge(gh, open.node_id);
					await summary(`${line.branch}: enabled auto-merge on #${open.number}`);
				} catch (error) {
					if (!isCleanStatusRefusal(error)) {
						throw error;
					}
					await summary(
						`${line.branch}: auto-merge not enabled on #${open.number}: it can be merged already`,
					);
				}
			}
		}
		if (decision.action === 'none') {
			continue;
		}

		if (decision.action === 'replace' && open !== null) {
			await gh.rest('POST', `/repos/{repo}/issues/${open.number}/labels`, {
				labels: [REPLACED_LABEL],
			});
			await gh.rest('POST', `/repos/{repo}/issues/${open.number}/comments`, {
				body: 'Replaced: the release changed after this pull request was approved. A successor Release PR carries the current content and needs a new review and Full CI.',
			});
			await gh.rest('PATCH', `/repos/{repo}/pulls/${open.number}`, { state: 'closed' });
			if (!decision.openSuccessor) {
				continue;
			}
		}

		const promote = promotionFor({
			asked: options.manual ? options.promote : null,
			action: decision.action,
			stated: markerValue(open?.body ?? null, 'promote'),
		});
		const result = await pushRelease({
			git,
			gh,
			line,
			lines,
			mode,
			baseline,
			promote,
			fingerprint: content.fingerprint ?? '',
			now,
		});
		if (!result.ok) {
			await summary(`${line.branch}: ${result.reason}`);
			continue;
		}
		const body = releaseBody({
			line,
			version: result.version,
			fingerprint: content.fingerprint ?? '',
			promote,
			changes: content.changes,
		});
		const title =
			result.version === null ? `Release ${line.branch}` : `Release v${result.version}`;
		if (decision.action === 'update' && open !== null) {
			await gh.rest('PATCH', `/repos/{repo}/pulls/${open.number}`, { title, body });
			continue;
		}
		const pr = await gh.rest<PullRequest>('POST', '/repos/{repo}/pulls', {
			title,
			body,
			head: releaseBranch(line.branch),
			base: line.publishBranch,
		});
		await gh.rest('POST', `/repos/{repo}/issues/${pr.number}/labels`, {
			labels: [RELEASE_LABEL],
		});
		if (
			needsAutoMerge({
				collaborative,
				state: pr.state,
				autoMerge: pr.auto_merge,
				waiting: waits(0),
			})
		) {
			await enableAutoMerge(gh, pr.node_id);
		}
		await summary(`${line.branch}: opened #${pr.number}`);
	}
	if (skipped.length > 0) {
		throw new Error(`No baseline to compare against for: ${skipped.join(', ')}`);
	}
}

/**
 * @param gh - The client
 * @param git - Git access
 * @param pr - The open Release PR
 * @returns What the decision reads about it, and how many people approve it
 */
async function describeOpenPr(
	gh: GitHub,
	git: LocalGit,
	pr: PullRequest,
): Promise<OpenReleasePr & { readonly approvals: number }> {
	const { approvedAt: approvals } = await readPullRequest(gh, pr.number);
	const approvedAt =
		approvals.length === 0
			? null
			: new Date(Math.min(...approvals.map((date) => date.getTime())));
	const baseTime =
		Number(git.raw('log', '-1', '--format=%ct', `origin/${pr.base.ref}`)) * 1000;
	return {
		number: pr.number,
		fingerprint: markerValue(pr.body, 'fingerprint') ?? '',
		generator: markerValue(pr.body, 'generator'),
		approvals: approvals.length,
		approvedAt,
		baseUpdatedSinceApproval: approvedAt !== null && baseTime > approvedAt.getTime(),
	};
}

/**
 * Tells whether the last release of a line is not fully out (see
 * {@link isPublishLeftOver} for what counts, and why the start version of a
 * new line does not).
 * @param git - Git access
 * @param line - The line
 * @param mode - The publishing mode
 * @returns Whether the release is incomplete
 * @example
 * await publishIncomplete(git, nextLine, 'lerna-fixed'); // false before the first release of the line
 */
export async function publishIncomplete(
	git: LocalGit,
	line: ClassifiedLine,
	mode: PublishMode,
): Promise<boolean> {
	const rev = `origin/${line.publishBranch}`;
	const tags = git.tags(rev);
	const releasedVersions = git.releasedVersions(rev);
	const isCurrent = line.role === 'current';
	if (mode === 'custom') {
		const version = versionAt(git, rev);
		return (
			version !== null &&
			isPublishLeftOver({
				mode,
				isCurrent,
				version,
				tags,
				releasedVersions,
				registryVersions: null,
			})
		);
	}
	for (const pkg of publicPackages(git, rev)) {
		const packument = await fetchPackument(pkg.name);
		if (
			isPublishLeftOver({
				mode,
				isCurrent,
				version: pkg.version,
				tags,
				releasedVersions,
				registryVersions: packument === null ? null : packument.versions,
			})
		) {
			return true;
		}
	}
	return false;
}

/**
 * Generates the release commit on top of the line's head as the Release App
 * and force-pushes it to the release branch.
 * @param input - The line and what to release
 * @returns The version, or why there is none
 */
async function pushRelease(input: {
	readonly git: LocalGit;
	readonly gh: GitHub;
	readonly line: ClassifiedLine;
	readonly lines: readonly ClassifiedLine[];
	readonly mode: PublishMode;
	readonly baseline: string;
	readonly promote: Promotion | null;
	readonly fingerprint: string;
	readonly now: Date;
}): Promise<{ ok: true; version: string | null } | { ok: false; reason: string }> {
	const { git } = input;
	// On a local branch named like the line, not detached: `lerna version`
	// refuses a detached HEAD, and its `allowBranch` names the line's branch.
	git.raw('checkout', '--force', '-B', input.line.branch, `origin/${input.line.branch}`);
	runShell('yarn install --immutable', git.cwd);
	const generated = generateRelease({
		git,
		mode: input.mode,
		line: input.line,
		lines: input.lines,
		baseline: input.baseline,
		promote: input.promote,
		now: input.now,
		mergedInTags: mergedInTags(git, versionAt(git, 'HEAD')),
	});
	if (!generated.ok) {
		git.raw(
			'checkout',
			'--force',
			'-B',
			input.line.branch,
			`origin/${input.line.branch}`,
		);
		return generated;
	}
	const appSlug = requireEnv('RELEASE_APP_SLUG');
	const bot = await input.gh.rest<{ id: number }>(
		'GET',
		`/users/${encodeURIComponent(`${appSlug}[bot]`)}`,
	);
	git.raw('add', '--all');
	git.raw(
		'-c',
		`user.name=${appSlug}[bot]`,
		'-c',
		`user.email=${bot.id}+${appSlug}[bot]@users.noreply.github.com`,
		'commit',
		'--no-verify',
		'--message',
		generated.message,
	);
	const token = requireEnv('RELEASE_APP_TOKEN');
	git.pushAs(
		token,
		input.gh.repository,
		`HEAD:refs/heads/${releaseBranch(input.line.branch)}`,
	);
	return { ok: true, version: generated.version };
}

/**
 * @param input - The release
 * @returns The Release PR body, with the markers the automation reads
 */
function releaseBody(input: {
	readonly line: ClassifiedLine;
	readonly version: string | null;
	readonly fingerprint: string;
	readonly promote: Promotion | null;
	readonly changes: readonly string[];
}): string {
	return [
		lineMarker(input.line.branch),
		`<!-- release-automation:fingerprint:${input.fingerprint} -->`,
		`<!-- release-automation:generator:${PACKAGE_VERSION} -->`,
		...(input.promote === null
			? []
			: [`<!-- release-automation:promote:${input.promote} -->`]),
		'',
		input.version === null
			? `Releases the changed packages of \`${input.line.branch}\`.`
			: `Releases v${input.version} from \`${input.line.branch}\`.`,
		'',
		'Merging this pull request publishes the release. It is generated and kept up to date automatically: do not push to it. After the first approval it is frozen; later changes go to the next Release PR.',
		'',
		'### Changes that reach users',
		'',
		...input.changes.map((change) => `- \`${change}\``),
		'',
	].join('\n');
}
