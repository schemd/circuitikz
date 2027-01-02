import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { LIMITS } from '../src/limits.js';
import { accepted, graphOf, random, wrap } from './support.js';

/**
 * The gates of two inputs drawn as nodes (#58), from the TeX to the document. Where their pins are was measured in
 * CircuiTikZ 1.8.7 with \pgfpointanchor: in 1 at (-1.386,0.28), in 2 at (-1.386,-0.28) and out at (0.154,0).
 */

const KINDS = ['and', 'or', 'nand', 'nor', 'xor', 'xnor'] as const;
const PINS = { 'in 1': [-1.39, 0.28], 'in 2': [-1.39, -0.28], out: [0.15, 0] } as const;
const found = (body: string, options = {}) => convertCircuitikz(wrap(body), options).diagnostics
	.map((d) => `${d.line}:${d.column}-${d.endColumn} ${d.severity === 'warning' ? 'warning' : d.code} ${d.message}`);
const converted = (body: string): string => {
	const result = convertCircuitikz(wrap(body));
	expect(result.diagnostics, body).toEqual([]);
	return result.source!;
};
const nets = (body: string) => accepted(body).expected;
const interior = (x: number, y: number) =>
	`geometry Endpoint (${x},${y}) lies inside another segment (hundredths of a TikZ unit), which makes no connection; split that segment at the point or move the endpoint.`;
const OVERLAP = 'geometry Segments overlap along their length; separate them or join them at explicit endpoints.';
/** A point in TikZ units, as the TeX writes it. */
const at = ([x, y]: readonly number[]) => `(${+x!.toFixed(2)},${+y!.toFixed(2)})`;
const AND = '\\node[and port] (A) at (0,0) {};\n';

describe('a gate of two inputs is a part with three pins (R-4.3.2, R-4.4.1)', () => {
	it.each(KINDS.flatMap((kind) => [[`${kind} port`, kind], [`american ${kind} port`, kind]]))('node[%s] is core\'s %s', (shape, kind) => {
		// The drawing is 1.54 units long, from its inputs to its output, and core's gate goes in the middle.
		expect(converted(`\\node[${shape}] at (3,1) {};`)).toBe(`${kind}:U1 at (157, 108) #blue\n`);
		expect(converted(`\\draw (3,1) node[${shape}]{};`)).toBe(`${kind}:U1 at (157, 108) #blue\n`);
		expect(nets(`\\node[${shape}] at (3,1) {};`)).toEqual([['U1.in1'], ['U1.in2'], ['U1.out1']]);
	});

	it('draws american not port as not port', () => {
		const body = (shape: string) => `\\node[${shape}] (A) at (0,0) {$X$};\n\\draw (A.in) to[R] ++(-2,0) (A.out) to[C] ++(2,0);`;
		expect(converted(body('american not port'))).toBe(converted(body('not port')));
	});

	describe.each([0, 90, 180, 270])('turned by %i degrees', (turn) => {
		const spin = ([x, y]: readonly number[]): [number, number] => { let p: [number, number] = [x!, y!]; for (let i = 0; i < turn / 90; i += 1) p = [-p[1], p[0]]; return p; };
		const orientation = { 0: '', 90: ' [orientation=up]', 180: ' [orientation=left]', 270: ' [orientation=down]' }[turn]!;

		it.each([undefined, 'in 1', 'in 2', 'out'] as const)('has its pins where CircuiTikZ puts them, held by %s', (held) => {
			const node = `\\node[and port, rotate=${turn}${held === undefined ? '' : `, anchor=${held}`}] (A) at (3,1) {};\n`, base = held === undefined ? [0, 0] : PINS[held];
			for (const [pin, offset] of Object.entries(PINS)) {
				const [x, y] = spin([offset[0] - base[0]!, offset[1] - base[1]!]), away = spin([pin === 'out' ? 2 : -2, 0]);
				const wire = (from: string) => `${node}\\draw ${from} to[R] ++${at(away)};`;
				expect(converted(wire(`(A.${pin})`)), pin).toBe(converted(wire(at([3 + x, 1 + y]))));
				expect(nets(wire(`(A.${pin})`))).toContainEqual(['R1.in', `U1.${pin === 'out' ? 'out1' : pin.replace(' ', '')}`]);
			}
			expect(converted(node)).toBe(`and:U1 at (${turn % 180 === 0 ? '157, 108' : '108, 157'}) #blue${orientation}\n`);
		});
	});

	it('keeps its two inputs apart, whichever is drawn first', () => {
		const wires = ['\\draw (A.in 1) to[R] ++(-2,0);', '\\draw (A.in 2) -- ++(0,-1) to[C] ++(-2,0);'];
		for (const order of [wires, [...wires].reverse()]) {
			const body = AND + order.join('\n');
			expect(nets(body)).toEqual([['C1.in', 'U1.in2'], ['C1.out'], ['R1.in', 'U1.in1'], ['R1.out'], ['U1.out1']]);
		}
		expect(nets(AND + wires.join('\n').replace('in 1', 'in 0').replace('in 2', 'in 1').replace('in 0', 'in 2').replace('++(0,-1)', '++(0,1)')))
			.toEqual([['C1.in', 'U1.in1'], ['C1.out'], ['R1.in', 'U1.in2'], ['R1.out'], ['U1.out1']]);
	});

	it('has its point on the line of its output, so what starts there is an error and no connection', () => {
		expect(found('\\draw (0,0) node[and port]{} to[R] (2,0);')).toEqual([`2:30-35 ${OVERLAP}`]);
		expect(found('\\draw (0,0) node[and port]{} to[R] (0,2);')).toEqual([`2:7-12 ${interior(0, 0)}`]);
	});

	it('takes its text as its label', () => {
		expect(converted('\\node[nand port] at (0,0) {$U_1$};')).toBe('nand:U1 "U_1" at (157, 108) #blue\n');
	});

	it('is numbered with the other gates, in the order they appear', () => {
		const lines = converted('\\draw (0,0) node[not port]{} (4,0) node[xor port]{} (6,0) to[R] (8,0) node[ground]{} (12,0) node[or port]{};').split('\n');
		expect(lines.filter((line) => line.includes(':U')).map((line) => line.split(' ')[0])).toEqual(['not:U1', 'xor:U2', 'or:U3']);
	});
});

