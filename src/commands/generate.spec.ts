import type { ClassifiedLine } from '../classify.js';
import type { LocalGit } from '../io/git.js';

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runShell } from '../io/exec.js';

import { generateRelease } from './generate.js';

vi.mock('../io/exec.js', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	runShell: vi.fn(),
}));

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

const LINE = {
	branch: 'dev',
	role: 'current',
	publishBranch: 'main',
	major: 5,
} as ClassifiedLine;

let dir: string;

/**
 * @returns A git over the temporary directory that reports one `fix` commit
 */
function fakeGit(): LocalGit {
	return {
		cwd: dir,
		show: (_rev: string, file: string) => readFileSync(path.join(dir, file), 'utf8'),
		messages: () => [{ sha: 'abcdef0123', message: 'fix: x' }],
	} as unknown as LocalGit;
}

/**
 * Stands in for `lerna version`, which writes lerna.json again as the nx
 * `writeJsonFile` does: two spaces, no final newline.
 * @param command - The shell command that runs
 */
function runLerna(command: string): void {
	if (!command.startsWith('yarn lerna version')) {
		return;
	}
	const file = path.join(dir, 'lerna.json');
	const json = JSON.parse(readFileSync(file, 'utf8')) as { version: string };
	json.version = /lerna version (\S+)/.exec(command)?.[1] ?? '';
	writeFileSync(file, JSON.stringify(json, null, 2));
}

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'ra-generate-'));
	vi.mocked(runShell).mockReset();
	vi.mocked(runShell).mockImplementation(runLerna);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe('generateRelease in Lerna fixed mode', () => {
	test('leaves lerna.json as the repository has it, with only the version changed', () => {
		writeFileSync(path.join(dir, 'lerna.json'), LERNA_JSON);
		const result = generateRelease({
			git: fakeGit(),
			mode: 'lerna-fixed',
			line: LINE,
			lines: [LINE],
			baseline: 'origin/main',
			promote: null,
			now: new Date('2026-12-03T00:00:00Z'),
		});
		expect(result).toEqual({
			ok: true,
			version: '5.4.3',
			message: 'chore(release): v5.4.3',
		});
		expect(readFileSync(path.join(dir, 'lerna.json'), 'utf8')).toBe(
			LERNA_JSON.replace('"5.4.2"', '"5.4.3"'),
		);
	});

	test('stops when lerna finds nothing to give the version to', () => {
		writeFileSync(path.join(dir, 'lerna.json'), LERNA_JSON);
		vi.mocked(runShell).mockImplementation(() => {});
		const result = generateRelease({
			git: fakeGit(),
			mode: 'lerna-fixed',
			line: LINE,
			lines: [LINE],
			baseline: 'origin/main',
			promote: null,
			now: new Date('2026-12-03T00:00:00Z'),
		});
		expect(result).toEqual({
			ok: false,
			reason: expect.stringContaining('command.version.forcePublish'),
		});
		expect(readFileSync(path.join(dir, 'lerna.json'), 'utf8')).toBe(LERNA_JSON);
	});

	test('stops before lerna runs when lerna.json cannot take the version', () => {
		const text = '{"command":{"version":"x"},"version":"5.4.2"}';
		writeFileSync(path.join(dir, 'lerna.json'), text);
		const result = generateRelease({
			git: fakeGit(),
			mode: 'lerna-fixed',
			line: LINE,
			lines: [LINE],
			baseline: 'origin/main',
			promote: null,
			now: new Date('2026-12-03T00:00:00Z'),
		});
		expect(result).toEqual({
			ok: false,
			reason: expect.stringContaining('lerna.json has no top-level "version"'),
		});
		expect(vi.mocked(runShell)).not.toHaveBeenCalled();
		expect(readFileSync(path.join(dir, 'lerna.json'), 'utf8')).toBe(text);
	});
});

describe('generateRelease for the first stable release of a major', () => {
	test('stops the lock file maintenance of the older line without touching the rest of renovate.json', () => {
		const renovate = `{
\t"packageRules": [
\t\t{
\t\t\t"matchDepTypes": ["devDependencies"],
\t\t\t"automerge": true
\t\t}
\t]
}
`;
		mkdirSync(path.join(dir, '.github'));
		writeFileSync(path.join(dir, '.github/renovate.json'), renovate);
		writeFileSync(
			path.join(dir, 'lerna.json'),
			LERNA_JSON.replace('"5.4.2"', '"5.0.0-rc.0"'),
		);
		const older = {
			branch: 'v4',
			role: 'previous',
			publishBranch: 'v4',
			major: 4,
			phase: 'fixes',
		} as ClassifiedLine;
		const result = generateRelease({
			git: fakeGit(),
			mode: 'lerna-fixed',
			line: LINE,
			lines: [LINE, older],
			baseline: 'origin/main',
			promote: 'stable',
			now: new Date('2026-12-24T00:00:00Z'),
		});
		expect(result).toMatchObject({ ok: true, version: '5.0.0' });
		const written = readFileSync(path.join(dir, '.github/renovate.json'), 'utf8');
		expect(written.startsWith(renovate.slice(0, renovate.indexOf('\n\t]')))).toBe(true);
		expect(written).toContain('"matchBaseBranches": ["v4"]');
	});
});
