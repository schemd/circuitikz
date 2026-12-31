import { buildNetlist, compileSchematic } from '@schemd/core';
import { describe, expect, it } from 'vitest';

import { connectivityDifference, connectivityOf, convertCircuitikz } from '../src/index.js';
import type { Circuit } from '../src/circuit.js';
import { graphOf, randomCircuit, wrap } from './support.js';

/**
 * The properties of R-8.4: what must not change when the TeX changes in a way that means nothing.
 * Each one runs over the same seeded circuits, and says how many of them it could say something about.
 */

const SEEDS = 2000;
const ISSUE = '\\draw (0,0) to[battery1] (0,2)\n  to[R=100] (2,2)\n  to[R=200] (4,2)\n  -- (4,0) -- (0,0);';

/** Every coordinate of a body moved by the same offset, in hundredths so that 0.84 + 3 is 3.84. */
const moved = (body: string, dx: number, dy: number): string =>
	body.replace(/\((-?[\d.]+),(-?[\d.]+)\)/g, (_, x: string, y: string) => `(${Math.round((+x + dx) * 100) / 100},${Math.round((+y + dy) * 100) / 100})`);

/** What a conversion answers, without the columns and the coordinates that a longer number moves. */
function answer(body: string) {
	const result = convertCircuitikz(wrap(body));
	return { ok: result.ok, source: result.source, fence: result.fence, lines: result.sourceMap.map((entry) => [entry.schemdLine, entry.line]), codes: result.diagnostics.map((d) => d.code) };
}

/** The graph of a body, when the graph accepts it. */
function graph(body: string): Circuit | undefined {
	const { circuit, diagnostics } = graphOf(wrap(body));
	return diagnostics.length === 0 ? circuit : undefined;
}

const sorted = (nets: readonly (readonly string[])[]): string[] => nets.map((net) => [...net].sort().join(' ')).sort();

/** The intended nets, with each part named by its letter and where the TeX draws it, not by its number: a number is its place in the source. */
function meaning(circuit: Circuit): string[] {
	const at = (vertex: number) => `${circuit.vertices[vertex]!.x},${circuit.vertices[vertex]!.y}`;
	const names = new Map(circuit.parts.map((part) => [part.id, `${part.id.replace(/\d+/, '')}(${at(part.from)} to ${at(part.to)})`]));
	return sorted(circuit.expected.map((net) => net.map((terminal) => `${names.get(terminal.split('.')[0]!)}.${terminal.split('.')[1]}`)));
}

/** A path of wires only, drawn from its other end. A path with a part in it is left as it is. */
function reversed(statement: string): string {
	if (/to\[(?!short\])/.test(statement)) return statement;
	const points = statement.match(/\([^)]*\)/g)!, joins = statement.slice(6, -1).split(/\([^)]*\)/).slice(1, -1);
	return `\\draw ${points.reverse().map((point, index) => index === 0 ? point : `${joins[joins.length - index]}${point}`).join('')};`;
}

describe('translating every coordinate by the same integer offset (R-8.4.1)', () => {
	it.each([
		['the example of the issue', ISSUE],
		['a circuit with a junction', '\\draw (0,0) to[battery1] (0,4) -- (2,4) to[R] (2,2) to[R] (2,0) -- (0,0);\n\\draw (2,2) -- (4,2) to[C] (4,0) -- (2,0);'],
		['coordinates in hundredths', '\\draw (0.01,-0.07) to[R=1 k] (0.85,-0.07) -- (0.85,1.13) to[L] (2.04,1.13);'],
		['negative coordinates', '\\draw (-4,-2) to[C] (-2,-2) -- (-2,-4) to[battery1,invert] (-4,-4) -- (-4,-2);'],
		['a circuit core has no room for', '\\draw (0,0) to[R] (1,0) to[C] (1,1);'],
		['a circuit the graph refuses', '\\draw (0,0) to[R] (2,0) to[C] (3,1);'],
		['a label too long for the margin', `\\draw (0,0) to[R=${'a'.repeat(40)}] (0,2);`]
	])('answers the same for %s', (_, body) => {
		const first = answer(body);
		for (const [dx, dy] of [[1, 0], [0, 1], [-3, 7], [100, -100], [-37, -41], [90000, 90000]] as const) expect(answer(moved(body, dx, dy)), `${dx},${dy}`).toEqual(first);
	});

	it('moves what it is asked to', () => {
		expect(moved('\\draw (0.84,-1) to[R] (0,-1);', 3, -2)).toBe('\\draw (3.84,-3) to[R] (3,-3);');
		expect(answer(ISSUE)).toMatchObject({ ok: true, fence: { bounds: 'auto' }, codes: [] });
	});

	it('answers the same for random circuits, converted or refused', () => {
		const seen = { ok: 0, refused: 0 };
		// Half of the seeds: each one is converted twice, and core is asked about every circuit the graph accepts.
		for (let seed = 1; seed <= SEEDS / 2; seed += 1) {
			const { body } = randomCircuit(seed), first = answer(body);
			seen[first.ok ? 'ok' : 'refused'] += 1;
			expect(answer(moved(body, 3 - seed % 7, seed % 5 - 2)), body).toEqual(first);
		}
		expect(seen).toEqual({ ok: 107, refused: 893 });
	});
});

