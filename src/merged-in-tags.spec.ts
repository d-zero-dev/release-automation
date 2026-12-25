import { describe, expect, test } from 'vitest';

import { mergedInTags } from './merged-in-tags.js';

/**
 * @param tags - The tags each revision reaches
 * @returns A git that knows only those revisions
 */
function fakeGit(tags: Readonly<Record<string, readonly string[]>>) {
	return { tags: (rev: string) => tags[rev] ?? [] };
}

describe('mergedInTags', () => {
	test('is the releases of the current line that came in after the last release of the next major', () => {
		const git = fakeGit({
			HEAD: ['v5.4.2', 'v5.5.1', 'v5.5.2', 'v6.0.0-alpha.0', 'v6.0.0-alpha.1'],
			'v6.0.0-alpha.1': ['v5.4.2', 'v6.0.0-alpha.0', 'v6.0.0-alpha.1'],
		});
		expect(mergedInTags(git, '6.0.0-alpha.1')).toEqual(['v5.5.1', 'v5.5.2']);
	});

	test('keeps the prereleases of a major that graduates, so its stable release starts at the last of them', () => {
		const git = fakeGit({
			HEAD: ['v5.5.2', 'v5.5.3', 'v6.0.0-rc.0', 'v6.0.0-rc.1'],
			'v6.0.0-rc.1': ['v5.5.2', 'v6.0.0-rc.0', 'v6.0.0-rc.1'],
		});
		expect(mergedInTags(git, '6.0.0-rc.1')).toEqual(['v5.5.3']);
	});

	test('is empty when the last release is the newest tag the branch reaches', () => {
		const git = fakeGit({
			HEAD: ['v5.5.1', 'v5.5.2'],
			'v5.5.2': ['v5.5.1', 'v5.5.2'],
		});
		expect(mergedInTags(git, '5.5.2')).toEqual([]);
	});

	test('is empty before the first release of a line: it has no release of its own to start at', () => {
		const git = fakeGit({ HEAD: ['v5.4.1', 'v5.4.2'] });
		expect(mergedInTags(git, '6.0.0-alpha.0')).toEqual([]);
	});

	test('does not take a longer tag that starts with the version for the release', () => {
		const git = fakeGit({
			HEAD: ['v1.2.2', 'v1.2.30'],
			'v1.2.30': ['v1.2.30'],
		});
		expect(mergedInTags(git, '1.2.3')).toEqual([]);
	});

	test('is empty for a branch that states no version', () => {
		expect(mergedInTags(fakeGit({ HEAD: ['vnull', 'v1.0.0'] }), null)).toEqual([]);
	});
});
