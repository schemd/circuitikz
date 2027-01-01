import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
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
	/** A workflow as GitHub reads it: by key, so that no quotes hide one and no line of a script passes for one. */
	const read = (text) => JSON.parse(execFileSync('bun', ['-e', 'console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text())))'], { input: text, encoding: 'utf8', timeout: 30_000 }));
	const workflow = () => readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
	/** Where a failure would go on unseen: `continue-on-error` on Verify, on a job it waits for, or on a step of either. */
	const unseen = (jobs) => ['verify', ...jobs.verify.needs].flatMap((name) => [[name, jobs[name]], ...jobs[name].steps.map((step) => [`${name}: ${step.name}`, step])])
		.filter(([, block]) => 'continue-on-error' in block).map(([place]) => place);
	/** What runs the suite: its script, and the package scripts that reach it. */
	const suite = ['mutation.mjs', ...Object.entries(manifest.scripts).filter(([, command]) => /mutation\.mjs|test:mutation/.test(command)).map(([name]) => name)];
	/** Where the suite would run a second time: each job but the mutants', or the rest of the workflow, that names it, be it in a
	 * command, in `env` or in an input of an action. */
	const again = ({ jobs: { mutants, ...others }, ...workflow }) => Object.entries({ ...others, workflow })
		.filter(([, block]) => suite.some((name) => JSON.stringify(block).includes(name))).map(([place]) => place);

	it('run on every pull request, also on one stacked on the branch of another (R-8)', async () => {
		// Any key under the trigger is a filter, and a filter on main leaves a stacked pull request with no gate at all.
		expect(read(await workflow()).on).toHaveProperty('pull_request', null);
	});

	it('run in one job for each part, from the first to the last, and every one runs though another fails', async () => {
		const { mutants } = read(await workflow()).jobs, { matrix } = mutants.strategy;
		expect(matrix.shard).toEqual(matrix.shard.map((_, i) => i + 1));
		// GitHub counts the jobs, so a part that is added or removed changes the total of them all.
		expect(mutants.steps.map(({ run }) => run)).toContain('node scripts/mutation.mjs --shard=${{ matrix.shard }}/${{ strategy.job-total }}');
		expect(mutants.strategy['fail-fast']).toBe(false);
		// Nothing may multiply or thin out the jobs.
		expect(Object.keys(matrix)).toEqual(['shard']);
		expect([mutants, ...mutants.steps].filter((block) => 'if' in block)).toEqual([]);
	});

	it('are waited for by Verify, which fails when a part did not pass, and no failure on the way goes unseen', async () => {
		const { jobs } = read(await workflow()), { verify } = jobs;
		expect(verify.needs).toContain('mutants');
		expect(verify.steps.find((step) => step.if?.split(' || ').includes("needs.mutants.result != 'success'"))?.run).toBe('exit 1');
		expect(unseen(jobs)).toEqual([]);
	});

	it('run nowhere else', async () => {
		const found = read(await workflow());
		expect(found.jobs.mutants).toBeDefined();
		expect(again(found)).toEqual([]);
	});

	/** A workflow with the shape of ours, so that a step of ours can be renamed without touching the cases below. */
	const SMALL = `on: push
jobs:
  consumer:
    steps:
      - name: Smoke
        run: node scripts/smoke.mjs
  mutants:
    steps:
      - name: Kill
        run: node scripts/mutation.mjs --shard=1/1
  verify:
    needs: [consumer, mutants]
    steps:
      - name: Guard
        if: needs.mutants.result != 'success'
        run: exit 1
      - name: Test
        run: bun run test
  publish:
    needs: verify
    steps:
      - name: Publish
        run: npm publish
`;
	/** The small workflow with one text of it, which is there once, and more after it. */
	const withMore = (text, more) => {
		expect(SMALL.split(text)).toHaveLength(2);
		return read(SMALL.replace(text, () => text + more));
	};
	const LINE = 'continue-on-error: true\n', GUARD = '      - name: Guard\n', EXIT = '        run: exit 1\n';

	it('would run unseen nowhere in the small workflow, and nowhere twice', () => {
		expect(unseen(read(SMALL).jobs)).toEqual([]);
		expect(again(read(SMALL))).toEqual([]);
	});

	it.each([
		['after the command of a step', EXIT, `        ${LINE}`, 'verify: Guard'],
		['in double quotes', EXIT, '        "continue-on-error": true\n', 'verify: Guard'],
		['in single quotes', EXIT, "        'continue-on-error': true\n", 'verify: Guard'],
		['with an expression', EXIT, '        continue-on-error: ${{ always() }}\n', 'verify: Guard'],
		['before the condition of a step', GUARD, `        ${LINE}`, 'verify: Guard'],
		['as the first key of a step', EXIT, `      - ${LINE}        name: Next\n        run: exit 1\n`, 'verify: Next'],
		['on another step of Verify', '      - name: Test\n', `        ${LINE}`, 'verify: Test'],
		['on Verify', '  verify:\n', `    ${LINE}`, 'verify'],
		['on a job that Verify waits for', '  consumer:\n', `    ${LINE}`, 'consumer'],
		['on the mutants', '  mutants:\n', `    ${LINE}`, 'mutants'],
		['on a step of the mutants', '      - name: Kill\n', `        ${LINE}`, 'mutants: Kill']
	])('would show continue-on-error %s', (_, text, more, place) => expect(unseen(withMore(text, more).jobs)).toEqual([place]));

	it.each([
		['in a script, which is text', EXIT, `      - name: Next\n        run: |\n          cat <<EOF\n          ${LINE}          EOF\n          exit 1\n`],
		['in a comment', EXIT, `        # ${LINE}`],
		['on a job that Verify does not wait for', '  publish:\n', `    ${LINE}`]
	])('would not take for one a continue-on-error %s', (_, text, more) => expect(unseen(withMore(text, more).jobs)).toEqual([]));

	const SUITE = 'SUITE: test:mutation\n', CHECK = (run) => `      - name: Check the package\n        run: ${run}\n`;
	it.each([
		['the script in a command', EXIT, CHECK('node scripts/mutation.mjs'), 'verify'],
		['its package script in a command', EXIT, CHECK('bun run test:mutation'), 'verify'],
		['a package script that runs it among others', EXIT, CHECK('bun run release:check'), 'verify'],
		['it in the env of a step', EXIT, `${CHECK('bun run "$SUITE"')}        env:\n          ${SUITE}`, 'verify'],
		['it in the env of a job', '  verify:\n', `    env:\n      ${SUITE}`, 'verify'],
		['it in the env of the workflow', 'on: push\n', `env:\n  ${SUITE}`, 'workflow'],
		['it in an input of an action', EXIT, `      - uses: actions/run\n        with:\n          ${SUITE}`, 'verify'],
		['it on a job that Verify does not wait for', '  publish:\n', `    env:\n      ${SUITE}`, 'publish']
	])('would show %s as a second run', (_, text, more, place) => expect(again(withMore(text, more))).toEqual([place]));

	it.each([
		['a comment', EXIT, `        # ${SUITE}`],
		['the env of the mutants themselves', '  mutants:\n', `    env:\n      ${SUITE}`]
	])('would take for none %s', (_, text, more) => expect(again(withMore(text, more))).toEqual([]));
});