describe('reordering independent \\draw statements (R-8.4.2)', () => {
	it('keeps the nets of three parts whose numbers change with the order', () => {
		const left = '\\draw (0,0) to[R=left] (2,0);', right = '\\draw (4,0) to[R=right] (6,0);', wire = '\\draw (2,0) -- (4,0);';
		for (const body of [[left, right, wire], [right, wire, left], [wire, right, left], [right, left, wire]]) {
			expect(meaning(graph(body.join('\n'))!), body.join(' ')).toEqual(['R(0,0 to 200,0).in', 'R(0,0 to 200,0).out R(400,0 to 600,0).in', 'R(400,0 to 600,0).out']);
		}
		// By number they are not the same: the part on the left is R1 only when it is drawn first.
		expect(graph([left, right, wire].join('\n'))!.expected).toEqual([['R1.in'], ['R1.out', 'R2.in'], ['R2.out']]);
		expect(graph([right, left, wire].join('\n'))!.expected).toEqual([['R1.in', 'R2.out'], ['R1.out'], ['R2.in']]);
	});

	it('keeps the nets of random circuits, and whether the graph accepts them', () => {
		const seen = { accepted: 0, refused: 0, oneStatement: 0 };
		for (let seed = 1; seed <= SEEDS; seed += 1) {
			const statements = randomCircuit(seed).body.split('\n'), first = graph(statements.join('\n'));
			if (statements.length === 1) { seen.oneStatement += 1; continue; }
			seen[first === undefined ? 'refused' : 'accepted'] += 1;
			// Last to first, and each rotation of the first order.
			for (const order of [[...statements].reverse(), ...statements.slice(1).map((_, index) => [...statements.slice(index + 1), ...statements.slice(0, index + 1)])]) {
				const again = graph(order.join('\n'));
				expect(again === undefined, order.join(' ')).toBe(first === undefined);
				if (first !== undefined) expect(meaning(again!), order.join(' ')).toEqual(meaning(first));
			}
		}
		expect(seen).toEqual({ accepted: 59, refused: 1430, oneStatement: 511 });
	});

	it('converts both orders to documents core wires the same', () => {
		const a = '\\draw (0,0) to[battery1] (0,2) -- (2,2);', b = '\\draw (2,2) to[R] (2,0) -- (0,0);';
		const nets = (body: string) => {
			const result = convertCircuitikz(wrap(body));
			expect(result.diagnostics, body).toEqual([]);
			return connectivityOf(buildNetlist(compileSchematic(result.source!, result.fence!).document));
		};
		expect(connectivityDifference(nets(`${a}\n${b}`), nets(`${b}\n${a}`))).toBeUndefined();
		expect(nets(`${a}\n${b}`)).toEqual([['B1.negative', 'R1.in'], ['B1.positive', 'R1.out']]);
	});
});