describe('the connections of a gate (R-5.1, R-5.2)', () => {
	it('go into its inputs and out of its output, in the order of the TeX', () => {
		const body = `${AND}\\node[or port, anchor=in 1] (B) at (A.out) {};\n\\node[not port, anchor=in] (C) at (3,-2) {};\n\\draw (B.out) -- (4,0) to[R] (6,0);\n\\draw (C.out) -- ++(1,0);\n\\draw (B.in 2) |- (C.in);`;
		expect(found(body)).toEqual(['6:15-17 unsupported A wire with an unconnected end is not supported; use the documented CircuiTikZ subset instead.']);
		expect(converted(body.replace('\\draw (C.out) -- ++(1,0);\n', '')).split('\n').slice(5)).toEqual(['U1.out1 -> U2.in1 #blue [ortho]', 'U2.out1 -> R1.in #blue [ortho]', 'U2.in2 -> U3.in1 #blue [ortho]', '']);
	});

	it('go from a junction on a pin into an input, and from the output to one', () => {
		const joined = (pin: string, away: number) => converted(`${AND}\\draw (A.${pin}) to[R] ++(${away},0);\n\\draw (A.${pin}) -- ++(0,${pin === 'in 2' ? -2 : 2}) to[C] ++(${away},0);`).split('\n').find((line) => line.includes('U1.') && line.includes('->'));
		expect(joined('in 1', -2)).toBe('J1.node -> U1.in1 #slate [ortho]');
		expect(joined('in 2', -2)).toBe('J1.node -> U1.in2 #slate [ortho]');
		expect(joined('out', 2)).toBe('U1.out1 -> J1.node #blue [ortho]');
	});

	it('join both inputs when they are tied together', () => {
		expect(nets(`${AND}\\draw (A.in 1) -- (A.in 2);`)).toEqual([['U1.in1', 'U1.in2'], ['U1.out1']]);
		expect(converted(`${AND}\\draw (A.in 1) -- (A.in 2);`)).toContain('U1.in1 -> U1.in2 #blue [ortho]');
	});

	it('close a loop from the output to an input', () => {
		expect(nets(`${AND}\\draw (A.out) -- (0.15,2) -| (A.in 1);`)).toEqual([['U1.in1', 'U1.out1'], ['U1.in2']]);
	});

	it('point each line of the document at its own token', () => {
		const { source, sourceMap } = convertCircuitikz(wrap(`${AND}\\draw (A.in 2) -- ++(0,-1) to[C] ++(-2,0);`));
		expect(source!.split('\n').slice(0, 2)).toEqual(['and:U1 at (357, 108) #blue', 'capacitor:C1 at (180, 236) #cyan [orientation=left]']);
		expect(sourceMap.map(({ line, column }) => `${line}:${column}`)).toEqual(['2:1', '3:28', '3:16']);
	});
});

