import type { PublishMode } from './types.js';

import { describe, expect, test } from 'vitest';

import { isPublishLeftOver } from './publish-left-over.js';

const RELEASED = {
	isCurrent: false,
	version: '1.2.3',
	tags: ['v1.2.2', 'v1.2.3'],
	releasedVersions: ['1.2.2', '1.2.3'],
} as const;

/** The start version of a new line: set by a person, never released. */
const START = {
	version: '6.0.0-alpha.0',
	tags: ['v5.4.2'],
	releasedVersions: ['5.4.2'],
	registryVersions: ['5.4.2'],
} as const;

describe('isPublishLeftOver', () => {
	test.each<PublishMode>(['npm-single', 'lerna-fixed'])(
		'%s: a tagged version missing from the registry is left over',
		(mode) => {
			expect(isPublishLeftOver({ ...RELEASED, mode, registryVersions: ['1.2.2'] })).toBe(
				true,
			);
		},
	);

	test.each<PublishMode>(['npm-single', 'lerna-fixed'])(
		'%s: a version the registry has is not left over',
		(mode) => {
			expect(
				isPublishLeftOver({ ...RELEASED, mode, registryVersions: ['1.2.2', '1.2.3'] }),
			).toBe(false);
		},
	);

	test.each<PublishMode>(['npm-single', 'lerna-fixed'])(
		'%s: a release commit without its tag, missing from the registry, is left over: the publish stopped before it tagged',
		(mode) => {
			expect(
				isPublishLeftOver({
					...RELEASED,
					mode,
					tags: ['v1.2.2'],
					registryVersions: ['1.2.2'],
				}),
			).toBe(true);
		},
	);

	test.each<PublishMode>(['npm-single', 'lerna-fixed', 'custom'])(
		'%s: the start version of a line that is not the current one is not left over',
		(mode) => {
			expect(isPublishLeftOver({ ...START, mode, isCurrent: false })).toBe(false);
		},
	);

	test.each<PublishMode>(['npm-single', 'lerna-fixed'])(
		'%s: on the current line a version missing from the registry is left over, with or without a release commit',
		(mode) => {
			expect(isPublishLeftOver({ ...START, mode, isCurrent: true })).toBe(true);
		},
	);

	test.each<PublishMode>(['npm-single', 'lerna-fixed'])(
		'%s: a package the registry does not know is not left over',
		(mode) => {
			expect(isPublishLeftOver({ ...RELEASED, mode, registryVersions: null })).toBe(
				false,
			);
		},
	);

	test('custom: a release commit without its tag is left over, whatever the registry says', () => {
		expect(
			isPublishLeftOver({
				...RELEASED,
				mode: 'custom',
				tags: ['v1.2.2'],
				registryVersions: null,
			}),
		).toBe(true);
	});

	test('custom: a version with its tag is complete', () => {
		expect(
			isPublishLeftOver({ ...RELEASED, mode: 'custom', registryVersions: null }),
		).toBe(false);
	});

	test('custom: on the current line a version without its tag is left over', () => {
		expect(isPublishLeftOver({ ...START, mode: 'custom', isCurrent: true })).toBe(true);
	});

	test('lerna-independent: a package missing from the registry is left over: the release commit does not name versions', () => {
		expect(
			isPublishLeftOver({
				mode: 'lerna-independent',
				isCurrent: true,
				version: '1.2.3',
				tags: ['pkg@1.2.3'],
				releasedVersions: [],
				registryVersions: ['1.2.2'],
			}),
		).toBe(true);
	});

	test('lerna-independent: a package the registry has is not left over', () => {
		expect(
			isPublishLeftOver({
				mode: 'lerna-independent',
				isCurrent: true,
				version: '1.2.3',
				tags: ['pkg@1.2.3'],
				releasedVersions: [],
				registryVersions: ['1.2.3'],
			}),
		).toBe(false);
	});
});
