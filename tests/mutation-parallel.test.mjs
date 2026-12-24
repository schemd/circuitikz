import { describe, expect, it, vi } from 'vitest';
import { tryMutants } from '../scripts/mutation-run.mjs';

// Nothing here waits for a process or a clock, so a test still waiting after two seconds waits for ever.
vi.setConfig({ testTimeout: 2_000 });

/*
 * How the mutation gate shares its mutants out (R-8.2.1, #75). The attempts here end when the test says so, which makes any
 * finishing order a case that repeats, with no clock and no vitest run.
 */

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Start the gate over `mutants` with `sandboxes` workers: `started` and `reported` are its two logs. */
function start(mutants, sandboxes) {
	const open = new Map(), started = [], reported = [];
	const attempt = (mutant, sandbox, alone) => new Promise((resolve, reject) => { started.push(`${mutant} in ${sandbox}${alone ? ', alone' : ''}`); open.set(mutant, { resolve, reject }); });
	const settle = async (mutant, how, value) => { const { [how]: call } = open.get(mutant); open.delete(mutant); call(value); await tick(); };
	const result = tryMutants(mutants, sandboxes, attempt, (mutant, verdict) => reported.push(`${mutant} ${verdict}`));
	const state = { over: false };
	result.then(() => { state.over = true; }, () => { state.over = true; });
	return {
		started, reported, result, state, running: () => [...open.keys()],
		end: (mutant, verdict = 'killed') => settle(mutant, 'resolve', { verdict, output: `${mutant} ${verdict}` }), fail: (mutant, error) => settle(mutant, 'reject', error)
	};
}

describe('sharing the mutants out', () => {
	it('tries one mutant at a time in each sandbox, and gives a free sandbox the next one', async () => {
		const gate = start(['a', 'b', 'c', 'd'], ['one', 'two']);
		expect(gate.started).toEqual(['a in one', 'b in two']);
		await gate.end('b');
		expect(gate.started).toEqual(['a in one', 'b in two', 'c in two']);
		await gate.end('c');
		await gate.end('a');
		expect(gate.started).toEqual(['a in one', 'b in two', 'c in two', 'd in two']);
		expect(gate.running()).toEqual(['d']);
		expect(gate.state.over).toBe(false);
		await gate.end('d');
		expect(gate.state.over).toBe(true);
	});

	it('gives and reports the results in the order of the list, whatever ends first', async () => {
		const gate = start(['a', 'b', 'c'], ['one', 'two', 'three']);
		await gate.end('c');
		await gate.end('b', 'passed');
		expect(gate.reported).toEqual([]);
		await gate.end('a');
		expect(gate.reported).toEqual(['a killed', 'b passed', 'c killed']);
		expect(await gate.result).toEqual([{ verdict: 'killed', output: 'a killed' }, { verdict: 'passed', output: 'b passed' }, { verdict: 'killed', output: 'c killed' }]);
	});

	it('reports each result as soon as the ones before it are known', async () => {
		const gate = start(['a', 'b', 'c'], ['one', 'two']);
		await gate.end('a');
		expect(gate.reported).toEqual(['a killed']);
		await gate.end('c');
		expect(gate.reported).toEqual(['a killed']);
		await gate.end('b');
		expect(gate.reported).toEqual(['a killed', 'b killed', 'c killed']);
	});

	it.each([[[], ['one', 'two']], [['a'], ['one', 'two']]])('leaves a sandbox idle when there are fewer mutants: %j in %j', async (mutants, sandboxes) => {
		const gate = start(mutants, sandboxes);
		expect(gate.started).toEqual(mutants.map((mutant) => `${mutant} in one`));
		for (const mutant of mutants) await gate.end(mutant);
		expect(await gate.result).toHaveLength(mutants.length);
	});
});

describe('a timeout', () => {
	it.each(['killed', 'passed', 'timeout'])('is tried again alone, once every other attempt has ended, and then stands: %s', async (verdict) => {
		const gate = start(['a', 'b', 'c'], ['one', 'two']);
		await gate.end('a', 'timeout');
		await gate.end('b');
		expect(gate.running()).toEqual(['c']);
		await gate.end('c');
		expect(gate.running()).toEqual(['a']);
		expect(gate.reported).toEqual(['a again', 'b killed', 'c killed']);
		// The attempt is told that it is alone, so that it can wait longer.
		expect(gate.started).toEqual(['a in one', 'b in two', 'c in one', 'a in one, alone']);
		await gate.end('a', verdict);
		expect(gate.reported).toEqual(['a again', 'b killed', 'c killed', `a ${verdict}`]);
		expect((await gate.result).map((result) => result.verdict)).toEqual([verdict, 'killed', 'killed']);
	});

	it('is tried again one mutant at a time, in the order of the list', async () => {
		const gate = start(['a', 'b', 'c'], ['one', 'two', 'three']);
		for (const mutant of ['c', 'a', 'b']) await gate.end(mutant, mutant === 'b' ? 'killed' : 'timeout');
		expect(gate.running()).toEqual(['a']);
		await gate.end('a');
		expect(gate.running()).toEqual(['c']);
		await gate.end('c', 'passed');
		expect((await gate.result).map((result) => result.verdict)).toEqual(['killed', 'killed', 'passed']);
	});

	it('is the only verdict that is tried again', async () => {
		const gate = start(['a', 'b'], ['one']);
		await gate.end('a', 'passed');
		await gate.end('b');
		expect(gate.started).toEqual(['a in one', 'b in one']);
		await gate.result;
	});
});

describe('an attempt that proves nothing', () => {
	it('stops the gate: nothing new starts, and it waits for the attempts under way before it throws', async () => {
		const gate = start(['a', 'b', 'c', 'd'], ['one', 'two']);
		await gate.fail('b', new Error('proves nothing'));
		expect(gate.started).toEqual(['a in one', 'b in two']);
		expect(gate.state.over).toBe(false);
		await gate.end('a', 'timeout');
		expect(gate.state.over).toBe(true);
		expect(gate.started).toEqual(['a in one', 'b in two']);
		await expect(gate.result).rejects.toThrow('proves nothing');
	});

	it('stops it too when the mutant is tried again', async () => {
		const gate = start(['a'], ['one']);
		await gate.end('a', 'timeout');
		await gate.fail('a', new Error('proves nothing'));
		await expect(gate.result).rejects.toThrow('proves nothing');
	});
});
