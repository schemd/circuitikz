import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { shardOf } from '../scripts/mutation-run.mjs';

/*
 * The parts of the mutation gate that CI runs at once (R-8.2.1). What could go wrong unseen is a mutant that no part
 * tries, so these tests hold the parts to the list, and the workflow to the parts.
 */

const repository = fileURLToPath(new URL('..', import.meta.url));
const listOf = (length) => Array.from({ length }, (_, i) => `m${i}`);

describe('a part of the mutants', () => {
	it('is the whole list with no argument', () => expect(shardOf(listOf(5), [])).toEqual(listOf(5)));

	it('takes every mutant once among all the parts, in the order of the list, and as many as any other part or one more', () => {
		for (const length of [1, 2, 3, 7, 12, 707]) {
			for (let parts = 1; parts <= Math.min(length, 13); parts += 1) {
				const shards = Array.from({ length: parts }, (_, i) => shardOf(listOf(length), [`--shard=${i + 1}/${parts}`])), sizes = shards.map((shard) => shard.length);
				expect(shards.flat().sort(), `${length} in ${parts}`).toEqual(listOf(length).sort());
				expect(Math.max(...sizes) - Math.min(...sizes), `${length} in ${parts}`).toBeLessThan(2);
				for (const shard of shards) expect(shard).toEqual(listOf(length).filter((mutant) => shard.includes(mutant)));
			}
		}
	});

	it('takes turns with the others, since the mutants of a slow suite stand together in the list', () => {
		expect(shardOf(listOf(7), ['--shard=1/3'])).toEqual(['m0', 'm3', 'm6']);
		expect(shardOf(listOf(7), ['--shard=3/3'])).toEqual(['m2', 'm5']);
	});

	it.each([
		['--shard=0/2'], ['--shard=3/2'], ['--shard=1/0'], ['--shard=1'], ['--shard=1/'], ['--shard=/2'], ['--shard=01/2'], ['--shard=1/2/3'], ['--shard=1.5/2'], ['--shard=-1/2'], ['--shard=1/2 '],
		['--shard'], ['shard=1/2'], ['--shards=1/2'], [''], ['--shard=1/8'], ['--shard=1/2', '--shard=2/2'], ['--shard=1/2', 'x'], ['x', '--shard=1/2']
	].map((args) => [args]))('is none for %j', (args) => expect(shardOf(listOf(7), args)).toBeUndefined());

	it('is refused by the script before it runs anything, when it is none', () => {
		const { status, stdout, stderr } = spawnSync(process.execPath, [join(repository, 'scripts/mutation.mjs'), '--shard=x'], { cwd: tmpdir(), encoding: 'utf8', timeout: 30_000 });
		expect({ status, stdout, stderr }).toEqual({ status: 2, stdout: '', stderr: 'Usage: node scripts/mutation.mjs [--shard=PART/PARTS], with PART from 1 to PARTS\n' });
	});
});

describe('the mutants in CI', () => {
	/** The jobs of a workflow as GitHub reads them: by key, so that no quotes hide one and no line of a script passes for one. */
	const jobsOf = (text) => JSON.parse(execFileSync('bun', ['-e', 'console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text()).jobs))'], { input: text, encoding: 'utf8', timeout: 30_000 }));
	const workflow = () => readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
	/** Where a failure would go on unseen: `continue-on-error` on Verify, on a job it waits for, or on a step of either. */
	const unseen = (jobs) => ['verify', ...jobs.verify.needs].flatMap((name) => [[name, jobs[name]], ...jobs[name].steps.map((step) => [`${name}: ${step.name}`, step])])
		.filter(([, block]) => 'continue-on-error' in block).map(([place]) => place);

	it('run in one job for each part, from the first to the last, and every one runs though another fails', async () => {
		const { mutants } = jobsOf(await workflow()), { matrix } = mutants.strategy;
		expect(matrix.shard).toEqual(matrix.shard.map((_, i) => i + 1));
		// GitHub counts the jobs, so a part that is added or removed changes the total of them all.
		expect(mutants.steps.map(({ run }) => run)).toContain('node scripts/mutation.mjs --shard=${{ matrix.shard }}/${{ strategy.job-total }}');
		expect(mutants.strategy['fail-fast']).toBe(false);
		// Nothing may multiply or thin out the jobs.
		expect(Object.keys(matrix)).toEqual(['shard']);
		expect([mutants, ...mutants.steps].filter((block) => 'if' in block)).toEqual([]);
	});

	it('are waited for by Verify, which fails when a part did not pass, and no failure on the way goes unseen', async () => {
		const jobs = jobsOf(await workflow()), { verify } = jobs;
		expect(verify.needs).toContain('mutants');
		expect(verify.steps.find((step) => step.if?.split(' || ').includes("needs.mutants.result != 'success'"))?.run).toBe('exit 1');
		expect(unseen(jobs)).toEqual([]);
	});

	const STEP = '        run: exit 1\n', NAME = '      - name: Require every package consumer, the oldest core and every mutant to pass\n', LINE = 'continue-on-error: true\n';
	const GUARD = 'verify: Require every package consumer, the oldest core and every mutant to pass';
	/** The places in the workflow with one text of it changed, which is there once. */
	const changed = async (from, to) => {
		const text = await workflow();
		expect(text.split(from)).toHaveLength(2);
		return unseen(jobsOf(text.replace(from, () => to)));
	};
	it.each([
		['after the command of a step', STEP, `${STEP}        ${LINE}`, [GUARD]],
		['in double quotes', STEP, `${STEP}        "continue-on-error": true\n`, [GUARD]],
		['in single quotes', STEP, `${STEP}        'continue-on-error': true\n`, [GUARD]],
		['with an expression', STEP, `${STEP}        continue-on-error: \${{ always() }}\n`, [GUARD]],
		['before the condition of a step', NAME, `${NAME}        ${LINE}`, [GUARD]],
		['as the first key of a step', NAME, NAME.replace('- ', `- ${LINE}        `), [GUARD]],
		['on another step of Verify', '      - name: Run tests with coverage\n', `      - name: Run tests with coverage\n        ${LINE}`, ['verify: Run tests with coverage']],
		['on Verify', '    name: Verify\n', `    name: Verify\n    ${LINE}`, ['verify']],
		['on the consumers', '  consumer:\n', `  consumer:\n    ${LINE}`, ['consumer']],
		['on the oldest core', '  oldest-core:\n', `  oldest-core:\n    ${LINE}`, ['oldest-core']],
		['on the mutants', '  mutants:\n', `  mutants:\n    ${LINE}`, ['mutants']],
		['on a step of the mutants', '      - name: Kill every mutant of this part\n', `      - name: Kill every mutant of this part\n        ${LINE}`, ['mutants: Kill every mutant of this part']]
	])('would show continue-on-error %s', async (_, from, to, places) => expect(await changed(from, to)).toEqual(places));

	it.each([
		['in a script, which is text', STEP, `        run: |\n          cat <<EOF\n          ${LINE}          EOF\n          exit 1\n`],
		['in a comment', STEP, `${STEP}        # ${LINE}`],
		['on a job that Verify does not wait for', '  publish:\n', `  publish:\n    ${LINE}`]
	])('would not take for one a continue-on-error %s', async (_, from, to) => expect(await changed(from, to)).toEqual([]));

	it('run nowhere else', async () => {
		const { mutants, ...others } = jobsOf(await workflow());
		expect(mutants).toBeDefined();
		for (const [name, { steps }] of Object.entries(others)) for (const { run = '' } of steps) expect(run, name).not.toMatch(/mutation\.mjs|test:mutation/);
	});
});