describe('reversing a wire path (R-8.4.3)', () => {
	it('draws a path of wires from its other end', () => {
		expect(reversed('\\draw (0,0) -- (2,0) to[short] (2,2);')).toBe('\\draw (2,2) to[short] (2,0) -- (0,0);');
		expect(reversed('\\draw (0,0) -- (2,0);')).toBe('\\draw (2,0) -- (0,0);');
		expect(reversed('\\draw (0,0) to[R] (2,0) -- (2,2);')).toBe('\\draw (0,0) to[R] (2,0) -- (2,2);');
	});

	it.each([
		['(a) -- (b) -- (c) between two parts', '\\draw (0,0) to[R] (2,0);\n\\draw (4,2) to[C] (6,2);', '\\draw (2,0) -- (4,0) -- (4,2);'],
		['a wire that closes a loop', '\\draw (0,0) to[battery1] (0,2) to[R] (2,2);', '\\draw (2,2) -- (2,0) -- (0,0);'],
		['a wire through a junction', '\\draw (0,0) to[R] (2,0);\n\\draw (2,2) to[C] (4,2);\n\\draw (2,-2) to[L] (4,-2);', '\\draw (2,2) -- (2,0) -- (2,-2);'],
		['a wire of to[short]', '\\draw (0,0) to[R] (2,0);\n\\draw (4,2) to[C] (6,2);', '\\draw (2,0) to[short] (4,0) -- (4,2);']
	])('keeps the nets of %s, and the document core is given wires the same', (_, parts, wire) => {
		const nets = (body: string) => {
			const result = convertCircuitikz(wrap(body));
			expect(result.diagnostics, body).toEqual([]);
			return connectivityOf(buildNetlist(compileSchematic(result.source!, result.fence!).document));
		};
		expect(reversed(wire)).not.toBe(wire);
		expect(graph(`${parts}\n${reversed(wire)}`)!.expected).toEqual(graph(`${parts}\n${wire}`)!.expected);
		expect(nets(`${parts}\n${reversed(wire)}`)).toEqual(nets(`${parts}\n${wire}`));
	});

	it('keeps the nets of random circuits, and whether the graph accepts them', () => {
		const seen = { accepted: 0, refused: 0, noWirePath: 0 };
		for (let seed = 1; seed <= SEEDS; seed += 1) {
			const statements = randomCircuit(seed).body.split('\n'), turned = statements.map(reversed);
			if (turned.join('\n') === statements.join('\n')) { seen.noWirePath += 1; continue; }
			const first = graph(statements.join('\n')), again = graph(turned.join('\n'));
			seen[first === undefined ? 'refused' : 'accepted'] += 1;
			expect(again === undefined, turned.join(' ')).toBe(first === undefined);
			// No part is drawn again, so every number stays with its part.
			if (first !== undefined) expect(again!.expected, turned.join(' ')).toEqual(first.expected);
		}
		// Few random circuits have a path of wires alone and are accepted; the chains below are made to.
		expect(seen).toEqual({ accepted: 2, refused: 663, noWirePath: 1335 });
	});

	it('keeps the nets of chains of parts joined by wire paths, whichever of the paths are reversed', () => {
		let reversals = 0;
		for (let seed = 1; seed <= 400; seed += 1) {
			// Each part is two units long, on a row the seed chooses, and a path of three wires joins it to the next one.
			const rows = [0, 1, 2, 3].map((i) => 2 * ((seed >> 2 * i) % 3)), count = 2 + seed % 3;
			const parts = rows.slice(0, count).map((y, i) => `\\draw (${4 * i},${y}) to[${['R', 'C', 'L', 'battery1'][(seed + i) % 4]}] (${4 * i + 2},${y});`);
			const wires = rows.slice(1, count).map((y, i) => `\\draw (${4 * i + 2},${rows[i]}) -- (${4 * i + 3},${rows[i]}) -- (${4 * i + 3},${y}) -- (${4 * i + 4},${y});`);
			const first = graph([...parts, ...wires].join('\n'));
			expect(first, String(seed)).toBeDefined();
			// Every choice of the paths to reverse but the empty one.
			for (let choice = 1; choice < 1 << wires.length; choice += 1) {
				const turned = wires.map((wire, i) => choice >> i & 1 ? reversed(wire) : wire);
				expect(graph([...parts, ...turned].join('\n'))!.expected, turned.join(' ')).toEqual(first!.expected);
				reversals += 1;
			}
			// A chain of n parts has n + 1 nets: its two ends, and one for each path.
			expect(first!.expected).toHaveLength(count + 1);
		}
		// 133 chains of two parts, 134 of three and 133 of four: 133 + 134 * 3 + 133 * 7.
		expect(reversals).toBe(1466);
	});
});

