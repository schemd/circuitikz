import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { runSuites } from '../scripts/mutation-run.mjs';

/**
 * The mutation gate's verdicts, checked on one-test files whose outcome is
 * known. The checks read the structure of vitest's JSON report and the name of
 * its timeout error, never the wording of a message, so a vitest update that
 * rewords one cannot change a verdict, and one that renames the error fails here.
 */
const fixtures = new URL('./fixtures/mutation/', import.meta.url);

// Each test starts vitest, which takes seconds on a busy machine.
describe('mutation verdicts', { timeout: 30_000 }, () => {
	it('passes a green run', async () => {
		expect(await runSuites(fixtures, ['passes.test.mjs'])).toMatchObject({ verdict: 'passed' });
	});

	it.each([['asserts.test.mjs'], ['throws.test.mjs'], ['times-out.test.mjs', 'asserts.test.mjs']].map((files) => [files.join(' + '), files]))('counts any failing test as a kill: %s', async (_, files) => {
		expect(await runSuites(fixtures, files)).toMatchObject({ verdict: 'killed' });
	});

	// Beside other runs a test can run out of time on a mutant it does not catch.
	it.each([['times-out.test.mjs'], ['times-out.test.mjs', 'passes.test.mjs']].map((files) => [files.join(' + '), files]))('reports failures that are all a lack of time as a timeout: %s', async (_, files) => {
		expect(await runSuites(fixtures, files)).toMatchObject({ verdict: 'timeout' });
	});

	// Vitest gives a test 5 seconds unless it sets its own limit, and a good test can need more on a busy machine.
	it('holds a test that sets no limit of its own to the limit of the run', async () => {
		expect(await runSuites(new URL('./short-limit/', fixtures), ['slow.test.mjs'])).toMatchObject({ verdict: 'passed' });
	});

	// The run has to outlive a test that waits for ever, or the wrong results beside it are never reported.
	it('counts a failing test beside one that waits for ever as a kill', async () => {
		expect(await runSuites(fixtures, ['waits.test.mjs', 'asserts.test.mjs'], { limit: 12_000 })).toMatchObject({ verdict: 'killed' });
	});

	// The gate stops on a baseline that is not green, and this is all it can say about why.
	it('names each test that failed, and why', async () => {
		const { output } = await runSuites(fixtures, ['times-out.test.mjs', 'asserts.test.mjs', 'passes.test.mjs']);
		expect(output.split('\n').filter((line) => line.startsWith('FAILED'))).toEqual([
			expect.stringMatching(/^FAILED {2}.*asserts\.test\.mjs > .+: AssertionError/),
			expect.stringMatching(/^FAILED {2}.*times-out\.test\.mjs > never settles: TestTimeoutError/)
		]);
	});

	it('reports a run that outlives its limit as a timeout', async () => {
		expect(await runSuites(fixtures, ['hangs.test.mjs'], { limit: 1_500 })).toMatchObject({ verdict: 'timeout' });
	});

	// Runs that block would leave one mutant at a time under way, however many sandboxes there are.
	it('leaves this process free while it waits', async () => {
		let turns = 0;
		const timer = setInterval(() => turns++, 10);
		await runSuites(fixtures, ['passes.test.mjs']);
		clearInterval(timer);
		expect(turns).toBeGreaterThan(5);
	});

	it.each([['cannot-load.test.mjs'], ['empty.test.mjs'], ['passes.test.mjs', 'cannot-load.test.mjs'], ['unhandled.test.mjs']].map((files) => [files.join(' + '), files]))(
		'stops on a run that proves nothing: %s',
		async (_, files) => {
			await expect(runSuites(fixtures, files)).rejects.toThrow(/proves nothing/);
		}
	);

	it('stops when vitest writes no report', async () => {
		await expect(runSuites(new URL('./no-report/', fixtures), ['unreached.test.mjs'])).rejects.toThrow(/proves nothing: vitest wrote no report/);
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
