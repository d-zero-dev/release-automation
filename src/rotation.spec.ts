import type { ClassifiedLine } from './classify.js';

import { describe, expect, test } from 'vitest';

import { LOCKFILE_STOP_RULE } from './lines-check.js';
import {
	eolIssues,
	isFirstStableOfMajor,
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
