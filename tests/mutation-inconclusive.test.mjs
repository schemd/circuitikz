import { describe, expect, it } from 'vitest';

import { runSuites } from '../scripts/mutation-run.mjs';

/** The runs of the mutation gate that prove nothing, and so stop it (R-8.2.1). */
const fixtures = new URL('./fixtures/mutation/', import.meta.url);

// Each test starts vitest, which takes seconds on a busy machine.
describe('a run that proves nothing', { timeout: 30_000 }, () => {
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

	it('stops when vitest writes no report', async () => {
		await expect(runSuites(new URL('./no-report/', fixtures), ['unreached.test.mjs'])).rejects.toThrow(/proves nothing: vitest wrote no report \(1\)/);
	});

	it('says that vitest could not start', async () => {
		await expect(runSuites(new URL('./no-such-folder/', fixtures), ['unreached.test.mjs'])).rejects.toThrow(/proves nothing: vitest wrote no report \(ENOENT\)/);
	});

	// Windows has no signals: the process ends with code 1.
	it('names the signal that ended vitest', async () => {
		await expect(runSuites(fixtures, ['stopped.test.mjs'])).rejects.toThrow(`proves nothing: vitest wrote no report (${process.platform === 'win32' ? 1 : 'SIGKILL'}).`);
	});
});
