import { spawnSync } from 'node:child_process';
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
	/** Each job of the workflow, by its id, as the lines of its block. */
	const jobs = async () => {
		const text = await readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
		return Object.fromEntries(text.slice(text.indexOf('\njobs:\n') + 7).split(/\n(?=  [\w-]+:\n)/)
			.map((block) => [block.slice(2, block.indexOf(':')), block.split('\n').map((line) => line.trim())]));
	};

	it('run in one job for each part, from the first to the last, and every one runs though another fails', async () => {
		const { mutants } = await jobs(), parts = mutants.map((line) => /^shard: \[(.*)\]$/.exec(line)?.[1]).find((found) => found !== undefined).split(', ').map(Number);
		expect(parts).toEqual(parts.map((_, i) => i + 1));
		// GitHub counts the jobs, so a part that is added or removed changes the total of them all.
		expect(mutants).toContain('run: node scripts/mutation.mjs --shard=${{ matrix.shard }}/${{ strategy.job-total }}');
		expect(mutants).toContain('fail-fast: false');
		// Nothing may multiply or thin out the jobs, or let one fail unseen.
		expect(mutants.slice(mutants.indexOf('matrix:') + 1, mutants.indexOf('steps:'))).toEqual([`shard: [${parts.join(', ')}]`]);
		expect(mutants.join('\n')).not.toMatch(/^(?:- )?(?:if|continue-on-error):/m);
	});

	it('are waited for by Verify, which fails when a part did not pass', async () => {
		const all = await jobs(), { verify } = all, needs = verify.find((line) => line.startsWith('needs: ['));
		expect(needs.slice(8, -1).split(', ')).toContain('mutants');
		const fail = verify.findIndex((line) => line.startsWith('if: needs.') && line.split(' || ').some((one) => one.replace(/^if: /, '') === "needs.mutants.result != 'success'"));
		expect(fail).toBeGreaterThan(-1);
		expect(verify[fail + 1]).toBe('run: exit 1');
		// continue-on-error lets a failure through, so neither Verify nor a job it waits for has it, on a step or on the job.
		for (const name of ['verify', ...needs.slice(8, -1).split(', ')]) expect(all[name].join('\n'), name).not.toMatch(/^(?:- )?continue-on-error:/m);
	});

	it('run nowhere else', async () => {
		const { mutants, ...others } = await jobs();
		expect(mutants).toBeDefined();
		for (const [name, lines] of Object.entries(others)) expect(lines.join('\n'), name).not.toMatch(/mutation\.mjs|test:mutation/);
	});
});
