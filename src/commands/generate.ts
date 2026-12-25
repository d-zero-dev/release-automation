import type { ClassifiedLine } from '../classify.js';
import type { LocalGit } from '../io/git.js';
import type { Promotion } from '../next-version.js';
import type { PublishMode } from '../types.js';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

import { prependRelease } from '../changelog.js';
import { parseCommit } from '../conventional-commit.js';
import { runShell } from '../io/exec.js';
import { hideTagsEnv } from '../io/git.js';
import { versionAt } from '../io/repo.js';
import { nextVersion } from '../next-version.js';
import { withLockfileStopText } from '../rotation.js';
import { formatDate } from '../support-end.js';
import { withVersion } from '../with-version.js';

/**
 * The result of generating a release commit.
 * @example
 * const result: Generated = { ok: true, version: '1.2.4', message: 'chore(release): v1.2.4' };
 */
export type Generated =
	| { readonly ok: true; readonly version: string | null; readonly message: string }
	| { readonly ok: false; readonly reason: string };

/**
 * Applies the release changes of a line to the working tree, which is checked
 * out at the line's head: the version, the changelog, and, for the first
 * stable release of a major on the current line, the end of lock file
 * maintenance on the previous lines that turn security-only with it. Does not
 * commit. The same input gives the same tree, apart from the dates in the
 * changelog, so the verification can generate it again and compare. The
 * formatting of `renovate.json`, and of `lerna.json` in Lerna fixed mode, stays
 * as the repository has it (see {@link withLockfileStopText} and {@link withVersion}).
 * @param input - The line and what to release
 * @param input.git - Git access to the checkout
 * @param input.mode - The publishing mode
 * @param input.line - The line
 * @param input.lines - Every line
 * @param input.baseline - The revision of the last release
 * @param input.promote - The stage a person asked for
 * @param input.now - The date written into the changelog
 * @param input.mergedInTags - The tags the changelog of Lerna fixed mode must not start at (the function of the same name finds them)
 * @returns The version, or why there is none
 * @example
 * generateRelease({ git, mode: 'lerna-fixed', line, lines, baseline: 'origin/main', promote: null, now: new Date() });
 */
export function generateRelease(input: {
	readonly git: LocalGit;
	readonly mode: PublishMode;
	readonly line: ClassifiedLine;
	readonly lines: readonly ClassifiedLine[];
	readonly baseline: string;
	readonly promote: Promotion | null;
	readonly now: Date;
	readonly mergedInTags?: readonly string[];
}): Generated {
	const { git, mode, line } = input;
	const cwd = git.cwd;

	if (mode === 'lerna-independent') {
		if (input.promote !== null) {
			return { ok: false, reason: 'Lerna independent mode has no stage to promote' };
		}
		runShell(
			'yarn lerna version --conventional-commits --exact --no-git-tag-version --no-push --yes',
			cwd,
		);
		runShell('yarn install --mode=update-lockfile', cwd);
		return { ok: true, version: null, message: 'chore(release): publish' };
	}

	const current = versionAt(git, 'HEAD');
	if (current === null) {
		return { ok: false, reason: 'No version on the line' };
	}
	const commits = git
		.messages(input.baseline, 'HEAD')
		.map(({ message }) => parseCommit(message));
	const next = nextVersion({
		current,
		commits,
		promote: input.promote,
		lineMajor: line.major,
	});
	if (!next.ok) {
		return { ok: false, reason: next.message };
	}

	if (mode === 'lerna-fixed') {
		const prerelease = next.version.includes('-') ? ' --force-publish' : '';
		// The lerna.json that `lerna version` writes is not used: it has its own
		// formatting (two spaces, no final newline), and the bot's commit does not
		// go through the formatter of the repository. The text from before the run
		// gets the new version instead, and is made first so that a lerna.json that
		// cannot take it stops the release before lerna changes anything.
		const lernaPath = path.join(cwd, 'lerna.json');
		const before = readFileSync(lernaPath, 'utf8');
		let lernaJson: string;
		try {
			lernaJson = withVersion(before, next.version, 'lerna.json');
		} catch (error) {
			return failure(error);
		}
		runShell(
			`yarn lerna version ${next.version} --conventional-commits --exact --no-git-tag-version --no-push --yes${prerelease}`,
			cwd,
			hideTagsEnv(input.mergedInTags ?? [], process.env['GIT_CONFIG_COUNT']),
		);
		// Lerna exits with 0 when it finds no changed package. Going on would tag a
		// version that no package has.
		if (readFileSync(lernaPath, 'utf8') === before) {
			return {
				ok: false,
				reason:
					'lerna version changed nothing: it finds no change in a package since the last tag. When what is released is outside the packages (a Cargo workspace), name the packages that ship it in "command.version.forcePublish" of lerna.json',
			};
		}
		writeFileSync(lernaPath, lernaJson);
		runShell('yarn install --mode=update-lockfile', cwd);
	} else {
		const manifestPath = path.join(cwd, 'package.json');
		try {
			writeFileSync(
				manifestPath,
				withVersion(readFileSync(manifestPath, 'utf8'), next.version, 'package.json'),
			);
		} catch (error) {
			return failure(error);
		}
		const changelogPath = path.join(cwd, 'CHANGELOG.md');
		const counted = git
			.messages(input.baseline, 'HEAD')
			.filter(({ message }) => {
				const parsed = parseCommit(message);
				return (
					parsed.breaking || ['feat', 'fix', 'perf', 'revert'].includes(parsed.type ?? '')
				);
			})
			.map(({ sha, message }) => `${message.split('\n')[0]} (${sha.slice(0, 7)})`);
		writeFileSync(
			changelogPath,
			prependRelease(
				existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : null,
				{
					version: next.version,
					date: formatDate(input.now),
					entries: counted,
				},
			),
		);
	}

	// The first stable release of a major on the current line graduates its
	// own prerelease (X.0.0-rc.n becomes X.0.0).
	const firstStable =
		line.role === 'current' &&
		/^\d+\.0\.0$/.test(next.version) &&
		current.startsWith(`${next.version}-`);
	if (firstStable) {
		const turning = input.lines
			.filter((other) => other.role === 'previous' && other.phase === 'fixes')
			.map((other) => other.branch);
		if (turning.length > 0) {
			const renovatePath = path.join(cwd, '.github/renovate.json');
			try {
				writeFileSync(
					renovatePath,
					withLockfileStopText(readFileSync(renovatePath, 'utf8'), turning),
				);
			} catch (error) {
				return failure(error);
			}
		}
	}

	return { ok: true, version: next.version, message: `chore(release): v${next.version}` };
}

/**
 * @param error - What stopped the generation
 * @returns The result that says so. One line without a release does not stop the others
 */
function failure(error: unknown): Generated {
	return { ok: false, reason: error instanceof Error ? error.message : String(error) };
}