describe('invert (R-8.4.4)', () => {
	// (0,0) to[R] (2,0) to[the part] (2,2) to[C] (0,2): the part is between R1.out and the capacitor's in.
	it.each([
		...['battery1', 'battery', 'battery2'].map((kind) => [kind, 'B1', 'positive', 'negative', 'C1']),
		['R', 'R2', 'in', 'out', 'C1'],
		['C', 'C1', 'in', 'out', 'C2'],
		['L', 'L1', 'in', 'out', 'C1'],
		...['vR', 'variable resistor', 'variable american resistor', 'variable european resistor'].map((kind) => [kind, 'R2', 'in', 'out', 'C1']),
		...['vC', 'variable capacitor', 'eC', 'ecapacitor', 'elko', 'cC', 'curved capacitor'].map((kind) => [kind, 'C1', 'in', 'out', 'C2']),
		...['D', 'diode', 'empty diode', 'full diode', 'zD', 'leD'].map((kind) => [kind, 'D1', 'anode', 'cathode', 'C1']),
		...['nos', 'ospst', 'normal open switch', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst', 'ncs', 'normal closed switch', 'push button', 'nopb', 'normally open push button', 'ncpb', 'normally closed push button'].map((kind) => [kind, 'S1', 'in', 'out', 'C1'])
	])('swaps the two terminals of to[%s], and of nothing else', (kind, id, first, last, capacitor) => {
		const nets = (keys: string) => {
			const result = convertCircuitikz(wrap(`\\draw (0,0) to[R] (2,0) to[${keys}] (2,2) to[C] (0,2);`));
			expect(result.diagnostics, keys).toEqual([]);
			return sorted(connectivityOf(buildNetlist(compileSchematic(result.source!, result.fence!).document)));
		};
		expect(nets(kind)).toEqual(sorted([['R1.in'], ['R1.out', `${id}.${first}`], [`${id}.${last}`, `${capacitor}.in`], [`${capacitor}.out`]]));
		expect(nets(`${kind},invert`)).toEqual(sorted([['R1.in'], ['R1.out', `${id}.${last}`], [`${id}.${first}`, `${capacitor}.in`], [`${capacitor}.out`]]));
	});

	// #47's table: the terminal at the start of the path, before invert. RP is the one mode that sets both
	// flags, so an inverted voltage source under it is where the two rules can interfere.
	const VOLTAGES = ['V', 'vsourceAM', 'american voltage source', 'vsource', 'voltage source', 'european voltage source', 'sV', 'vsourcesin', 'sinusoidal voltage source'];
	const CURRENTS = ['I', 'isourceAM', 'american current source', 'isource', 'current source', 'european current source', 'sI', 'isourcesin', 'sinusoidal current source'];
	const MODES = [['', false], ['[voltage dir=noold]', false], ['[voltage dir=old]', true], ['[voltage dir=RP]', true], ['[voltage dir=EF]', false]] as const;
	it.each([...VOLTAGES, ...CURRENTS].flatMap((kind) => MODES.map(([env, flips]) => [kind, env, VOLTAGES.includes(kind) && flips ? 'negative' : 'positive'] as const)))(
		'swaps the two terminals of to[%s] under %j, from #47\'s table', (kind, env, start) => {
			const id = VOLTAGES.includes(kind) ? 'V1' : 'I1', end = start === 'positive' ? 'negative' : 'positive';
			const nets = (keys: string) => {
				const result = convertCircuitikz(wrap(`\\draw (0,0) to[R] (2,0) to[${keys}] (2,2) to[C] (0,2);`, env));
				expect(result.diagnostics, keys).toEqual([]);
				return sorted(connectivityOf(buildNetlist(compileSchematic(result.source!, result.fence!).document)));
			};
			expect(nets(kind)).toEqual(sorted([['R1.in'], ['R1.out', `${id}.${start}`], [`${id}.${end}`, 'C1.in'], ['C1.out']]));
			expect(nets(`${kind},invert`)).toEqual(sorted([['R1.in'], ['R1.out', `${id}.${end}`], [`${id}.${start}`, 'C1.in'], ['C1.out']]));
		});

	it('swaps the two terminals of one part at a time in random circuits, and of nothing else', () => {
		const seen = { parts: 0, polar: 0, changed: 0 };
		for (let seed = 1; seed <= SEEDS; seed += 1) {
			const { body } = randomCircuit(seed), first = graph(body);
			if (first === undefined) continue;
			const operations = [...body.matchAll(/to\[(?!short\])[^\]]*\]/g)];
			expect(operations).toHaveLength(first.parts.length);
			for (const [index, operation] of operations.entries()) {
				// Parts are numbered in the order of the source, so this operation is this part.
				const part = [...first.parts].sort((a, b) => a.span.start - b.span.start)[index]!, keys = operation[0];
				const toggled = keys.includes(',invert') ? keys.replace(',invert', '') : keys.replace(']', ',invert]');
				const again = graph(body.slice(0, operation.index) + toggled + body.slice(operation.index + keys.length));
				const swap = (terminal: string) => terminal === `${part.id}.${part.first}` ? `${part.id}.${part.last}` : terminal === `${part.id}.${part.last}` ? `${part.id}.${part.first}` : terminal;
				expect(sorted(again!.expected), `${seed}: ${keys}`).toEqual(sorted(first.expected.map((net) => net.map(swap))));
				seen.parts += 1;
				if (part.id.startsWith('B')) seen.polar += 1;
				// A part with both terminals open, or both on one net, reads the same either way round.
				if (sorted(again!.expected).join() !== sorted(first.expected).join()) seen.changed += 1;
			}
		}
		expect(seen).toEqual({ parts: 477, polar: 120, changed: 344 });
	});
});
