import type { GitHub } from '../io/github.js';

import { describe, expect, test } from 'vitest';

import { successfulNightlies } from './runs.js';

describe('the runs of the Nightly', () => {
	test('the Nightly works while a run that its schedule or a person started succeeds', async () => {
		const updatedAt: Record<string, string> = {
			schedule: '2026-11-24T00:00:00Z',
			workflow_dispatch: '2026-11-25T00:00:00Z',
		};
		const gh = {
			rest: (_method: string, path: string) => {
				expect(path).toContain('&status=success&');
				const event = /[?&]event=([^&]+)/.exec(path)?.[1] ?? '';
				return Promise.resolve({
					workflow_runs:
						updatedAt[event] === undefined ? [] : [{ updated_at: updatedAt[event] }],
				});
			},
		} as unknown as GitHub;
		await expect(successfulNightlies(gh)).resolves.toEqual([
			{ finishedAt: new Date('2026-11-25T00:00:00Z') },
			{ finishedAt: new Date('2026-11-24T00:00:00Z') },
		]);
		delete updatedAt['workflow_dispatch'];
		await expect(successfulNightlies(gh)).resolves.toEqual([
			{ finishedAt: new Date('2026-11-24T00:00:00Z') },
		]);
	});
});
