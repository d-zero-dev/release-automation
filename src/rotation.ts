import type { ClassifiedLine } from './classify.js';

import { isDeepStrictEqual } from 'node:util';

import { jsonEntries } from './json-entries.js';
import { LOCKFILE_STOP_RULE } from './lines-check.js';
import { parseVersion } from './semver.js';
import { formatDate } from './support-end.js';

/** Days before a line's support end that its end-of-support Issue opens. */
export const EOL_NOTICE_DAYS = 14;

/**
 * An Issue the rotation asks for. The marker makes it unique: an Issue whose
 * body already holds the marker is not opened again.
 * @example
 * const issue: RotationIssue = { marker: '<!-- eol:v3:2027-04-01 -->', title: '...', body: '...' };
 */
export interface RotationIssue {
	readonly marker: string;
	readonly title: string;
	readonly body: string;
}

/**
 * Lists the end-of-support Issues due: one per previous line whose support
 * ends within {@link EOL_NOTICE_DAYS} days.
 * @param lines - The lines
 * @param now - The current time
 * @returns The Issues to open (when not open yet)
 * @example
 * eolIssues(classify(facts).lines, new Date());
 */
export function eolIssues(lines: readonly ClassifiedLine[], now: Date): RotationIssue[] {
	return lines.flatMap((line) => {
		if (line.role !== 'previous' || line.supportEnd === null) {
			return [];
		}
		const notice = line.supportEnd.getTime() - EOL_NOTICE_DAYS * 24 * 60 * 60 * 1000;
		if (now.getTime() < notice) {
			return [];
		}
		const end = formatDate(line.supportEnd);
		const marker = `<!-- release-automation:eol:${line.branch}:${end} -->`;
		return [
			{
				marker,
				title: `End of support for v${line.major} on ${end}`,
				body: [
					marker,
					'',
					`Support for v${line.major} (\`${line.branch}\`) ends on ${end}.`,
					'',
					'Prepare the changes with the `major-rotation` skill. Merge them and apply the repository settings on or after the end date, not before:',
					'',
					`- remove \`${line.branch}\` from \`.github/release-lines.json\`, Renovate, the workflows and \`SECURITY.md\``,
					`- lock the \`${line.branch}\` branch and keep it and its tags`,
					'',
					'Close this Issue when every change is applied and verified.',
					'',
				].join('\n'),
			},
		];
	});
}

/**
 * Tells whether a release is the first stable release of its major after a
 * stable release of another one, which starts the rotation of the lines. The
 * first stable release of all has no older line to rotate.
 *
 * The tag of the release itself is left out. The publish makes it before the
 * packages go out, so a run started again after a failure finds it there, and
 * would otherwise take the major for one that was released before.
 * @param version - The released version
 * @param stableTags - The stable tags of the repository, with or without the one of the release
 * @returns Whether the release starts the rotation
 * @example
 * isFirstStableOfMajor('5.0.0', ['v4.2.0']); // true
 * isFirstStableOfMajor('5.0.0', ['v4.2.0', 'v5.0.0']); // true
 * isFirstStableOfMajor('0.0.1', []); // false
 */
export function isFirstStableOfMajor(
	version: string,
	stableTags: readonly string[],
): boolean {
	const parsed = parseVersion(version);
	if (parsed.pre !== null) {
		return false;
	}
	const earlier = stableTags.filter((tag) => tag !== `v${version}`);
	return (
		earlier.length > 0 &&
		!earlier.some((tag) => new RegExp(String.raw`^v${parsed.major}\.\d+\.\d+$`).test(tag))
	);
}

/**
 * Describes a line for the rotation Issue: its role, and what a previous line
 * takes from now on.
 * @param line - The line, classified with the tag of the release
 * @returns One list item
 */
function lineItem(line: ClassifiedLine): string {
	if (line.role === 'current') {
		return `- \`${line.branch}\`: current line (v${line.major}), published from \`${line.publishBranch}\``;
	}
	if (line.role === 'next') {
		return `- \`${line.branch}\`: next line (v${line.major})`;
	}
	const previous = `- \`${line.branch}\`: previous line (v${line.major})`;
	if (line.supportEnd === null) {
		return `${previous}, takes bug fixes and security fixes`;
	}
	const end = formatDate(line.supportEnd);
	return line.phase === 'ended'
		? `${previous}, support ended on ${end}; it is still in the lines file`
		: `${previous}, takes security fixes only; support ends on ${end}`;
}

