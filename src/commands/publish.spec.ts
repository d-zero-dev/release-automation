import type { LocalGit } from '../io/git.js';

import { describe, expect, test } from 'vitest';

import { withLockfileStop } from '../rotation.js';

import { rotationAfter } from './publish.js';

const RELEASE = {
	version: '5.0.0',
	sha: 'release',
	verified: ['@example/a@5.0.0 (latest)'],
	publishedAt: new Date('2026-12-24T01:00:00Z'),
};
const V4 = { tag: 'v4.2.0', date: new Date('2026-01-01T00:00:00Z') };
const V5 = { tag: 'v5.0.0', date: new Date('2026-12-24T00:00:00Z') };

/**
 * The checkout of the publish job after the sync: the release commit holds the
 * rule that stops the lock file maintenance, `origin/dev` is still where it was
 * before the sync, and the tag of the release shows after a fetch.
 * @param tags - The tags of the checkout before the fetch
 * @returns A fake git, and the arguments of its fetches
 */
function fakeCheckout(tags: readonly { tag: string; date: Date }[]): {
	git: LocalGit;
	fetches: string[][];
} {
	const fetches: string[][] = [];
	let known = tags;
	const definition = {
		'package.json': JSON.stringify({ private: true, packageManager: 'yarn@4.18.1' }),
		'.github/CODEOWNERS': '* @alice\n',
	};
	const linesFile = (...lines: { branch: string; role: string }[]) =>
		JSON.stringify({ lines });
	const revs: Record<string, Record<string, string>> = {
		release: {
			...definition,
			'.github/release-lines.json': linesFile(
				{ branch: 'dev', role: 'current' },
				{ branch: 'v4', role: 'previous' },
			),
			'lerna.json': '{"version":"5.0.0"}',
			'.github/renovate.json': JSON.stringify(withLockfileStop({}, ['v4'])),
		},
		// Someone took the older line out in the meantime.
		'origin/dev': {
			...definition,
			'.github/release-lines.json': linesFile({ branch: 'dev', role: 'current' }),
			'lerna.json': '{"version":"5.0.0-rc.1"}',
			'.github/renovate.json': '{}',
		},
	};
	const git = {
		show: (rev: string, path: string) => revs[rev]?.[path] ?? null,
		listFiles: () => [],
		remoteBranches: () => ['dev', 'main', 'v4'],
		tagsWithDates: () => known,
		raw: (...args: string[]) => {
			fetches.push(args);
			known = [V4, V5];
			return '';
		},
	} as unknown as LocalGit;
	return { git, fetches };
}

describe('rotationAfter', () => {
	test.each([
		['the first run, whose checkout does not have the tag of the release yet', [V4]],
		['a run started again, whose checkout has it', [V4, V5]],
	])(
		'describes the lines and the stop as they are after the release, in %s',
		(_name, tags) => {
			const { git, fetches } = fakeCheckout(tags);
			const issue = rotationAfter(git, RELEASE);
			expect(issue?.marker).toBe('<!-- release-automation:rotation:v5 -->');
			expect(issue?.body).toContain('- `dev`: current line (v5), published from `main`');
			expect(issue?.body).toContain(
				'- `v4`: previous line (v4), takes security fixes only; support ends on 2027-12-24',
			);
			expect(issue?.body).toContain('Stopped on `v4` (in `.github/renovate.json`).');
			expect(fetches).toEqual([['fetch', '--quiet', '--tags', 'origin', 'dev']]);
		},
	);

	test.each([
		['the first stable release of all', '0.0.1', []],
		['a release within a major', '4.2.1', [V4]],
		['a prerelease', '5.0.0-rc.2', [V4]],
	])('makes none for %s', (_name, version, tags) => {
		const { git, fetches } = fakeCheckout(tags);
		expect(rotationAfter(git, { ...RELEASE, version })).toBeNull();
		expect(fetches).toEqual([]);
	});
});
