/**
 * The tag a non-current line compares its head against to find what is not
 * released yet.
 *
 * That is the tag of the version the line's branch holds. The first release
 * of a line has no such tag: the branch starts at a version such as
 * `6.0.0-alpha.0` that nothing publishes, so the line is compared against the
 * nearest stable tag that its branch reaches (the version it branched from).
 * Everything the line did since then is then part of its first release. This
 * serves the start of a next-major line (rule 48).
 * @param input - The line's version and the tags
 * @param input.version - The version on the line's branch
 * @param input.tags - The tags the line's branch reaches
 * @param input.nearestTag - The nearest stable tag the line's branch reaches (the fewest commits away), or `null` if it reaches none
 * @returns The tag to compare against
 * @throws {Error} When the line has no tag of its version and reaches no stable tag
 * @example
 * baselineTag({ version: '6.0.0-alpha.1', tags: ['v5.4.2', 'v6.0.0-alpha.1'], nearestTag: 'v5.4.2' }); // 'v6.0.0-alpha.1'
 * baselineTag({ version: '6.0.0-alpha.0', tags: ['v5.4.2'], nearestTag: 'v5.4.2' }); // 'v5.4.2'
 */
export function baselineTag(input: {
	readonly version: string;
	readonly tags: readonly string[];
	readonly nearestTag: string | null;
}): string {
	if (input.tags.includes(`v${input.version}`)) {
		return `v${input.version}`;
	}
	if (input.nearestTag === null) {
		throw new Error(
			`The line has no tag v${input.version} and reaches no stable tag to compare against; fetch the tags (git fetch --tags origin)`,
		);
	}
	return input.nearestTag;
}
