import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { redact, run, runShell } from './exec.js';

describe('redact', () => {
	test('hides the token in a remote URL', () => {
		expect(
			redact('git push https://x-access-token:ghs_secret@github.com/o/r.git HEAD'),
		).toBe('git push https://x-access-token:***@github.com/o/r.git HEAD');
	});

	test('leaves a URL without credentials alone', () => {
		expect(redact('https://github.com/o/r.git')).toBe('https://github.com/o/r.git');
	});
});

describe('run', () => {
	test('a failed command does not repeat a token from its arguments', () => {
		let message = '';
		try {
			run(
				'git',
				['ls-remote', 'https://x-access-token:ghs_secret@invalid.invalid/o/r.git'],
				{
					cwd: process.cwd(),
					env: { GIT_TERMINAL_PROMPT: '0' },
				},
			);
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
		}
		expect(message).toContain('x-access-token:***@');
		expect(message).not.toContain('ghs_secret');
	});
});

describe('runShell', () => {
	test('adds the variables to the environment of the command and keeps the rest of it', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'ra-exec-'));
		try {
			runShell('echo "$RA_TEST_ADDED:${PATH:+kept}" > out.txt', dir, {
				RA_TEST_ADDED: 'added',
			});
			expect(readFileSync(path.join(dir, 'out.txt'), 'utf8')).toBe('added:kept\n');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
