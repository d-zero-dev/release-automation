import type { GitHub } from '../io/github.js';

import { parse as parseYaml } from 'yaml';

import { ageGateIssue, exactVersionEntry } from '../age-gate.js';
import { auditIssue, auditMarker, auditOutcome, parseAudit } from '../audit.js';
import { fetchPackument } from '../io/npm.js';
import {
	blockerMarker,
	isBlocked,
	needsRunnerRetry,
	nightlyAction,
	RUNNER_RETRIES,
} from '../nightly.js';
import { retry } from '../retry.js';
import { eolIssues } from '../rotation.js';

import {
	BLOCKER_LABEL,
	classifiedLines,
	closeIssuesWith,
	ensureIssue,
	github,
	localGit,
	summary,
	upsertIssue,
} from './context.js';
import { finishedFullCi, nightlyRuns, startFullCi } from './runs.js';

/** How often `nightly-dispatch --wait` looks at a run. */
const POLL_MS = 60_000;

/**
 * How many times `nightly-dispatch --wait` looks at a run before it gives up:
 * five hours, so that it ends before GitHub stops the job after six.
 */
const POLLS = 300;

/**
 * Starts the Full CI of every line whose head has no successful run yet,
 * by `workflow_dispatch` on the line's branch. A success on the same commit
 * is reused; a failure is run again.
 *
 * With `wait`, it returns once the runs it started ended, so that
 * `nightly-report` can follow in the same workflow: GitHub sends no
 * `workflow_run` event for a run that `GITHUB_TOKEN` started. Until then it
 * runs the jobs again that no runner took ({@link needsRunnerRetry}). A Full CI
 * that fails does not make the command fail; the report opens the Issue.
 * @param options - Flags
 * @param options.force - Run every line, reusing nothing
 * @param options.wait - Wait for the runs
 * @example
 * await nightlyDispatchCommand({ force: false, wait: true });
 */
export async function nightlyDispatchCommand(options: {
	readonly force: boolean;
	readonly wait: boolean;
}): Promise<void> {
	const git = localGit();
	const gh = github('GITHUB_TOKEN');
	const { lines } = classifiedLines(git, new Date());
	const started: { branch: string; id: number }[] = [];
	const errors: string[] = [];
	// A line that fails here must not keep the others from being started, waited for
	// and reported; the command fails at the end.
	const failed = (branch: string) => (error: unknown) => {
		errors.push(`${branch}: ${error instanceof Error ? error.message : String(error)}`);
	};
	for (const { branch } of lines) {
		try {
			const head = git.sha(`origin/${branch}`);
			const action = nightlyAction(head, await nightlyRuns(gh, branch), options.force);
			if (action === 'run') {
				started.push({ branch, id: await startFullCi(gh, branch) });
			}
			await summary(
				`${branch}: ${action === 'run' ? 'Full CI started' : `reused the success on ${head}`}`,
			);
		} catch (error) {
			failed(branch)(error);
		}
	}
	if (options.wait) {
		await Promise.all(
			started.map(({ branch, id }) => watchFullCi(gh, branch, id).catch(failed(branch))),
		);
	}
	if (errors.length > 0) {
		throw new Error(errors.join('\n'));
	}
}

/**
 * Waits until a Full CI run ended, and runs its failed jobs again while
 * {@link needsRunnerRetry} asks for it.
 * @param gh - The client
 * @param branch - The branch of the line, for the summary
 * @param id - The id of the run
 * @param sleep - Waits; replaced in tests
 * @example
 * await watchFullCi(gh, 'dev', await startFullCi(gh, 'dev'));
 */
export async function watchFullCi(
	gh: GitHub,
	branch: string,
	id: number,
	sleep: (ms: number) => Promise<void> = (ms) =>
		new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
	let retried = 0;
	for (let poll = 0; poll < POLLS; poll++) {
		await sleep(POLL_MS);
		// One error of the API must not end hours of waiting. Each try reads the run
		// first: GitHub may have started a retry that it answered with an error.
		const run = await retry(
			async () => {
				const finished = await finishedFullCi(gh, id);
				// For a moment after a retry, the API still answers with the attempt before it.
				if (finished === null || finished.attempt === retried) {
					return null;
				}
				if (needsRunnerRetry(finished)) {
					await gh.rest('POST', `/repos/{repo}/actions/runs/${id}/rerun-failed-jobs`);
				}
				return finished;
			},
			{ attempts: 5, baseDelayMs: 10_000, sleep },
		);
		if (run === null) {
			continue;
		}
		if (!needsRunnerRetry(run)) {
			await summary(
				`${branch}: Full CI ended with ${run.conclusion ?? 'no conclusion'} on attempt ${run.attempt}`,
			);
			return;
		}
		retried = run.attempt;
		await summary(
			`${branch}: no runner took a job of attempt ${run.attempt}; running it again (${run.attempt} of ${RUNNER_RETRIES})`,
		);
	}
	await summary(`${branch}: Full CI has not ended; the next Nightly reports its result`);
}

