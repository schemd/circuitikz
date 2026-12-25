import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { runSuites, tryMutants } from '../scripts/mutation-run.mjs';

/**
 * The mutation gate's verdicts, checked on one-test files whose outcome is
 * known. The checks read the structure of vitest's JSON report and the name of
 * its timeout errors, never the wording of a message, so a vitest update that
 * rewords one cannot change a verdict, and one that renames an error fails here.
 */
const fixtures = new URL('./fixtures/mutation/', import.meta.url);

// Each test starts vitest, which takes seconds on a busy machine.
describe('mutation verdicts', { timeout: 30_000 }, () => {
	it('passes a green run', async () => {
		expect(await runSuites(fixtures, ['passes.test.mjs'])).toMatchObject({ verdict: 'passed' });
	});

	it.each([['asserts.test.mjs'], ['throws.test.mjs'], ['times-out.test.mjs', 'asserts.test.mjs'], ['before-each.test.mjs', 'asserts.test.mjs'], ['after-each.test.mjs', 'asserts.test.mjs'], ['after-each-wrong.test.mjs']].map((files) => [files.join(' + '), files]))('counts any failing test as a kill: %s', async (_, files) => {
		expect(await runSuites(fixtures, files)).toMatchObject({ verdict: 'killed' });
	});

	// Beside other runs a test can run out of time on a mutant it does not catch.
	it.each([['times-out.test.mjs'], ['times-out.test.mjs', 'passes.test.mjs'], ['before-each.test.mjs'], ['after-each.test.mjs'], ['after-each-slow.test.mjs'], ['before-each-cleanup.test.mjs'], ['before-each.test.mjs', 'times-out.test.mjs', 'passes.test.mjs']].map((files) => [files.join(' + '), files]))('reports failures that are all a lack of time as a timeout: %s', async (_, files) => {
		expect(await runSuites(fixtures, files)).toMatchObject({ verdict: 'timeout' });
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

	// Several tests that wait for ever have to fit in a run, or it ends with no report of the wrong results beside them. A run
	// that is alone has a longer limit, and its tests with it: a good test can need more than vitest's 5 seconds, and a good hook more than its 10.
	it.each([[45_000, 5_000, 10_000], [300_000, 33_333, 66_667]])('gives a test that sets no limit a ninth of the run, and a hook two: %i ms, %i ms, %i ms', async (limit, test, hook) => {
		const { output } = await runSuites(fixtures, ['limit.test.mjs'], { limit });
		const said = /says its limit: Error: ([\d.]+) ms, hooks ([\d.]+) ms/.exec(output);
		expect(Number(said?.[1])).toBeCloseTo(test, -1);
		expect(Number(said?.[2])).toBeCloseTo(hook, -1);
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

	it.each([['cannot-load.test.mjs'], ['empty.test.mjs'], ['passes.test.mjs', 'cannot-load.test.mjs'], ['unhandled.test.mjs'], ['before-all.test.mjs'], ['after-all.test.mjs'], ['before-all.test.mjs', 'passes.test.mjs']].map((files) => [files.join(' + '), files]))(
		'stops on a run that proves nothing: %s',
		async (_, files) => {
			await expect(runSuites(fixtures, files)).rejects.toThrow(/proves nothing/);
		}
	);

	// Vitest counts a test it did not run among its tests, and none of them can fail.
	it.each([['skipped.test.mjs'], ['todo.test.mjs'], ['skips-itself.test.mjs'], ['skipped.test.mjs', 'todo.test.mjs']].map((files) => [files.join(' + '), files]))('stops when no test ran: %s', async (_, files) => {
		await expect(runSuites(fixtures, files)).rejects.toThrow(/proves nothing: no test ran/);
	});

	it.each([['passes', 'passed'], ['asserts', 'killed'], ['times-out', 'timeout']])('ignores a test that did not run beside one that did: %s, %s', async (file, verdict) => {
		expect(await runSuites(fixtures, ['skipped.test.mjs', 'todo.test.mjs', `${file}.test.mjs`])).toMatchObject({ verdict });
	});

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
