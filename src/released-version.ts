/**
 * Reads the version a release commit releases from its subject
 * (`chore(release): v<version>`, which the Release PR generation writes). A
 * trailing ` (#<number>)`, which a squash merge adds, is ignored. Any other
 * subject, including one that only starts like a release commit, is not a
 * release commit.
 * @param subject - The subject line of a commit
 * @returns The version, or `null` if the commit is not a release commit
 * @example
 * releasedVersion('chore(release): v1.2.3'); // '1.2.3'
 * releasedVersion('chore(release): v1.2.3 rollback'); // null
 */
export function releasedVersion(subject: string): string | null {
	return /^chore\(release\): v(\S+)(?: \(#\d+\))?$/.exec(subject)?.[1] ?? null;
}
