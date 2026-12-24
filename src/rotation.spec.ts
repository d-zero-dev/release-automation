import type { ClassifiedLine } from './classify.js';

import { describe, expect, test } from 'vitest';

import { LOCKFILE_STOP_RULE } from './lines-check.js';
import {
	eolIssues,
	isFirstStableOfMajor,
	lockfileStopResult,
	rotationIssue,
	withLockfileStop,
	withLockfileStopText,
} from './rotation.js';

const v3: ClassifiedLine = {
	branch: 'v3',
	role: 'previous',
	major: 3,
	publishBranch: 'v3',
	stage: 'stable',
	phase: 'security',
	successorStable: new Date('2026-04-01T00:00:00Z'),
	supportEnd: new Date('2027-04-01T00:00:00Z'),
};

describe('eolIssues', () => {
	test('opens 14 days before the end', () => {
		expect(eolIssues([v3], new Date('2027-03-17T23:59:59Z'))).toEqual([]);
		const [issue] = eolIssues([v3], new Date('2027-03-18T00:00:00Z'));
		expect(issue?.marker).toBe('<!-- release-automation:eol:v3:2027-04-01 -->');
		expect(issue?.body.startsWith(issue.marker)).toBe(true);
	});

	test('a line without a stable successor has no end', () => {
		expect(
			eolIssues(
				[{ ...v3, supportEnd: null, phase: 'fixes' }],
				new Date('2099-01-01T00:00:00Z'),
			),
		).toEqual([]);
	});
});

describe('isFirstStableOfMajor', () => {
	test.each([
		['5.0.0', ['v4.2.0'], true],
		['5.0.1', ['v4.2.0', 'v5.0.0'], false],
		['5.0.0-rc.1', ['v4.2.0'], false],
		['1.0.0', ['v0.25.1'], true],
	])('%s after %j is %s', (version, tags, expected) => {
		expect(isFirstStableOfMajor(version, tags)).toBe(expected);
	});
});

describe('withLockfileStop', () => {
	test('adds the rule, then extends it, and is idempotent', () => {
		const once = withLockfileStop({ packageRules: [{ matchPackageNames: ['a'] }] }, [
			'v4',
		]);
		expect(once['packageRules']).toEqual([
			{ matchPackageNames: ['a'] },
			{
				description: LOCKFILE_STOP_RULE,
				matchBaseBranches: ['v4'],
				matchUpdateTypes: ['lockFileMaintenance'],
				enabled: false,
			},
		]);
		const twice = withLockfileStop(once, ['v5', 'v4']);
		expect(twice['packageRules']).toEqual([
			{ matchPackageNames: ['a'] },
			{
				description: LOCKFILE_STOP_RULE,
				matchBaseBranches: ['v4', 'v5'],
				matchUpdateTypes: ['lockFileMaintenance'],
				enabled: false,
			},
		]);
		expect(withLockfileStop(twice, ['v5'])).toEqual(twice);
	});
});

describe('isFirstStableOfMajor on a run started again, and on the first release of all', () => {
	test.each([
		['its own tag is there already', '5.0.0', ['v4.2.0', 'v5.0.0'], true],
		['a later patch of the major', '5.0.1', ['v4.2.0', 'v5.0.0', 'v5.0.1'], false],
		['nothing was released before', '0.0.1', [], false],
		['nothing but its own tag', '0.0.1', ['v0.0.1'], false],
	])('%s', (_name, version, tags, expected) => {
		expect(isFirstStableOfMajor(version, tags)).toBe(expected);
	});
});

describe('lockfileStopResult', () => {
	test('names the branches of the rule', () => {
		const renovate = withLockfileStop({ packageRules: [] }, ['v4', 'v3']);
		expect(lockfileStopResult(renovate)).toBe(
			'Stopped on `v3`, `v4` (in `.github/renovate.json`).',
		);
	});

	test('says so when there is no rule', () => {
		expect(lockfileStopResult({ packageRules: [{ matchBaseBranches: ['v4'] }] })).toBe(
			'No previous line had lock file maintenance to stop.',
		);
		expect(lockfileStopResult({})).toBe(
			'No previous line had lock file maintenance to stop.',
		);
	});
});

