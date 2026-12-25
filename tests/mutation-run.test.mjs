import { describe, expect, it } from 'vitest';

import { runSuites } from '../scripts/mutation-run.mjs';

/**
 * The mutation gate's verdicts, checked on one-test files whose outcome is
 * known. The checks read the structure of vitest's JSON report and the name of
 * its timeout errors, never the wording of a message, so a vitest update that
 * rewords one cannot change a verdict, and one that renames an error fails here.
 *
 * `mutation-inconclusive.test.mjs` and `mutation-limits.test.mjs` have the other
 * rules of a run. They are files of their own because each test starts vitest,
 * and a mutant of the gate runs every test of its file.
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

	// The gate stops on a baseline that is not green, and this is all it can say about why.
	it('names each test that failed, and why', async () => {
		const { output } = await runSuites(fixtures, ['times-out.test.mjs', 'asserts.test.mjs', 'passes.test.mjs']);
		expect(output.split('\n').filter((line) => line.startsWith('FAILED'))).toEqual([
			expect.stringMatching(/^FAILED {2}.*asserts\.test\.mjs > .+: AssertionError/),
			expect.stringMatching(/^FAILED {2}.*times-out\.test\.mjs > never settles: TestTimeoutError/)
		]);
	});

	it.each([['passes', 'passed'], ['asserts', 'killed'], ['times-out', 'timeout']])('ignores a test that did not run beside one that did: %s, %s', async (file, verdict) => {
		expect(await runSuites(fixtures, ['skipped.test.mjs', 'todo.test.mjs', `${file}.test.mjs`])).toMatchObject({ verdict });
	});
});
