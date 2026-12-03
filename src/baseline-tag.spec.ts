import { describe, expect, test } from 'vitest';

import { baselineTag } from './baseline-tag.js';

describe('baselineTag', () => {
	test("is the tag of the line's version once that version is released, though a stable tag is nearer", () => {
		expect(
			baselineTag({
				version: '6.0.0-alpha.1',
				tags: ['v5.4.2', 'v6.0.0-alpha.1'],
				nearestTag: 'v5.4.2',
			}),
		).toBe('v6.0.0-alpha.1');
	});

	test('is the exact tag of the version, not a longer tag that starts with it', () => {
		expect(
			baselineTag({
				version: '1.2.3',
				tags: ['v1.2.30', 'v1.2.2'],
				nearestTag: 'v1.2.2',
			}),
		).toBe('v1.2.2');
	});

	test('is the nearest stable tag before the first release of a line: its start version has no tag', () => {
		expect(
			baselineTag({
				version: '6.0.0-alpha.0',
				tags: ['v5.4.1', 'v5.4.2'],
				nearestTag: 'v5.4.2',
			}),
		).toBe('v5.4.2');
	});

	test('refuses a line with no tag to compare against, and says how to get the tags', () => {
		expect(() =>
			baselineTag({ version: '6.0.0-alpha.0', tags: [], nearestTag: null }),
		).toThrow('v6.0.0-alpha.0 and reaches no stable tag');
	});
});