describe('what a gate draws is in the way of what passes through it (R-5.1.7, R-5.1.8)', () => {
	it.each([
		// Diagonal, so that each wire passes through one pin alone.
		['its first input', '(-2.39,1.28) -- (-0.39,-0.72)', [-139, 28]],
		['its second input', '(-2.39,-1.28) -- (-0.39,0.72)', [-139, -28]],
		['its output', '(1.15,1) -- (-0.85,-1)', [15, 0]]
	])('a wire that only passes through %s is an error there', (_, wire, [x, y]) => {
		const [from, to] = wire.split(' -- '), body = `${AND}\\draw ${from} to[R] ++(-2,0) ${from} -- ${to} to[C] ++(0,-2);`;
		expect(found(body)).toEqual([`2:1-6 ${interior(x!, y!)}`]);
	});

	it.each([
		['the line of its first input', '(-1.3,0.28)', [-130, 28], 2], ['the line of its second input', '(-1.3,-0.28)', [-130, -28], -2],
		['the line of its output', '(0.1,0)', [10, 0], 2], ['its body, on the line of an input', '(-0.9,0.28)', [-90, 28], 2],
		// A third input drawn by hand ends at the back of the body, 1.157 units before the point, or a little inside it.
		['its body, between its inputs', '(-0.9,0)', [-90, 0], 2], ['the back of its body', '(-1.15,0)', [-115, 0], 2],
		['the front of its body, on the line of its first input', '(-0.3,0.28)', [-30, 28], 2], ['the front of its body, on the line of its second input', '(-0.3,-0.28)', [-30, -28], -2]
	])('a part that ends on %s is an error, not a connection', (_, point, [x, y], up) => {
		expect(found(`${AND}\\draw ${point} to[R] ++(0,${up});`)).toEqual([`3:7-${7 + point.length} ${interior(x!, y!)}`]);
	});

	it.each(['(-3,0.28) -- (-1.3,0.28)', '(-3,-0.28) -- (-1.3,-0.28)', '(-0.5,0) -- (2,0)'])('a wire along one of its lines, %s, is an error', (wire) => {
		expect(found(`${AND}\\draw ${wire} to[R] ++(0,3);`).map((one) => one.replace(/^\S+ /, ''))).toEqual([OVERLAP]);
	});

	it.each(['(-1.39,0)', '(-1.16,0)'])('leaves the gap between its inputs free, before its body: %s', (point) => {
		expect(converted(`${AND}\\draw ${point} to[R] ++(-2,0);`)).toContain('resistor:R1');
	});

	it('lets a wire cross it, as it crosses any part', () => {
		expect(nets(`${AND}\\draw (-0.6,3) to[R] (-0.6,1) -- (-0.6,-1) to[C] (-0.6,-3);`)).toEqual([['C1.in', 'R1.out'], ['C1.out'], ['R1.in'], ['U1.in1'], ['U1.in2'], ['U1.out1']]);
	});

	it('is at the first reference to the pin, whichever pin it is', () => {
		const wire = '\\draw (-2.39,-1.28) to[R] ++(-2,0) (-2.39,-1.28) -- (-0.39,0.72) to[C] ++(0,2);';
		expect(found(`${AND}\\coordinate (P) at (A.in 2);\n${wire}`)).toEqual([`3:20-28 ${interior(-139, -28)}`]);
		expect(found(`${AND}\\coordinate (P) at (A.in 1);\n${wire}`)).toEqual([`2:1-6 ${interior(-139, -28)}`]);
	});
});