/**
 * Brings the Issues in line with the state of the lines: a `release-blocker`
 * Issue for each line whose newest Nightly failed (closed again by the
 * automation once one passes), the end-of-support Issues that are due, and
 * an Issue for each age gate exception that is no longer needed or is not in
 * the form rule 68 allows ({@link ageGateIssue}).
 * @example
 * await nightlyReportCommand();
 */
export async function nightlyReportCommand(): Promise<void> {
	const now = new Date();
	const git = localGit();
	const gh = github('GITHUB_TOKEN');
	const { lines } = classifiedLines(git, now);

	for (const line of lines) {
		const runs = await nightlyRuns(gh, line.branch);
		const marker = blockerMarker(line.branch);
		if (isBlocked(runs)) {
			const opened = await ensureIssue(
				gh,
				{
					marker,
					title: `Nightly of ${line.branch} fails: new Release PRs of the line are stopped`,
					body: `${marker}\n\nThe newest Full CI run of the Nightly on \`${line.branch}\` (${runs[0]?.sha ?? ''}) failed. No new Release PR of the line opens until a Nightly passes again; open Release PRs can still merge with their own Full CI.\n\nClosing this Issue does not lift the stop. Fix the failure, then run the Nightly again (by hand or on schedule).\n`,
				},
				[BLOCKER_LABEL],
			);
			await summary(`${line.branch}: blocked${opened ? ' (Issue opened)' : ''}`);
		} else {
			const closed = await closeIssuesWith(
				gh,
				marker,
				`The Nightly of \`${line.branch}\` passed again on ${runs[0]?.sha ?? ''}; Release PRs of the line resume.`,
			);
			if (closed > 0) {
				await summary(`${line.branch}: unblocked`);
			}
		}
	}

	for (const issue of eolIssues(lines, now)) {
		await ensureIssue(gh, issue, []);
	}

	const yarnrc = git.show('origin/dev', '.yarnrc.yml');
	const approved =
		yarnrc === null
			? []
			: ((parseYaml(yarnrc) as { npmPreapprovedPackages?: unknown })
					.npmPreapprovedPackages ?? []);
	for (const entry of Array.isArray(approved) ? approved : []) {
		const exact = exactVersionEntry(entry);
		const packument = exact === null ? null : await fetchPackument(exact.name);
		const issue = ageGateIssue(entry, packument, now);
		if (issue !== null) {
			await ensureIssue(gh, issue, []);
		}
	}
}

/**
 * Turns the output of `yarn npm audit --json` on a line into the line's audit
 * Issue, by the outcome of {@link auditOutcome}: opens the Issue or rewrites it
 * with the latest findings and a comment, closes it when the audit is clean,
 * and keeps it when the audit failed or its exit code is unknown.
 * @param options - The line and the audit
 * @param options.line - The branch the audit ran on
 * @param options.output - The audit output (one JSON object per line)
 * @param options.exitCode - The exit code of `yarn npm audit`, or null when unknown
 * @returns The exit code of the command: 1 when the audit failed
 * @example
 * await auditReportCommand({ line: 'v3', output: readFileSync('audit.json', 'utf8'), exitCode: 1 });
 */
export async function auditReportCommand(options: {
	readonly line: string;
	readonly output: string;
	readonly exitCode: number | null;
}): Promise<number> {
	const gh = github('GITHUB_TOKEN');
	const result = parseAudit(options.output);
	const marker = auditMarker(options.line);
	switch (auditOutcome(result, options.exitCode)) {
		case 'report': {
			await upsertIssue(
				gh,
				auditIssue(options.line, result.findings),
				`This Issue was rewritten with the latest audit of \`${options.line}\`.`,
			);
			await summary(`${options.line}: ${result.findings.length} findings`);
			return 0;
		}
		case 'clean': {
			await closeIssuesWith(gh, marker, `The audit of \`${options.line}\` is clean.`);
			await summary(`${options.line}: the audit is clean`);
			return 0;
		}
		case 'failed': {
			await summary(
				`${options.line}: yarn npm audit failed with exit code ${options.exitCode}; the audit Issue is left as it is`,
			);
			return 1;
		}
		case 'unknown': {
			// The workflow command makes the warning visible on the run, not only in its log.
			await summary(
				`::warning::${options.line}: no findings, but without --exit-code a clean audit cannot be told from a failed one; the audit Issue is left as it is`,
			);
			return 0;
		}
	}
}
