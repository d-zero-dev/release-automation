import { describe, expect, test } from 'vitest';

import { ageGateIssue, exactVersionEntry } from './age-gate.js';

const NOW = new Date('2026-01-10T00:00:00Z');
const OLD = '2026-01-01T00:00:00Z';
const NEW = '2026-01-09T00:00:00Z';

/**
 * A registry record with the publish times given.
 * @param times - Version to publish time
 * @returns The record
 */
function packument(times: Record<string, string>) {
	return { versions: Object.keys(times), distTags: {}, times };
}

describe('exactVersionEntry', () => {
	test.each([
		['foo@1.2.3', { name: 'foo', version: '1.2.3' }],
		['@scope/foo@1.2.3', { name: '@scope/foo', version: '1.2.3' }],
		['foo@1.2.3-beta.1', { name: 'foo', version: '1.2.3-beta.1' }],
	])('reads %s', (entry, expected) => {
		expect(exactVersionEntry(entry)).toEqual(expected);
	});

	test.each([
		'foo',
		'@scope/*',
		'@scope/foo',
		'foo@^1.2.3',
		'foo@~1.2.3',
		'foo@1.2',
		'foo@1.x',
		'foo@>=1.2.3',
		'foo@1.2.3 || 2.0.0',
		'foo@1.2.3+build',
		'foo@latest',
		'foo@npm:1.2.3',
		'',
	])('rejects %s', (entry) => {
		expect(exactVersionEntry(entry)).toBeNull();
	});

	test('rejects a value that is not a string', () => {
		expect(exactVersionEntry({ foo: '1.2.3' })).toBeNull();
		expect(exactVersionEntry(123)).toBeNull();
	});
});

describe('ageGateIssue', () => {
	test('asks to remove an exact version published three days ago or more', () => {
		expect(ageGateIssue('foo@1.2.3', packument({ '1.2.3': OLD }), NOW)).toEqual({
			marker: '<!-- release-automation:age-gate:foo@1.2.3 -->',
			title: 'Remove the age gate exception for foo@1.2.3',
			body: '<!-- release-automation:age-gate:foo@1.2.3 -->\n\n`foo@1.2.3` was published more than three days ago, so the age gate no longer holds it back. Remove it from `npmPreapprovedPackages` in `.yarnrc.yml`, check the lockfile, and pass the required CI.\n',
		});
	});

	test('keeps quiet about an exact version younger than three days', () => {
		expect(ageGateIssue('foo@1.2.3', packument({ '1.2.3': NEW }), NOW)).toBeNull();
	});

	test.each([
		'foo',
		'@scope/*',
		'foo@^1.2.3',
		'foo@1.2.3+build',
		'foo@latest',
		'foo@npm:1.2.3',
	])('asks to fix %s, which is not one exact version', (entry) => {
		const issue = ageGateIssue(entry, null, NOW);
		expect(issue?.marker).toBe(`<!-- release-automation:age-gate-format:${entry} -->`);
		expect(issue?.title).toBe(`Fix the age gate exception ${entry}`);
		expect(issue?.body).toContain('is not one package at one exact version');
	});

	test('asks to fix foo@1.2, whose version is no exact version the registry knows', () => {
		const issue = ageGateIssue('foo@1.2', packument({ '1.2.0': OLD }), NOW);
		expect(issue?.marker).toBe('<!-- release-automation:age-gate-format:foo@1.2 -->');
	});

	test('asks to fix an exact version the registry has not published', () => {
		const issue = ageGateIssue('foo@9.9.9', packument({ '1.2.3': OLD }), NOW);
		expect(issue?.marker).toBe('<!-- release-automation:age-gate-format:foo@9.9.9 -->');
		expect(issue?.body).toContain('names a version the npm registry has not published');
	});

	test('asks to fix an exact version of a package that was never published', () => {
		const issue = ageGateIssue('foo@1.2.3', null, NOW);
		expect(issue?.marker).toBe('<!-- release-automation:age-gate-format:foo@1.2.3 -->');
	});

	test('names a value that is not a string by its JSON', () => {
		expect(ageGateIssue({ foo: '1.2.3' }, null, NOW)?.title).toBe(
			'Fix the age gate exception {"foo":"1.2.3"}',
		);
	});
});
