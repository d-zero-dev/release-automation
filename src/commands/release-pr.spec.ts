import type { ClassifiedLine } from '../classify.js';
import type { LocalGit } from '../io/git.js';

import { beforeEach, describe, expect, test, vi } from 'vitest';

import { fetchPackument } from '../io/npm.js';

import {
	baselineOf,
	lineMarker,
	publishIncomplete,
	withoutReleaseLabel,
} from './release-pr.js';

vi.mock('../io/npm.js', () => ({ fetchPackument: vi.fn() }));

/** What a revision holds in the fake repository. */
interface Rev {
	readonly files?: Readonly<Record<string, string>>;
	readonly tags?: readonly string[];
	readonly nearestTag?: string | null;
	readonly releasedVersions?: readonly string[];
}

/**
 * A repository that holds data only at the revisions it is given, so reading
 * another revision (a line's `branch` for its `publishBranch`, or the reverse)
 * shows nothing, or the wrong thing.
 * @param revs - The revisions
 * @returns A fake git
 */
function fakeGit(revs: Readonly<Record<string, Rev>>): LocalGit {
	return {
		show: (rev: string, path: string) => revs[rev]?.files?.[path] ?? null,
		listFiles: (rev: string, path: string) =>
			Object.keys(revs[rev]?.files ?? {}).filter((file) => file.startsWith(`${path}/`)),
		tags: (rev: string) => revs[rev]?.tags ?? [],
		nearestTag: (rev: string) => revs[rev]?.nearestTag ?? null,
		releasedVersions: (rev: string) => revs[rev]?.releasedVersions ?? [],
	} as unknown as LocalGit;
}

const CURRENT = {
	branch: 'dev',
	role: 'current',
	publishBranch: 'main',
} as ClassifiedLine;
const NEXT = { branch: 'v6', role: 'next', publishBranch: 'v6' } as ClassifiedLine;

/**
 * @param version - The line's version
 * @returns The files of a Lerna fixed repository with one package
 */
function lernaFiles(version: string): Record<string, string> {
	return {
		'lerna.json': JSON.stringify({ version }),
		'packages/a/package.json': JSON.stringify({ name: '@example/a', version }),
	};
}

describe('baselineOf', () => {
	test('is the publish branch for the current line', () => {
		expect(baselineOf(fakeGit({}), CURRENT, 'lerna-fixed')).toBe('origin/main');
	});

	test('is the publish branch for a Lerna independent repository, whatever the role', () => {
		expect(baselineOf(fakeGit({}), NEXT, 'lerna-independent')).toBe('origin/v6');
	});

	test("reads the line's own branch: the nearest stable tag before the first release", () => {
		const git = fakeGit({
			'origin/v6': {
				files: lernaFiles('6.0.0-alpha.0'),
				tags: ['v5.4.2'],
				nearestTag: 'v5.4.2',
			},
			'origin/dev': { tags: ['v9.9.9'], nearestTag: 'v9.9.9' },
		});
		expect(baselineOf(git, NEXT, 'lerna-fixed')).toBe('v5.4.2');
	});

	test("is the tag of the line's version once it is released", () => {
		const git = fakeGit({
			'origin/v6': {
				files: lernaFiles('6.0.0-alpha.1'),
				tags: ['v5.4.2', 'v6.0.0-alpha.1'],
				nearestTag: 'v5.4.2',
			},
		});
		expect(baselineOf(git, NEXT, 'lerna-fixed')).toBe('v6.0.0-alpha.1');
	});

	test('refuses a line that states no version', () => {
		const git = fakeGit({ 'origin/v6': { files: {}, tags: ['v5.4.2'] } });
		expect(() => baselineOf(git, NEXT, 'lerna-fixed')).toThrow('v6 states no version');
	});
});

