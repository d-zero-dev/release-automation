import { describe, expect, test } from 'vitest';

import { hideTagsEnv, pushArgs } from './git.js';

describe('pushArgs', () => {
	test('clears the header actions/checkout leaves, so the token of the URL is the credential', () => {
		expect(pushArgs('ghs_x', 'o/r', 'HEAD:refs/heads/release/dev')).toEqual([
			'-c',
			'http.https://github.com/.extraheader=',
			'push',
			'--force',
			'https://x-access-token:ghs_x@github.com/o/r.git',
			'HEAD:refs/heads/release/dev',
		]);
	});

	test('the reset comes before the subcommand, where git reads configuration options', () => {
		const args = pushArgs('ghs_x', 'o/r', 'HEAD:refs/heads/b');
		expect(args.indexOf('http.https://github.com/.extraheader=')).toBeLessThan(
			args.indexOf('push'),
		);
	});
});

describe('hideTagsEnv', () => {
	test('excludes exactly the tags from the decorations, each as a full ref name', () => {
		expect(hideTagsEnv(['v5.5.1', 'v5.5.2'])).toEqual({
			GIT_CONFIG_COUNT: '2',
			GIT_CONFIG_KEY_0: 'log.excludeDecoration',
			GIT_CONFIG_VALUE_0: 'refs/tags/v5.5.1',
			GIT_CONFIG_KEY_1: 'log.excludeDecoration',
			GIT_CONFIG_VALUE_1: 'refs/tags/v5.5.2',
		});
	});

	test('adds to the configuration the environment already passes instead of replacing it', () => {
		expect(hideTagsEnv(['v5.5.2'], '3')).toEqual({
			GIT_CONFIG_COUNT: '4',
			GIT_CONFIG_KEY_3: 'log.excludeDecoration',
			GIT_CONFIG_VALUE_3: 'refs/tags/v5.5.2',
		});
	});

	test('sets nothing when there is no tag to hide', () => {
		expect(hideTagsEnv([], '3')).toEqual({});
	});
});