/**
 * Says on which lines the lock file maintenance is stopped, for the rotation Issue.
 * @param renovate - The parsed `renovate.json` of the release commit, which holds the rule the Release PR added
 * @returns One sentence
 * @example
 * lockfileStopResult(withLockfileStop({}, ['v4'])); // 'Stopped on `v4` (in `.github/renovate.json`).'
 */
export function lockfileStopResult(renovate: Readonly<Record<string, unknown>>): string {
	const branches = lockfileStop(renovate).stopped;
	return branches.length === 0
		? 'No previous line had lock file maintenance to stop.'
		: `Stopped on ${branches.map((branch) => `\`${branch}\``).join(', ')} (in \`.github/renovate.json\`).`;
}

/**
 * The Issue that asks for the rotation after the first stable release of a major.
 * @param input - The release
 * @param input.version - The released version
 * @param input.publishedAt - When the publish was verified
 * @param input.verified - What was verified, one line per package
 * @param input.lines - The lines, classified with the tag of the release
 * @param input.lockfileStop - The result of stopping the lock file maintenance of the older lines
 * @returns The Issue
 * @example
 * rotationIssue({
 * 	version: '5.0.0',
 * 	publishedAt: new Date(),
 * 	verified: ['a@5.0.0 (latest)'],
 * 	lines: classify(facts).lines,
 * 	lockfileStop: lockfileStopResult(renovate),
 * });
 */
export function rotationIssue(input: {
	readonly version: string;
	readonly publishedAt: Date;
	readonly verified: readonly string[];
	readonly lines: readonly ClassifiedLine[];
	readonly lockfileStop: string;
}): RotationIssue {
	const major = parseVersion(input.version).major;
	const marker = `<!-- release-automation:rotation:v${major} -->`;
	return {
		marker,
		title: `Rotate the release lines after v${input.version}`,
		body: [
			marker,
			'',
			`v${input.version} was published on ${input.publishedAt.toISOString()}.`,
			'',
			'### Verified on the registry',
			'',
			...input.verified.map((entry) => `- ${entry}`),
			'',
			'### Release lines',
			'',
			...input.lines.map((line) => lineItem(line)),
			'',
			'### Lock file maintenance of the older lines',
			'',
			input.lockfileStop,
			'',
			'### What is left',
			'',
			'Hand this Issue to an agent with the `major-rotation` skill. It updates the lines file, Renovate, the workflows, the Nightly, `SECURITY.md`, the documents and the rulesets for the new lines.',
			'',
			'Close this Issue when every change is applied and verified.',
			'',
		].join('\n'),
	};
}

/**
 * Returns `renovate.json` with lock file maintenance stopped on the given
 * branches (on top of the branches already stopped), through the rule
 * {@link LOCKFILE_STOP_RULE}. Applying it twice gives the same result.
 * @param renovate - The parsed `renovate.json`
 * @param branches - The branches to stop
 * @returns The new configuration
 * @example
 * withLockfileStop({ packageRules: [] }, ['v4']).packageRules;
 * // [{ description: LOCKFILE_STOP_RULE, matchBaseBranches: ['v4'], matchUpdateTypes: ['lockFileMaintenance'], enabled: false }]
 */
export function withLockfileStop(
	renovate: Readonly<Record<string, unknown>>,
	branches: readonly string[],
): Record<string, unknown> {
	const { rules, index, stopped } = lockfileStop(renovate);
	const rule = stopRule([...stopped, ...branches]);
	return {
		...renovate,
		packageRules: index === -1 ? [...rules, rule] : rules.with(index, rule),
	};
}

/**
 * Makes the change of {@link withLockfileStop} in the text of `renovate.json`
 * and leaves the rest of the text as it is.
 *
 * The text is not parsed and written again: `JSON.stringify` puts every array
 * on several lines, the formatters of the repositories put a short one on one
 * line, and the bot's commit goes through neither. The Release PR would fail
 * the formatting check, and no one can fix it by hand, because its content has
 * to equal what the generation gives (`withVersion` does the same for `lerna.json`).
 * @param text - The text of `renovate.json`
 * @param branches - The branches to stop
 * @returns The new text
 * @throws {Error} When the text is not JSON, or the result does not hold what {@link withLockfileStop} gives
 * @example
 * withLockfileStopText(readFileSync('.github/renovate.json', 'utf8'), ['v4']);
 */
