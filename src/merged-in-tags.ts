import type { Git } from './release-content.js';

/**
 * The tags that the checked-out branch of a line reaches only because another
 * line was merged into it after its last release, as the current line is into
 * the next major's branch (rule 48).
 *
 * `lerna version --conventional-commits` starts a changelog at the newest
 * version tag the branch reaches, by the date of the tagged commit, and has no
 * option for another start. After such a merge that is a release of the other
 * line, and the changelog lists again what this line has already released. The
 * release leaves these tags out of what Lerna sees, so that its changelog
 * starts at the last release of the line itself (rule 28).
 *
 * A line that has not released the version its branch holds has no release of
 * its own to start at. No tag is left out for it: its first changelog starts at
 * the newest tag, a release of the line it branched from.
 * @param git - Reads the tags
 * @param version - The version the checked-out branch holds, or `null` when it states none
 * @returns The tags
 * @example
 * // v6 released 6.0.0-alpha.1, then took in dev, which had released 5.5.2.
 * mergedInTags(git, '6.0.0-alpha.1'); // ['v5.5.2']
 */
export function mergedInTags(git: Pick<Git, 'tags'>, version: string | null): string[] {
	if (version === null) {
		return [];
	}
	const lastRelease = `v${version}`;
	const reached = git.tags('HEAD');
	if (!reached.includes(lastRelease)) {
		return [];
	}
	const before = new Set(git.tags(lastRelease));
	return reached.filter((tag) => !before.has(tag));
}