describe('rotationIssue', () => {
	test('names every line and what it takes after the release', () => {
		const line = { ...v3, supportEnd: null, successorStable: null, phase: null };
		const { body, marker } = rotationIssue({
			version: '5.0.0',
			publishedAt: new Date('2026-12-24T00:00:00Z'),
			verified: ['@x/a@5.0.0 (latest)'],
			lines: [
				{ ...line, branch: 'dev', role: 'current', major: 5, publishBranch: 'main' },
				{ ...line, branch: 'v6', role: 'next', major: 6, publishBranch: 'v6' },
				{ ...v3, branch: 'v4', major: 4, supportEnd: new Date('2027-12-24T00:00:00Z') },
				{ ...v3, phase: 'fixes', supportEnd: null },
				{ ...v3, branch: 'v2', major: 2, phase: 'ended' },
			],
			lockfileStop: 'Stopped on `v4`.',
		});
		expect(body.startsWith(marker)).toBe(true);
		expect(body).toContain(
			[
				'### Release lines',
				'',
				'- `dev`: current line (v5), published from `main`',
				'- `v6`: next line (v6)',
				'- `v4`: previous line (v4), takes security fixes only; support ends on 2027-12-24',
				'- `v3`: previous line (v3), takes bug fixes and security fixes',
				'- `v2`: previous line (v2), support ended on 2027-04-01; it is still in the lines file',
				'',
			].join('\n'),
		);
	});
});

describe('withLockfileStopText', () => {
	const RENOVATE = `{
\t"extends": ["config:recommended"],
\t"packageRules": [
\t\t{
\t\t\t"matchDepTypes": ["devDependencies"],
\t\t\t"description": "a \\"quoted\\" ] and }"
\t\t}
\t],
\t"prHourlyLimit": 0
}
`;
	const RULE = `\t\t{
\t\t\t"description": "${LOCKFILE_STOP_RULE}",
\t\t\t"matchBaseBranches": ["v4"],
\t\t\t"matchUpdateTypes": ["lockFileMaintenance"],
\t\t\t"enabled": false
\t\t}`;

	test('adds the rule after the last one and leaves every other line as it is', () => {
		expect(withLockfileStopText(RENOVATE, ['v4'])).toBe(
			RENOVATE.replace('\t\t}\n\t],', `\t\t},\n${RULE}\n\t],`),
		);
	});

	test('changes only the branches of a rule that is there, and is idempotent', () => {
		const once = withLockfileStopText(RENOVATE, ['v4']);
		const twice = withLockfileStopText(once, ['v5']);
		expect(twice).toBe(once.replace('["v4"]', '["v4", "v5"]'));
		expect(withLockfileStopText(twice, ['v4', 'v5'])).toBe(twice);
	});

	test('puts the rules on lines of their own when they were on the line of the bracket', () => {
		const inline = (rules: string) => `{\n\t"packageRules": [${rules}]\n}\n`;
		expect(withLockfileStopText(inline('{ "enabled": true }, {}'), ['v4'])).toBe(
			inline(`\n\t\t{ "enabled": true },\n\t\t{},\n${RULE}\n\t`),
		);
		const stopped = `{ "description": "${LOCKFILE_STOP_RULE}", "matchBaseBranches": ["v4"] }`;
		expect(withLockfileStopText(inline(`${stopped}, {}`), ['v4'])).toBe(
			inline(`\n${RULE},\n\t\t{}\n\t`),
		);
	});

	test('stops when the text says something else than what it parses to', () => {
		// The last of two keys counts, and the first is the one found in the text.
		const text = '{\n\t"packageRules": [],\n\t"packageRules": []\n}\n';
		expect(() => withLockfileStopText(text, ['v4'])).toThrow(
			'without being written again',
		);
	});

	test('keeps the indentation of the file', () => {
		const spaces = RENOVATE.replaceAll('\t', '  ');
		expect(withLockfileStopText(spaces, ['v4'])).toBe(
			withLockfileStopText(RENOVATE, ['v4']).replaceAll('\t', '  '),
		);
	});

	test.each([
		['an empty array', '{\n\t"packageRules": []\n}\n'],
		['no packageRules', '{\n\t"extends": ["a"]\n}\n'],
		['an empty object', '{}\n'],
	])('takes %s', (_name, text) => {
		const result = withLockfileStopText(text, ['v4']);
		expect(result).toContain(`\t"packageRules": [\n${RULE}\n\t]\n}\n`);
		expect(JSON.parse(result)).toEqual(
			withLockfileStop(JSON.parse(text) as Record<string, unknown>, ['v4']),
		);
	});
});