describe('what a gate refuses (R-4.3.2)', () => {
	const pins = '(A.in 1), (A.in 2) or (A.out)';
	it.each([['A', '(A)'], ['A.in', 'in'], ['A.in 3', 'in 3'], ['A.bin 1', 'bin 1'], ['A.bout', 'bout'], ['A.center', 'center']])('the anchor of (%s), and names its pins', (written, text) => {
		const line = `\\draw (${written}) to[R] ++(-2,0);`, column = line.indexOf(text) + 1;
		expect(found(AND + line)).toEqual([`3:${column}-${column + text.length} unsupported (${written}) is not supported; use ${pins} instead.`]);
	});

	it.each([
		['anchor=in', 'in', 'anchor=in 1, anchor=in 2 or anchor=out'], ['anchor=center', 'center', 'anchor=in 1, anchor=in 2 or anchor=out'],
		['rotate=45', '45', 'rotate=0, rotate=90, rotate=180, rotate=270, rotate=-90, rotate=-180 or rotate=-270']
	])('%s', (option, value, instead) => {
		const line = `\\node[and port, ${option}] at (0,0) {};`, column = line.lastIndexOf(value, line.indexOf(']')) + 1;
		expect(found(line)).toEqual([`2:${column}-${column + value.length} unsupported ${option} is not supported; use ${instead} instead.`]);
	});

	it.each(['number inputs=3', 'xscale=-1', 'yscale=-1', 'scale=2', 'inner inputs', 'no input leads'])('the option %s, at its key', (option) => {
		expect(found(`\\node[and port, ${option}] at (0,0) {};`)).toEqual([expect.stringMatching(new RegExp(`^2:17-${17 + option.split('=')[0]!.length} unsupported Node option ${option.split('=')[0]} is not supported; `))]);
	});

	it.each(['european and port', 'ieeestd and port', 'schmitt port', 'buffer', 'and gate'])('the shape %s, which is another drawing', (shape) => {
		expect(found(`\\node[${shape}] at (0,0) {};`)).toEqual([expect.stringMatching(/^2:7-\d+ unsupported Node option .+ is not supported; write node\[SHAPE\]/)]);
	});

	it('pins beyond the largest exact coordinate, once for each gate', () => {
		const max = '90071992547409.91', overflow = 'limit The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.';
		expect(found(`\\node[and port] (A) at (0,${max}) {};\n\\draw (A.in 1) -- (0,0);`)).toEqual([`2:24-${24 + max.length + 4} ${overflow}`]);
	});
});

describe('the room a gate needs in schemd (R-6.5)', () => {
	it('is what core draws, 0.96 units by 0.48', () => {
		const second = (x: number, y: number) => found(`${AND}\\node[xnor port] at (${x},${y}) {};`);
		expect(second(0.96, 0.1)).toEqual([]);
		expect(second(0.95, 0.1)).toEqual(['3:1-6 geometry schemd draws this over what is at line 2, column 1: they overlap by 0.01 TikZ units horizontally; move the two at least that much further apart.']);
	});

	it('is enough for a chain of gates that touch', () => {
		const chain = KINDS.map((kind, i) => `\\node[${kind} port${i === 0 ? '' : ', anchor=in 1'}] (G${i}) at ${i === 0 ? '(0,0)' : `(G${i - 1}.out)`} {};`).join('\n');
		expect(converted(chain).split('\n').filter((line) => line.includes('->'))).toEqual([1, 2, 3, 4, 5].map((i) => `U${i}.out1 -> U${i + 1}.in1 #blue [ortho]`));
	});
});

describe('a voltage from a pin of a gate (R-4.5.5, R-5.3.7)', () => {
	/** The side of the reference, for an open from a pin to a circle, which core has to accept. */
	const side = (pin: string, by: string, node = 'and port') => /^voltage "E" across (\S+) -> X1\.node \[side=(\w+)\]$/m.exec(converted(`\\node[${node}] (A) at (0,0) {};\n\\draw (A.${pin}) to[open, v=E, -o] ++${by};`))?.slice(1);

	it('is on the side its two ends in schemd leave free, from any pin', () => {
		expect(side('out', '(4,0)')).toEqual(['U1.out1', 'bottom']);
		expect(side('out', '(0,3)')).toEqual(['U1.out1', 'right']);
		expect(side('in 1', '(0,3)')).toEqual(['U1.in1', 'right']);
		expect(side('in 2', '(0,-3)')).toEqual(['U1.in2', 'left']);
		expect(side('in 2', '(-3,0)')).toEqual(['U1.in2', 'top']);
	});

	it('is on a side core accepts, from every pin, at every turn and in every direction', () => {
		for (const pin of ['in 1', 'in 2', 'out']) for (const turn of [0, 90, 180, 270]) for (const by of ['(0,1.6)', '(1.6,0)', '(0,-1.6)', '(-1.6,0)', '(2,2)', '(-2,2)'])
			expect(side(pin, by, `and port, rotate=${turn}`), `${pin} ${turn} ${by}`).toHaveLength(2);
	});

	it('is on the side of the longer axis between its ends where core draws them, and not where CircuiTikZ does', () => {
		// From the middle of the gate, y down. Core's inputs are 8 units from its axis, and CircuiTikZ's 28.
		const drawn = { 'in 1': [-48, -8], 'in 2': [-48, 8], out: [48, 0] } as const;
		for (const pin of ['in 1', 'in 2', 'out'] as const) for (const turn of [0, 90, 180, 270]) for (const x of [-2, 2]) for (const y of [-2, 2]) for (let by = -60; by <= 60; by += 4) {
			const to = `(${x},${(y * 100 + by) / 100})`, source = converted(`\\node[and port, rotate=${turn}] (A) at (0,0) {};\n\\draw (A.${pin}) to[open, v=E, -o] ++${to};`);
			const place = (id: string) => new RegExp(`${id} at \\((\\d+), (\\d+)\\)`).exec(source)!.slice(1).map(Number), gate = place('and:U1'), circle = place('testpoint:X1');
			let [px, py]: readonly number[] = drawn[pin];
			for (let i = 0; i < turn / 90; i += 1) [px, py] = [py!, -px!];
			const dx = circle[0]! - gate[0]! - px!, dy = circle[1]! - gate[1]! - py!;
			expect(source, `${pin} ${turn} ${to}`).toContain(`[side=${Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? 'bottom' : 'top' : dy > 0 ? 'left' : 'right'}]`);
		}
	});

	it.each([[0, 'left', 'right'], [90, 'bottom', 'top'], [180, 'right', 'left'], [270, 'top', 'bottom']])('goes between the two inputs of one gate, turned by %i degrees', (turn, down, up) => {
		const gate = `\\node[and port, rotate=${turn}] (A) at (0,0) {};\n`;
		expect(converted(`${gate}\\draw (A.in 1) to[open, v=E] (A.in 2);`)).toContain(`\nvoltage "E" across U1.in1 -> U1.in2 [side=${down}]\n`);
		expect(converted(`${gate}\\draw (A.in 2) to[open, v=E] (A.in 1);`)).toContain(`\nvoltage "E" across U1.in2 -> U1.in1 [side=${up}]\n`);
	});
});