export function withLockfileStopText(text: string, branches: readonly string[]): string {
	const renovate = JSON.parse(text) as Record<string, unknown>;
	const { index, stopped } = lockfileStop(renovate);
	const indent = /^([\t ]+)"/m.exec(text)?.[1] ?? '\t';
	const rule = renderRule(stopRule([...stopped, ...branches]), indent);
	const result = insertRule(text, rule, index, indent);
	if (!isDeepStrictEqual(JSON.parse(result), withLockfileStop(renovate, branches))) {
		throw new Error(
			`renovate.json cannot take the rule "${LOCKFILE_STOP_RULE}" without being written again`,
		);
	}
	return result;
}

/**
 * Finds the rule that stops the lock file maintenance.
 * @param renovate - The parsed `renovate.json`
 * @returns The package rules, the index of the rule in them (`-1` without one) and the branches it names
 */
function lockfileStop(renovate: Readonly<Record<string, unknown>>): {
	readonly rules: readonly Record<string, unknown>[];
	readonly index: number;
	readonly stopped: readonly string[];
} {
	const rules = Array.isArray(renovate['packageRules'])
		? (renovate['packageRules'] as Record<string, unknown>[])
		: [];
	const index = rules.findIndex((rule) => rule['description'] === LOCKFILE_STOP_RULE);
	const branches = rules[index]?.['matchBaseBranches'];
	return { rules, index, stopped: Array.isArray(branches) ? (branches as string[]) : [] };
}

/**
 * @param branches - The branches to stop; repeated ones count once
 * @returns The rule
 */
function stopRule(branches: readonly string[]) {
	return {
		description: LOCKFILE_STOP_RULE,
		matchBaseBranches: [...new Set(branches)].toSorted(),
		matchUpdateTypes: ['lockFileMaintenance'],
		enabled: false,
	};
}

/**
 * Writes a rule the way the formatters do: a field per line, an array on one line.
 * @param rule - The rule
 * @param indent - One level of indentation
 * @returns The text, without the indentation of its first line
 */
function renderRule(rule: Readonly<Record<string, unknown>>, indent: string): string {
	const fields = Object.entries(rule).map(([key, value]) => {
		const text = Array.isArray(value)
			? `[${value.map((item) => JSON.stringify(item)).join(', ')}]`
			: JSON.stringify(value);
		return `${indent.repeat(3)}${JSON.stringify(key)}: ${text}`;
	});
	return `{\n${fields.join(',\n')}\n${indent.repeat(2)}}`;
}

/**
 * @param text - The text of `renovate.json`
 * @param rule - The rule as {@link renderRule} writes it
 * @param index - The index of the rule it replaces, or `-1` to add it after the last one
 * @param indent - One level of indentation
 * @returns The new text
 */
function insertRule(text: string, rule: string, index: number, indent: string): string {
	const replace = (start: number, end: number, by: string) =>
		`${text.slice(0, start)}${by}${text.slice(end)}`;
	const array = `[\n${indent.repeat(2)}${rule}\n${indent}]`;
	const root = text.indexOf('{');
	const fields = jsonEntries(text, root);
	const packageRules = fields.find(({ key }) => key === 'packageRules');
	if (packageRules === undefined) {
		const field = `\n${indent}"packageRules": ${array}`;
		const last = fields.at(-1);
		return last === undefined
			? replace(root, text.lastIndexOf('}') + 1, `{${field}\n}`)
			: replace(last.end, last.end, `,${field}`);
	}
	const rules = jsonEntries(text, packageRules.start);
	const first = rules[0];
	if (
		first !== undefined &&
		!text.slice(packageRules.start, first.start).includes('\n')
	) {
		// The rules are on the line of the bracket. The formatters keep that only
		// while none of them takes several lines, and the new one does.
		const texts = rules.map(({ start, end }) => text.slice(start, end));
		const all = index === -1 ? [...texts, rule] : texts.with(index, rule);
		return replace(
			packageRules.start,
			packageRules.end,
			`[\n${all.map((item) => `${indent.repeat(2)}${item}`).join(',\n')}\n${indent}]`,
		);
	}
	const replaced = rules[index];
	if (replaced !== undefined) {
		return replace(replaced.start, replaced.end, rule);
	}
	const last = rules.at(-1);
	return last === undefined
		? replace(packageRules.start, packageRules.end, array)
		: replace(last.end, last.end, `,\n${indent.repeat(2)}${rule}`);
}
