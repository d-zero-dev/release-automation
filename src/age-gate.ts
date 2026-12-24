import type { Packument } from './io/npm.js';
import type { IssueDraft } from './issue-body.js';

/** How long a version stays behind the age gate. */
export const AGE_GATE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * One package at one exact version, with an optional prerelease: the only
 * form of an age gate exception that rule 68 allows. A build suffix is left
 * out on purpose: semver ranges ignore it, so Yarn would exempt every build.
 */
const EXACT_VERSION =
	/^(?<name>(?:@[\da-z][\w.~-]*\/)?[\da-z][\w.~-]*)@(?<version>\d+\.\d+\.\d+(?:-[\da-z.-]+)?)$/i;

/**
 * Reads an entry of `npmPreapprovedPackages` as one package at one exact
 * version.
 * @param entry - The entry as `.yarnrc.yml` holds it
 * @returns The package and the version, or `null` for any other form (a bare
 * name, a scope wildcard, a range, a tag, a protocol, a build suffix, or a
 * value that is not a string)
 * @example
 * exactVersionEntry('@scope/foo@1.2.3'); // { name: '@scope/foo', version: '1.2.3' }
 * exactVersionEntry('foo@^1.2.3'); // null
 */
export function exactVersionEntry(
	entry: unknown,
): { readonly name: string; readonly version: string } | null {
	if (typeof entry !== 'string') {
		return null;
	}
	const groups = EXACT_VERSION.exec(entry)?.groups;
	return groups?.name && groups.version
		? { name: groups.name, version: groups.version }
		: null;
}

/**
 * The Issue the Nightly opens for an entry of `npmPreapprovedPackages`, if
 * any (rule 68):
 * - an entry that is not one package at one exact version, or that names a
 *   version the registry has not published: an Issue to fix or remove it,
 *   since Yarn may exempt more than one version and the entry never expires
 * - an exact version published three days ago or more: an Issue to remove it
 * - an exact version still younger than that: none
 * @param entry - The entry as `.yarnrc.yml` holds it
 * @param packument - The registry's record of the entry's package, or `null`
 * when the package was never published. Not read for an entry that
 * {@link exactVersionEntry} rejects
 * @param now - The time of the run
 * @returns The Issue, or `null`
 * @example
 * ageGateIssue('foo', null, new Date())?.title; // 'Fix the age gate exception foo'
 */
export function ageGateIssue(
	entry: unknown,
	packument: Packument | null,
	now: Date,
): IssueDraft | null {
	const text = typeof entry === 'string' ? entry : JSON.stringify(entry);
	const exact = exactVersionEntry(entry);
	if (exact === null) {
		return formatIssue(
			text,
			'is not one package at one exact version (`name@1.2.3`), so Yarn may exempt more than one version from the age gate, and the Nightly cannot tell when it expires',
		);
	}
	const published = packument?.times[exact.version];
	if (published === undefined) {
		return formatIssue(
			text,
			'names a version the npm registry has not published, so the Nightly cannot tell when it expires',
		);
	}
	if (now.getTime() - new Date(published).getTime() < AGE_GATE_MS) {
		return null;
	}
	const marker = `<!-- release-automation:age-gate:${text} -->`;
	return {
		marker,
		title: `Remove the age gate exception for ${text}`,
		body: `${marker}\n\n\`${text}\` was published more than three days ago, so the age gate no longer holds it back. Remove it from \`npmPreapprovedPackages\` in \`.yarnrc.yml\`, check the lockfile, and pass the required CI.\n`,
	};
}

/**
 * The Issue for an entry that rule 68 does not allow.
 * @param entry - The entry as text
 * @param reason - Why it is not allowed, after the entry
 * @returns The Issue
 */
function formatIssue(entry: string, reason: string): IssueDraft {
	const marker = `<!-- release-automation:age-gate-format:${entry} -->`;
	return {
		marker,
		title: `Fix the age gate exception ${entry}`,
		body: `${marker}\n\n\`${entry}\` in \`npmPreapprovedPackages\` of \`.yarnrc.yml\` ${reason}. The repository policy (rule 68) allows only one package at one exact version, for a vulnerability fix a person decided cannot wait three days. Change it to that form or remove it, check the lockfile, and pass the required CI.\n`,
	};
}