describe('publishIncomplete', () => {
	beforeEach(() => {
		vi.mocked(fetchPackument).mockReset();
		vi.mocked(fetchPackument).mockResolvedValue({
			versions: ['5.4.2'],
			distTags: {},
		} as unknown as Awaited<ReturnType<typeof fetchPackument>>);
	});

	test('is false for the start version of a new line: no release commit, no tag, not on the registry', async () => {
		const git = fakeGit({
			'origin/v6': { files: lernaFiles('6.0.0-alpha.0'), tags: ['v5.4.2'] },
		});
		expect(await publishIncomplete(git, NEXT, 'lerna-fixed')).toBe(false);
	});

	test("reads the line's publish branch: a tag on another branch does not count", async () => {
		const git = fakeGit({
			'origin/v6': { files: lernaFiles('6.0.0-alpha.0'), tags: ['v5.4.2'] },
			'origin/dev': { tags: ['v6.0.0-alpha.0'], releasedVersions: ['6.0.0-alpha.0'] },
		});
		expect(await publishIncomplete(git, NEXT, 'lerna-fixed')).toBe(false);
	});

	test('is true for a released version the registry lacks', async () => {
		const git = fakeGit({
			'origin/v6': {
				files: lernaFiles('6.0.0-alpha.1'),
				tags: ['v6.0.0-alpha.1'],
				releasedVersions: ['6.0.0-alpha.1'],
			},
		});
		expect(await publishIncomplete(git, NEXT, 'lerna-fixed')).toBe(true);
	});

	test('is true on the current line for a version the registry lacks, with no release commit', async () => {
		const git = fakeGit({
			'origin/main': { files: lernaFiles('5.5.0'), tags: ['v5.4.2'] },
		});
		expect(await publishIncomplete(git, CURRENT, 'lerna-fixed')).toBe(true);
	});

	test('is false when the registry has the version', async () => {
		vi.mocked(fetchPackument).mockResolvedValue({
			versions: ['5.5.0'],
			distTags: {},
		} as unknown as Awaited<ReturnType<typeof fetchPackument>>);
		const git = fakeGit({
			'origin/main': { files: lernaFiles('5.5.0'), tags: ['v5.5.0'] },
		});
		expect(await publishIncomplete(git, CURRENT, 'lerna-fixed')).toBe(false);
	});

	test('custom: is true for a release commit without its tag', async () => {
		const git = fakeGit({
			'origin/v6': {
				files: { 'package.json': JSON.stringify({ version: '6.0.0-alpha.1' }) },
				tags: ['v5.4.2'],
				releasedVersions: ['6.0.0-alpha.1'],
			},
		});
		expect(await publishIncomplete(git, NEXT, 'custom')).toBe(true);
	});
});

describe('withoutReleaseLabel', () => {
	const HOME = { id: 1 };
	const LEFT_OVER = {
		state: 'open',
		body: `${lineMarker('dev')}\n\nbody`,
		labels: [],
		base: { ref: 'main', repo: HOME },
		head: { ref: 'release/dev', sha: 'a', repo: HOME },
	};
	const LINES = [
		{ branch: 'dev', publishBranch: 'main' },
		{ branch: 'v6', publishBranch: 'v6' },
	];

	test('finds an open Release PR that has no label, or only others', () => {
		const next = {
			...LEFT_OVER,
			body: lineMarker('v6'),
			labels: [{ name: 'security' }],
			base: { ref: 'v6', repo: HOME },
			head: { ref: 'release/v6', sha: 'b', repo: HOME },
		};
		expect(withoutReleaseLabel([LEFT_OVER, next], LINES)).toEqual([LEFT_OVER, next]);
	});

	test.each([
		['that has the label', { labels: [{ name: 'release' }] }],
		['that is closed', { state: 'closed' }],
		['without the marker', { body: null }],
		['with the marker of another line', { body: lineMarker('v6') }],
		['into another branch', { base: { ref: 'dev', repo: HOME } }],
		['of another branch', { head: { ref: 'topic', sha: 'a', repo: HOME } }],
		['from a fork', { head: { ref: 'release/dev', sha: 'a', repo: { id: 2 } } }],
		['from a fork that is gone', { head: { ref: 'release/dev', sha: 'a', repo: null } }],
	])('leaves out one %s', (_name, change) => {
		expect(withoutReleaseLabel([{ ...LEFT_OVER, ...change }], LINES)).toEqual([]);
	});

	test('leaves out one of a line that the run is not about', () => {
		expect(withoutReleaseLabel([LEFT_OVER], LINES.slice(1))).toEqual([]);
	});
});
