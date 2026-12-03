import { describe, expect, test } from 'vitest';

import { releasedVersion } from './released-version.js';

describe('releasedVersion', () => {
	test.each([
		['chore(release): v1.2.3', '1.2.3'],
		['chore(release): v6.0.0-alpha.1', '6.0.0-alpha.1'],
		['chore(release): v1.2.3 (#45)', '1.2.3'],
	])('reads the version of %s', (subject, version) => {
		expect(releasedVersion(subject)).toBe(version);
	});

	test.each([
		'chore(release): publish',
		'chore(release): v1.2.3 rollback',
		'Revert "chore(release): v1.2.3"',
		'fix: chore(release): v1.2.3',
		'chore(release): v',
		'',
	])('is null for %j', (subject) => {
		expect(releasedVersion(subject)).toBeNull();
	});
});