describe('networks of gates (R-6.1)', () => {
	it('gives the nets a random network was drawn from', () => {
		let joined = 0;
		for (let seed = 0; seed < 150; seed += 1) {
			const next = random(seed), pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
			// Each net has a vertical bus of its own on the left, and each pin its own level on it, so nothing meets by chance.
			const count = 2 + Math.floor(next() * 4), lines: string[] = [], expected = new Map<number, string[]>();
			const turns = Array.from({ length: count }, () => pick([0, 180])), pins = turns.flatMap((_, i) => ['in 1', 'in 2', 'out'].map((pin) => ({ i, pin })));
			for (const [i, turn] of turns.entries()) lines.push(`\\node[${pick(KINDS)} port, rotate=${turn}] (G${i}) at (${5 * i},0) {};`);
			// Fisher–Yates, as how often a sort calls its comparator depends on the engine, and with it the circuit of a seed.
			for (let i = pins.length - 1; i > 0; i -= 1) {
				const j = Math.floor(next() * (i + 1));
				[pins[i], pins[j]] = [pins[j]!, pins[i]!];
			}
			for (const [level, { i, pin }] of pins.entries()) {
				const net = Math.floor(next() * pins.length), y = 2 + 0.1 * level, out = (pin === 'out') === (turns[i] === 0) ? 1 : -1;
				// Out of the pin, up to its level, and left to the bus, where a dot joins it.
				lines.push(`\\draw (G${i}.${pin}) -- ++(${out * (pin === 'in 1' ? 0.1 : 0.2)},0) |- (${-5 - 0.1 * net},${+y.toFixed(1)}) node[circ]{};`);
				expected.set(net, [...expected.get(net) ?? [], `U${i + 1}.${pin === 'out' ? 'out1' : pin.replace(' ', '')}`]);
			}
			for (const net of expected.keys()) lines.push(`\\draw (${-5 - 0.1 * net},1.9) node[ocirc]{} -- (${-5 - 0.1 * net},4.5) node[ocirc]{};`);
			const { circuit, diagnostics } = graphOf(wrap(lines.join('\n')));
			expect(diagnostics.filter((d) => d.severity === 'error'), lines.join('\n')).toEqual([]);
			const gates = circuit!.expected.map((net) => net.filter((terminal) => terminal.startsWith('U'))).filter((net) => net.length > 0);
			expect(gates.map((net) => [...net].sort().join()).sort(), lines.join('\n')).toEqual([...expected.values()].map((net) => net.sort().join()).sort());
			joined += Math.max(...[...expected.values()].map((net) => net.length));
		}
		expect(joined).toBeGreaterThan(300);
	});

	it('counts a gate once against the components ceiling, whatever its pins', () => {
		const gates = (n: number) => Array.from({ length: n }, (_, i) => `\\node[and port] at (${2 * (i % 32)},${2 * Math.floor(i / 32)}) {};`).join('\n');
		expect(graphOf(wrap(gates(LIMITS.components))).diagnostics).toEqual([]);
		expect(found(gates(LIMITS.components + 1))).toEqual(['514:1-6 limit The components limit is 512; split the circuit across several documents.']);
	});
});
