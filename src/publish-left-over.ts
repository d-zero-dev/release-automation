import type { PublishMode } from './types.js';

/**
 * Tells whether the last release of a line is left unfinished, so no new
 * Release PR opens until it is recovered.
 *
 * A release goes in three steps: the Release PR merge brings in the release
 * commit (`chore(release): v<version>`), the publish creates the tag, then it
 * publishes to the registry. By mode:
 *
 * - `custom`: the registry says nothing about a custom command, so a version
 *   without its tag is unfinished.
 * - `lerna-independent`: a package missing from the registry at its version is
 *   unfinished.
 * - The others: a version missing from the registry is unfinished.
 *
 * The one exemption is the start version of a line that is not the current
 * one, such as `6.0.0-alpha.0` of a new major: a person sets it, nothing
 * publishes it, so it has neither a release commit nor a tag and the registry
 * lacks it. A version that has neither the release commit nor the tag was not
 * released, so it is not left over. On the current line every version is
 * checked, as there is no start version to set by hand.
 *
 * A package the registry does not know is not counted: it was never published.
 * Implements the stop of rule 26: no new release starts while a partial
 * publish is unrecovered.
 * @param input - The line's publish branch and what the registry has
 * @param input.mode - The publishing mode
 * @param input.isCurrent - Whether the line is the current line
 * @param input.version - The version on the publish branch (of the package, or of the line for `custom`)
 * @param input.tags - The tags the publish branch reaches
 * @param input.releasedVersions - The versions the release commits of the publish branch released
 * @param input.registryVersions - The versions on the registry, or `null` if it does not know the package
 * @returns Whether the release is left unfinished
 * @example
 * isPublishLeftOver({ mode: 'npm-single', isCurrent: false, version: '1.2.3', tags: ['v1.2.3'], releasedVersions: ['1.2.3'], registryVersions: ['1.2.2'] }); // true
 * isPublishLeftOver({ mode: 'lerna-fixed', isCurrent: false, version: '6.0.0-alpha.0', tags: ['v5.4.2'], releasedVersions: [], registryVersions: ['5.4.2'] }); // false
 */
export function isPublishLeftOver(input: {
	readonly mode: PublishMode;
	readonly isCurrent: boolean;
	readonly version: string;
	readonly tags: readonly string[];
	readonly releasedVersions: readonly string[];
	readonly registryVersions: readonly string[] | null;
}): boolean {
	const tagged = input.tags.includes(`v${input.version}`);
	const released = tagged || input.releasedVersions.includes(input.version);
	if (input.mode === 'custom') {
		return !tagged && (input.isCurrent || released);
	}
	if (input.registryVersions === null || input.registryVersions.includes(input.version)) {
		return false;
	}
	return input.isCurrent || input.mode === 'lerna-independent' || released;
}
