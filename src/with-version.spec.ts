import { describe, expect, test } from 'vitest';

import { withVersion } from './with-version.js';

const LERNA_JSON = `{
\t"lerna": "8.1.2",
\t"version": "5.4.2",
\t"npmClient": "yarn",
\t"packages": ["packages/@d-zero/*"],
\t"command": {
\t\t"version": {
\t\t\t"message": "chore(release): publish %s"
\t\t}
\t}
}
`;

const LERNA_JSON_5_5_0 = `{
\t"lerna": "8.1.2",
\t"version": "5.5.0",
\t"npmClient": "yarn",
\t"packages": ["packages/@d-zero/*"],
\t"command": {
\t\t"version": {
\t\t\t"message": "chore(release): publish %s"
\t\t}
\t}
}
`;

describe('withVersion', () => {
	test('changes the version and nothing else: tabs, an inline array, a nested `version` object and the final newline stay', () => {
		expect(withVersion(LERNA_JSON, '5.5.0', 'lerna.json')).toBe(LERNA_JSON_5_5_0);
	});

	test('keeps a file without a final newline as it is', () => {
		expect(withVersion('{"version":"1.0.0"}', '1.0.1', 'lerna.json')).toBe(
			'{"version":"1.0.1"}',
		);
	});

	test('keeps CRLF line endings and the spacing around the colon, also across lines', () => {
		expect(
			withVersion('{\r\n  "version" : "1.0.0"\r\n}\r\n', '1.0.1', 'package.json'),
		).toBe('{\r\n  "version" : "1.0.1"\r\n}\r\n');
		expect(withVersion('{\n"version"\n:\n"1.0.0"\n}', '1.0.1', 'package.json')).toBe(
			'{\n"version"\n:\n"1.0.1"\n}',
		);
	});

	test('writes a prerelease version', () => {
		expect(withVersion(LERNA_JSON, '6.0.0-alpha.1', 'lerna.json')).toContain(
			'"version": "6.0.0-alpha.1"',
		);
	});

	test('writes the version as it is, without reading it as a replacement pattern', () => {
		expect(withVersion('{"version":"1.0.0"}', '1.0.0-$1', 'lerna.json')).toBe(
			'{"version":"1.0.0-$1"}',
		);
	});

	test('accepts a text that already has the version', () => {
		expect(withVersion(LERNA_JSON_5_5_0, '5.5.0', 'lerna.json')).toBe(LERNA_JSON_5_5_0);
	});

	test('does not match an escaped `"version"` inside a string', () => {
		const text = '{"note":"say \\"version\\": \\"1\\"","version":"1.0.0"}';
		expect(withVersion(text, '1.1.0', 'package.json')).toBe(
			'{"note":"say \\"version\\": \\"1\\"","version":"1.1.0"}',
		);
	});

	test('changes the version of a package.json that has a nested version after it', () => {
		const manifest = `{\n\t"name": "x",\n\t"version": "1.2.3",\n\t"config": { "version": "9.9.9" }\n}\n`;
		expect(withVersion(manifest, '1.3.0', 'package.json')).toBe(
			`{\n\t"name": "x",\n\t"version": "1.3.0",\n\t"config": { "version": "9.9.9" }\n}\n`,
		);
	});

	test('refuses a text that has no version string, and names the file', () => {
		expect(() => withVersion('{"name":"x"}', '1.0.0', 'lerna.json')).toThrow(
			'lerna.json has no top-level "version"',
		);
	});

	test('refuses a version that is not a string', () => {
		expect(() => withVersion('{"version":1}', '1.0.0', 'lerna.json')).toThrow(
			'no top-level "version"',
		);
	});

	test('refuses a text whose first version string is not the top-level one', () => {
		const text = '{"scripts":{"version":"echo"},"version":"1.0.0"}';
		expect(() => withVersion(text, '1.1.0', 'package.json')).toThrow(
			'package.json has no top-level "version"',
		);
	});

	test('refuses a text that is not JSON, and names the file', () => {
		expect(() => withVersion('{"version":"1.0.0",}', '1.0.1', 'lerna.json')).toThrow(
			'lerna.json is not JSON',
		);
	});
});
