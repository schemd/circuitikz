import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { runSuites, tryMutants } from '../scripts/mutation-run.mjs';

/** The time a run of the mutation gate has, what happens when it is not enough, and the module cache it uses (R-8.2.1). */
const fixtures = new URL('./fixtures/mutation/', import.meta.url);

// Each test starts vitest, which takes seconds on a busy machine.
describe('a run of the mutation gate', { timeout: 30_000 }, () => {
	// Several tests that wait for ever have to fit in a run, or it ends with no report of the wrong results beside them. A run
	// that is alone has a longer limit, and its tests with it: a good test can need more than vitest's 5 seconds, and a good hook more than its 10.
	it.each([[45_000, 5_000, 10_000], [300_000, 33_333, 66_667]])('gives a test that sets no limit a ninth of the run, and a hook two: %i ms, %i ms, %i ms', async (limit, test, hook) => {
		const { output } = await runSuites(fixtures, ['limit.test.mjs'], { limit });
		const said = /says its limit: Error: ([\d.]+) ms, hooks ([\d.]+) ms/.exec(output);
		expect(Number(said?.[1])).toBeCloseTo(test, -1);
		expect(Number(said?.[2])).toBeCloseTo(hook, -1);
	});

	it('reports a run that outlives its limit as a timeout', async () => {
		expect(await runSuites(fixtures, ['hangs.test.mjs'], { limit: 1_500 })).toMatchObject({ verdict: 'timeout' });
	});

	it('tries a mutant again alone when only a hook ran out of time, and lets it survive', async () => {
		const reported = [];
		const attempt = async (files, _, alone) => {
			vi.stubEnv('BUSY_FIXTURE', alone ? undefined : '1');
			try {
				return await runSuites(fixtures, files);
			} finally {
				vi.unstubAllEnvs();
			}
		};
		const results = await tryMutants([['busy.test.mjs']], ['the only sandbox'], attempt, (_, verdict) => reported.push(verdict));
		expect(reported).toEqual(['again', 'passed']);
		expect(results).toMatchObject([{ verdict: 'passed' }]);
	});

	// Runs that block would leave one mutant at a time under way, however many sandboxes there are.
	it('leaves this process free while it waits', async () => {
		let turns = 0;
		const timer = setInterval(() => turns++, 10);
		await runSuites(fixtures, ['passes.test.mjs']);
		clearInterval(timer);
		expect(turns).toBeGreaterThan(5);
	});

	/*
	 * Vitest keeps its transformed modules in node_modules/.vitest-cache, which every sandbox reaches through its link, and
	 * empties the whole cache when the lockfile is not the one it was filled under. A sandbox has no lockfile, so a run in the
	 * repository took modules away from one under way there, whose file then failed to load (#75).
	 */
	describe('the module cache', () => {
		/** A run that finds a cache to share, and what it leaves in it and in the one it is given. */
		async function caches(own) {
			const folder = await mkdtemp(join(tmpdir(), 'schemd-circuitikz-cache-'));
			vi.stubEnv('VITEST_FS_MODULE_CACHE_PATH', join(folder, 'shared'));
			try {
				expect(await runSuites(fixtures, ['passes.test.mjs'], own ? { cache: join(folder, 'own') } : {})).toMatchObject({ verdict: 'passed' });
				return await readdir(folder);
			} finally {
				vi.unstubAllEnvs();
				await rm(folder, { recursive: true, force: true });
			}
		}

		it('is the one the caller keeps for its sandbox', async () => expect(await caches(true)).toEqual(['own']));

		it('is thrown away with the run when the caller keeps none', async () => expect(await caches(false)).toEqual([]));
	});
});
