import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const vitest = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'vitest', 'vitest.mjs');

/**
 * Run `files` under vitest in `cwd` and say what the run proves (R-8.2.1).
 *
 * `passed` when every test passed, `killed` when any test failed, `timeout`
 * when the run outlived `limit` or every failing test only ran out of time, in
 * its body, a `beforeEach` or an `afterEach`, which a busy machine can cause by
 * itself. (An `aroundEach` out of time has no error name of its own in the
 * report, so it counts as a failure; no suite here uses one.) A test that sets
 * no limit has a ninth of `limit`, and a hook two: vitest's own 5 and 10
 * seconds by default, more in a longer run, and little enough for a run to
 * outlive several tests that wait for ever and report the wrong results beside
 * them. A run in which a file failed to load, a hook of a whole file failed, no
 * test ran, vitest wrote no report, or vitest failed with every test passing
 * proves nothing, and throws. The verdict comes from the structure of the JSON
 * report and the name of an error, never from its wording.
 *
 * `cache` is where vitest keeps its transformed modules between runs, and is
 * the run's own unless given. The one in node_modules is never used: vitest
 * empties it when the lockfile is not the one it was filled under, and a
 * sandbox has none, so a run in the repository would take modules away from a
 * run in a sandbox, whose file then fails to load (#75).
 *
 * @param {string | URL} cwd
 * @param {readonly string[]} files
 * @param {{ limit?: number, cache?: string }} [options]
 * @returns {Promise<{ verdict: 'passed' | 'killed' | 'timeout', output: string }>}
 */
export async function runSuites(cwd, files, { limit = 45_000, cache } = {}) {
	const directory = await mkdtemp(join(tmpdir(), 'schemd-circuitikz-mutation-report-'));
	try {
		const reportPath = join(directory, 'report.json');
		const { error, output } = await new Promise((done) => {
			execFile(process.execPath, [vitest, 'run', ...files, '--reporter=json', `--outputFile=${reportPath}`, `--testTimeout=${limit / 9}`, `--hookTimeout=${limit / 4.5}`], {
				cwd: cwd instanceof URL ? fileURLToPath(cwd) : cwd,
				env: { ...process.env, FORCE_COLOR: '0', VITEST_FS_MODULE_CACHE_PATH: cache ?? join(directory, 'cache') },
				encoding: 'utf8',
				timeout: limit,
				maxBuffer: Infinity
			}, (error, stdout, stderr) => done({ error, output: `${stdout}${stderr}` }));
		});
		if (error?.killed) return { verdict: 'timeout', output };
		/* How vitest ended: its exit code, why it could not start, or the signal of whatever stopped it. */
		const ended = error === null ? 0 : (error.code ?? error.signal);
		const report = JSON.parse(
			await readFile(reportPath, 'utf8').catch(() => {
				throw new Error(`The run proves nothing: vitest wrote no report (${ended}).\n${output}`);
			})
		);
		const unloaded = report.testResults.filter((file) => file.message !== '').map((file) => file.name);
		const tests = report.testResults.flatMap((file) => file.assertionResults.map((test) => ({ ...test, file: file.name })));
		/* A test that is skipped or still to write is in the report too, and shows nothing. */
		if (unloaded.length > 0 || !tests.some((test) => test.status === 'passed' || test.status === 'failed')) {
			throw new Error(`The run proves nothing: ${unloaded.length > 0 ? `${unloaded.join(', ')} failed to load` : 'no test ran'}.\n${output}`);
		}
		const failures = tests.filter((test) => test.status === 'failed');
		/* The first error decides: a cleanup can fail just because the setup before it ran out of time. */
		const slow = failures.filter((test) => /^(Test|Hook)TimeoutError/.test(test.failureMessages[0]));
		const verdict = failures.length === 0 ? 'passed' : slow.length === failures.length ? 'timeout' : 'killed';
		/* An unhandled rejection fails the run without failing a test, so the report alone says passed. */
		if (verdict === 'passed' && error !== null) throw new Error(`The run proves nothing: vitest ended with ${ended}, yet no test failed.\n${output}`);
		const named = failures.map((test) => `FAILED  ${test.file} > ${test.fullName}: ${test.failureMessages[0]?.split('\n')[0]}`).sort();
		return { verdict, output: [output, ...named].join('\n') };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

/**
 * The mutants that `args` ask for: all of them with no argument, or one part of them with
 * `--shard=PART/PARTS`, so that CI can share them among jobs (R-8.2.1).
 *
 * The parts take turns, since the mutants of a slow suite stand together in the list. Any other
 * argument, a part past the last or more parts than mutants gives `undefined`: a part that tries
 * nothing must not pass for one that killed everything.
 */
export function shardOf(mutants, args) {
	if (args.length === 0) return mutants;
	const [, part, parts] = (/^--shard=([1-9]\d*)\/([1-9]\d*)$/.exec(args[0]) ?? []).map(Number);
	return args.length === 1 && part <= parts && parts <= mutants.length ? mutants.filter((_, index) => index % parts === part - 1) : undefined;
}

/**
 * Try every mutant, one at a time in each of `sandboxes`, and give the results
 * in the order of the list (R-8.2.1).
 *
 * `report` hears each verdict in that order too, so two logs can be compared.
 * A timeout may only say that the other runs kept the machine busy, so it is
 * reported as `again`: once every other attempt has ended the mutant is tried
 * alone, which `attempt` hears as its third argument, and that result stands.
 * An attempt that throws stops the gate, after the attempts under way have
 * finished with their sandboxes.
 */
export async function tryMutants(mutants, sandboxes, attempt, report) {
	const results = [];
	let next = 0, reported = 0;
	const workers = await Promise.allSettled(sandboxes.map(async (sandbox) => {
		while (next < mutants.length) {
			const index = next++;
			try {
				results[index] = await attempt(mutants[index], sandbox);
			} catch (error) {
				next = mutants.length;
				throw error;
			}
			for (; results[reported] !== undefined; reported++) report(mutants[reported], results[reported].verdict === 'timeout' ? 'again' : results[reported].verdict);
		}
	}));
	const failed = workers.find((worker) => worker.status === 'rejected');
	if (failed !== undefined) throw failed.reason;
	for (const [index, { verdict }] of results.entries()) {
		if (verdict !== 'timeout') continue;
		results[index] = await attempt(mutants[index], sandboxes[0], true);
		report(mutants[index], results[index].verdict);
	}
	return results;
}
