import { buildNetlist, compileSchematic, componentObstacleRectangle, componentRectangle, diagnoseSchematic, parseSchematic, resolvePortPoint } from '@schemd/core';
import { describe, expect, it } from 'vitest';

import { canonical, connectivityOf, convertCircuitikz } from '../src/index.js';
import { emit } from '../src/emitter.js';
import { accepted, graphOf, randomCircuit, wrap } from './support.js';

/**
 * The emitter (R-5.3, R-3.5), checked without the oracle that will call it:
 * against documents worked out by hand, against where `@schemd/core` itself
 * puts each port of what was emitted, and against core's verdict on every
 * random circuit the graph accepts.
 */

const TITLE = 'Converted CircuiTikZ circuit';
const emitted = (body: string, env = '') => emit(accepted(body, env), TITLE);
const lines = (body: string, env = '') => emitted(body, env).source.split('\n');
const compiled = (body: string, env = '') => {
	const output = emitted(body, env);
	expect(diagnoseSchematic(output.source, output.fence), body).toEqual([]);
	return compileSchematic(output.source, output.fence).document;
};
const DECLARATION = /^(\w+):(\w+)(?: "([^"]*)")? at \((\d+), (\d+)\) #(\w+)(?: \[([^\]]*)\])?$/;
const declarations = (source: string) => source.split('\n').map((line) => DECLARATION.exec(line)).filter((m) => m !== null)
	.map((m) => ({ kind: m[1]!, id: m[2]!, label: m[3], x: Number(m[4]), y: Number(m[5]), color: m[6]!, options: m[7] }));

/** R-5.3.1, worked out here: where a TikZ point lands in schemd units, given every point of the drawing. */
function scale(points: readonly (readonly [number, number])[]) {
	const xs = points.map(([x]) => Math.round(x * 100)), ys = points.map(([, y]) => Math.round(y * 100));
	const minX = Math.min(...xs), maxY = Math.max(...ys);
	return { at: ([x, y]: readonly [number, number]) => ({ x: Math.round(x * 100) - minX + 80, y: maxY - Math.round(y * 100) + 80 }) };
}

describe('the layout of the document (R-5.3.6)', () => {
	it('declares parts in order of first appearance, then junctions by ID, then a blank line, then connections', () => {
		// J1 is at (2,0), which the TeX reaches before C1 and L1 exist; it is still declared after every part.
		expect(lines('\\draw (0,0) to[R=one] (2,0);\n\\draw (2,0) to[C] (4,0);\n\\draw (2,0) to[L] (2,2);\n\\draw (4,0) -- (4,2) to[battery1] (6,2);')).toEqual([
			'resistor:R1 "one" at (180, 280) #amber',
			'capacitor:C1 at (380, 280) #cyan',
			'inductor:L1 at (280, 180) #purple [orientation=up]',
			'source:B1 at (580, 80) #blue [type=battery orientation=left]',
			'junction:J1 at (280, 280) #slate',
			'',
			'R1.out -> J1.node #amber [ortho]',
			'J1.node -> C1.in #slate [ortho]',
			'J1.node -> L1.in #slate [ortho]',
			'C1.out -> B1.positive #cyan [ortho]',
			''
		]);
	});

	it('writes no blank line when nothing connects', () => {
		expect(emitted('\\draw (0,0) to[R] (2,0);').source).toBe('resistor:R1 at (180, 80) #amber\n');
		expect(emitted('\\draw (0,0) to[R] (2,0);\\draw (0,2) to[C] (2,2);').source).toBe('resistor:R1 at (180, 280) #amber\ncapacitor:C1 at (180, 80) #cyan\n');
	});

	it.each([
		'\\draw (0,0) to[R] (2,0);',
		'\\draw (0,0) to[R=a b] (2,0) to[C] (4,0);',
		'\\draw (0,0) to[battery1] (0,3) to[R=$R_1$] (3,3) to[R=$R_2$] (3,0) -- (0,0);\\draw (3,3) -- (5,3) to[C=$C_1$] (5,0) -- (3,0);'
	])('ends %s in exactly one newline, with no trailing whitespace and one blank line at most', (body) => {
		const { source } = emitted(body);
		expect(source).toMatch(/[^\n]\n$/);
		expect(source.split('\n').filter((line) => line !== line.trimEnd())).toEqual([]);
		expect(source.split('\n').slice(0, -1).filter((line) => line === '').length).toBeLessThanOrEqual(1);
		expect(source).not.toContain('\r');
	});

	it('writes every connection as an orthogonal one between two ports (R-5.2.3)', () => {
		const { source } = emitted('\\draw (0,0) to[battery1] (0,3) to[R] (3,3) to[R] (3,0) -- (0,0);\\draw (3,3) -- (5,3) to[C] (5,0) -- (3,0);');
		const connections = source.split('\n').filter((line) => line.includes(' -> '));
		expect(connections).toHaveLength(7);
		for (const line of connections) expect(line).toMatch(/^[A-Z]\d+\.(in|out|positive|negative|node) -> [A-Z]\d+\.(in|out|positive|negative|node) #(amber|cyan|purple|blue|slate) \[ortho\]$/);
	});

	// R-5.2.2, worked out by hand: a connection runs the way the pen first travelled, and leaves a part by the terminal
	// the pen left it by. It has the colour of what it leaves.
	it.each([
		['two parts that touch', '\\draw (0,0) to[R] (2,0) to[C] (4,0);', '', ['R1.out -> C1.in #amber [ortho]']],
		['a wire between two parts', '\\draw (0,0) to[R] (2,0) -- (4,0) to[C] (6,0);', '', ['R1.out -> C1.in #amber [ortho]']],
		['a path drawn from right to left', '\\draw (4,0) to[C] (2,0) to[R] (0,0);', '', ['C1.out -> R1.in #cyan [ortho]']],
		['an inverted first part', '\\draw (0,0) to[R,invert] (2,0) to[C] (4,0);', '', ['R1.in -> C1.in #amber [ortho]']],
		['an inverted second part', '\\draw (0,0) to[R] (2,0) to[C,invert] (4,0);', '', ['R1.out -> C1.out #amber [ortho]']],
		['a battery', '\\draw (0,0) to[battery1] (2,0) to[R] (4,0);', '', ['B1.negative -> R1.in #blue [ortho]']],
		['a battery under voltage dir=RP', '\\draw (0,0) to[battery1] (2,0) to[R] (4,0);', '[voltage dir=RP]', ['B1.positive -> R1.in #blue [ortho]']],
		['an inverted battery', '\\draw (0,0) to[battery1,invert] (2,0) to[R] (4,0);', '', ['B1.positive -> R1.in #blue [ortho]']],
		['a wire drawn later, from the second part back to the first', '\\draw (0,0) to[R] (2,0);\\draw (6,0) to[C] (4,0);\\draw (4,0) -- (2,0);', '', ['C1.out -> R1.out #cyan [ortho]']],
		['a wire between two junctions', '\\draw (0,0) to[R] (2,0) -- (4,0) to[C] (6,0);\\draw (2,0) to[L] (2,2);\\draw (4,0) to[L] (4,2);', '',
			['R1.out -> J1.node #amber [ortho]', 'J1.node -> J2.node #slate [ortho]', 'J2.node -> C1.in #slate [ortho]', 'J1.node -> L1.in #slate [ortho]', 'J2.node -> L2.in #slate [ortho]']],
		['three wires that meet where no part ends', '\\draw (0,0) to[R] (2,0) -- (3,0);\\draw (3,0) -- (3,2) to[C] (3,4);\\draw (3,0) -- (5,0) to[L] (7,0);', '',
			['R1.out -> J1.node #amber [ortho]', 'J1.node -> C1.in #slate [ortho]', 'J1.node -> L1.in #slate [ortho]']]
	])('writes the connections of %s', (_, body, env, connections) => {
		expect(lines(body, env).filter((line) => line.includes(' -> '))).toEqual(connections);
	});

	// Twelve resistors along a rail, and a capacitor down from each of the eleven points between them. Sorting IDs as
	// text would put J10 and J11 before J2. A junction is numbered when the TeX first reaches its point, here along
	// the rail, whichever drop is drawn first; a capacitor is numbered when it is drawn.
	it.each([['from left to right', false], ['from right to left', true]])('keeps IDs past 9 in numeric order, with the drops drawn %s', (_, backwards) => {
		const rail = `\\draw (0,0)${Array.from({ length: 12 }, (_, i) => ` to[R] (${2 * i + 2},0)`).join('')};`;
		const drops = Array.from({ length: 11 }, (_, i) => `\\draw (${2 * i + 2},0) to[C] (${2 * i + 2},-2);`);
		const found = declarations(emitted(rail + (backwards ? [...drops].reverse() : drops).join('')).source);
		const numbered = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
		expect(found.map((d) => d.id)).toEqual([...numbered('R', 12), ...numbered('C', 11), ...numbered('J', 11)]);
		const across = Array.from({ length: 11 }, (_, i) => 200 * i + 280);
		expect(found.filter((d) => d.kind === 'junction').map((d) => d.x)).toEqual(across);
		expect(found.filter((d) => d.kind === 'capacitor').map((d) => d.x)).toEqual(backwards ? [...across].reverse() : across);
	});

	it('writes a circuit at the component ceiling and the junction ceiling at once (R-2.5.3)', () => {
		// 512 capacitors hang from a rail of wires closed into a ring, so each of the 512 points of the rail is a junction.
		// Core is not asked about this one: it draws it, but routing its 1,023 connections is the slowest job these ceilings give it.
		const rail = `\\draw (1,0)${Array.from({ length: 511 }, (_, i) => ` -- (${i + 2},0)`).join('')} -- (512,1) -- (1,1) -- (1,0);`;
		const { source, sourceMap } = emitted(rail + Array.from({ length: 512 }, (_, i) => `\\draw (${i + 1},0) to[C] (${i + 1},-2);`).join(''));
		expect(declarations(source).map((d) => [d.id, d.x, d.y])).toEqual([
			...Array.from({ length: 512 }, (_, i) => [`C${i + 1}`, 100 * i + 80, 280]),
			...Array.from({ length: 512 }, (_, i) => [`J${i + 1}`, 100 * i + 80, 180])
		]);
		// 511 wires along the rail and 512 drops. The way back closes a ring, which adds no connection (R-5.1.5).
		expect(source.split('\n').filter((line) => line.includes(' -> '))).toHaveLength(1023);
		expect(sourceMap).toHaveLength(1024 + 1023);
	});

	it('writes a path of as many parts as the component ceiling allows, and core finds no fault in it (R-2.5.3)', () => {
		// 512 resistors end to end, each 1.2 units long: the last one ends 614.4 units from the first.
		const { source, fence } = emitted(`\\draw (0,0)${Array.from({ length: 512 }, (_, i) => ` to[R] (${(1.2 * (i + 1)).toFixed(2)},0)`).join('')};`);
		expect(declarations(source).map((d) => [d.id, d.x, d.y])).toEqual(Array.from({ length: 512 }, (_, i) => [`R${i + 1}`, 120 * i + 140, 80]));
		expect(source.split('\n').filter((line) => line.includes(' -> '))).toEqual(Array.from({ length: 511 }, (_, i) => `R${i + 1}.out -> R${i + 2}.in #amber [ortho]`));
		expect(diagnoseSchematic(source, fence)).toEqual([]);
	});

	it('emits the same document twice, and a new one each time', () => {
		const circuit = accepted('\\draw (0,0) to[R] (2,0) -- (2,2) to[C] (0,2) -- (0,0);');
		const first = emit(circuit, TITLE), second = emit(circuit, TITLE);
		expect(second).toEqual(first);
		expect(second.sourceMap).not.toBe(first.sourceMap);
		expect(second.fence).not.toBe(first.fence);
	});
});

describe('declarations (R-4.4.1, R-4.5.4, R-5.3.3, R-5.3.5)', () => {
	it.each([
		['R', 'resistor:R1 at (180, 80) #amber'], ['resistor', 'resistor:R1 at (180, 80) #amber'],
		['american resistor', 'resistor:R1 at (180, 80) #amber'], ['european resistor', 'resistor:R1 at (180, 80) #amber [standard=iec]'],
		['C', 'capacitor:C1 at (180, 80) #cyan'], ['capacitor', 'capacitor:C1 at (180, 80) #cyan'],
		['L', 'inductor:L1 at (180, 80) #purple'], ['inductor', 'inductor:L1 at (180, 80) #purple'],
		['american inductor', 'inductor:L1 at (180, 80) #purple'], ['cute inductor', 'inductor:L1 at (180, 80) #purple'],
		['european inductor', 'inductor:L1 at (180, 80) #purple [standard=iec]'],
		// The positive plate is at the start, on the left: core's battery has it on the right, so it is turned round.
		['battery1', 'source:B1 at (180, 80) #blue [type=battery orientation=left]']
	])('declares to[%s] as %s', (alias, line) => {
		expect(lines(`\\draw (0,0) to[${alias}] (2,0);`)[0]).toBe(line);
	});

	it('declares a part with no label with none, so core draws only its designator', () => {
		expect(lines('\\draw (0,0) to[R] (2,0);')[0]).toBe('resistor:R1 at (180, 80) #amber');
		expect(compiled('\\draw (0,0) to[R] (2,0);').components[0]).toMatchObject({ id: 'R1', label: '' });
	});

	it('also declares a junction without a label', () => {
		const document = compiled('\\draw (0,0) to[R] (2,0);\\draw (2,0) to[C] (4,0);\\draw (2,0) to[L] (2,2);');
		expect(document.components.find((c) => c.kind === 'junction')).toMatchObject({ id: 'J1', label: '' });
	});

	it('numbers each kind from 1 in the order the TeX reaches it', () => {
		const source = emitted('\\draw (0,0) to[R] (2,0) to[C] (4,0) to[R] (6,0) to[L] (8,0) to[battery1] (10,0) to[C] (12,0) to[battery1] (14,0);').source;
		expect(declarations(source).map((d) => `${d.kind}:${d.id}`)).toEqual(['resistor:R1', 'capacitor:C1', 'resistor:R2', 'inductor:L1', 'source:B1', 'capacitor:C2', 'source:B2']);
	});

	it('gives each kind its colour, and a connection the colour of the part it leaves', () => {
		const source = emitted('\\draw (0,0) to[battery1] (2,0) to[R] (4,0) to[C] (6,0) to[L] (8,0);').source;
		expect(declarations(source).map((d) => [d.kind, d.color])).toEqual([['source', 'blue'], ['resistor', 'amber'], ['capacitor', 'cyan'], ['inductor', 'purple']]);
		expect(source.split('\n').filter((line) => line.includes(' -> '))).toEqual(['B1.negative -> R1.in #blue [ortho]', 'R1.out -> C1.in #amber [ortho]', 'C1.out -> L1.in #cyan [ortho]']);
	});

	it('writes only the options a part needs', () => {
		expect(lines('\\draw (0,0) to[R] (2,0);')[0]).not.toContain('[');
		expect(lines('\\draw (0,0) to[R] (0,2);')[0]).toMatch(/ \[orientation=up\]$/);
		expect(lines('\\draw (0,0) to[battery1] (2,0);', '[voltage dir=RP]')[0]).toMatch(/ \[type=battery\]$/);
		expect(lines('\\draw (0,0) to[battery1] (0,2);')[0]).toMatch(/ \[type=battery orientation=down\]$/);
	});
});

describe('labels as core reads them back (R-4.5)', () => {
	it.each([
		['100', '100'], ['4.7k', '4.7k'], ['a b', 'a b'], ["Bob's 100.5 / (2): +", "Bob's 100.5 / (2): +"], ['α', 'α'], ['Ω1', 'Ω1'], ['日本', '日本'],
		['$R_1$', 'R_1'], ['{$R_1$}', 'R_1'], ['$R_{1}^{2}$', 'R_{1}^{2}'], ['$10\\mu F$', '10\\mu{}F'], ['$R_{1}\\,\\Omega$', 'R_{1} \\Omega'], ['$2\\pi$', '2\\pi'],
		// A comma can only be written inside the braces that keep it out of the option list.
		['{$a,b$}', 'a,b'], ['{$V_{1},V_{2}$}', 'V_{1},V_{2}']
	])('declares %s as "%s", and core reads that label back', (text, label) => {
		const body = `\\draw (0,0) to[R=${text}] (2,0);`;
		expect(lines(body)[0]).toBe(`resistor:R1 "${label}" at (180, 80) #amber`);
		expect(compiled(body).components[0]!.label).toBe(label);
	});

	// Every character R-4.5.3 lets through, between two letters: none may end the quoted label or be changed by core's parser.
	it.each([...' .-+/():\'', ...'_^'].map((c) => [c]))('keeps the character %j inside the quotes', (c) => {
		const math = '_^'.includes(c);
		const body = `\\draw (0,0) to[R=${math ? `$a${c}b$` : `a${c}b`}] (2,0);`;
		expect(compiled(body).components[0]!.label).toBe(`a${c}b`);
	});
});

describe('label placement and fence label mode (R-4.4.2, R-5.3.1, R-5.3.2)', () => {
	const DIRS: [string, number, number, string, string][] = [
		['right', 2, 0, 'top', 'bottom'],
		['down', 0, -2, 'right', 'left'],
		['left', -2, 0, 'bottom', 'top'],
		['up', 0, 2, 'left', 'right']
	];
	const KEYS: [string, 'none' | 'ccw' | 'cw'][] = [
		['NAME', 'none'], ['l', 'none'],
		['l^', 'ccw'], ['a^', 'ccw'],
		['l_', 'cw'], ['a', 'cw'], ['a_', 'cw']
	];

	it.each(DIRS.flatMap(([dir, dx, dy, ccw, cw]) => KEYS.flatMap(([key, side]) => [false, true].map((invert) => ({
		dir, dx, dy, key, invert, pos: side === 'none' ? undefined : side === 'ccw' ? ccw : cw
	})))))('maps %s drawn %s (invert=%s) to label-pos=%s', ({ dx, dy, key, invert, pos }) => {
		const spec = key === 'NAME' ? `R=10k${invert ? ',invert' : ''}` : `R,${key}=10k${invert ? ',invert' : ''}`;
		const body = `\\draw (0,0) to[${spec}] (${dx},${dy});`;
		const output = emitted(body);
		const [decl] = declarations(output.source);
		if (pos === undefined) expect(decl!.options ?? '').not.toContain('label-pos=');
		else expect(decl!.options).toContain(`label-pos=${pos}`);
		expect(diagnoseSchematic(output.source, output.fence)).toEqual([]);
		const [component] = compileSchematic(output.source, output.fence).document.components;
		expect(component!.label).toBe('10k');
		if (pos !== undefined) expect(component!.labelPos).toBe(pos);
	});

	it('emits label-pos alongside variant and orientation options on batteries', () => {
		expect(lines('\\draw (0,0) to[battery1,l_=5V] (0,2);')[0]).toBe('source:B1 "5V" at (80, 180) #blue [type=battery orientation=down label-pos=right]');
		expect(lines('\\draw (0,0) to[battery1,l^=5V] (0,2);', '[voltage dir=RP]')[0]).toBe('source:B1 "5V" at (80, 180) #blue [type=battery orientation=up label-pos=left]');
	});

	it('emits fence.labels only when the mode differs from the default both', () => {
		const circuit = accepted('\\draw (0,0) to[R=100] (2,0);');
		expect(emit(circuit, TITLE).fence).toEqual({ bounds: 'auto', title: TITLE });
		expect(emit(circuit, TITLE, 'both').fence).toEqual({ bounds: 'auto', title: TITLE });
		for (const mode of ['value', 'id', 'none'] as const) {
			const output = emit(circuit, TITLE, mode);
			expect(output.fence).toEqual({ bounds: 'auto', title: TITLE, labels: mode });
			expect(diagnoseSchematic(output.source, output.fence)).toEqual([]);
		}
	});
});

describe('orientation, from the ports core gives the emitted part (R-5.3.2, R-4.4.3)', () => {
	const directions: [string, number, number][] = [['right', 1, 0], ['left', -1, 0], ['up', 0, 1], ['down', 0, -1]];
	const cases = ['R', 'C', 'L', 'battery1', 'battery', 'battery2', 'D', 'zD', 'leD', 'nos', 'ospst', 'cspst', 'closing switch', 'switch', 'spst', 'opening switch', 'normal open switch', 'ncs', 'push button', 'ncpb'].flatMap((kind) => directions.flatMap(([direction, dx, dy]) =>
		[false, true].flatMap((invert) => [false, true].map((fix) => ({ kind, direction, dx, dy, invert, fix })))));

	it.each(cases)('$kind drawn $direction, invert $invert, voltage dir=RP $fix', ({ kind, dx, dy, invert, fix }) => {
		const from: [number, number] = [1, 1], to: [number, number] = [1 + 2 * dx, 1 + 2 * dy];
		const body = `\\draw (${from[0]},${from[1]}) to[${kind}${invert ? ',invert' : ''}] (${to[0]},${to[1]});`;
		const [component] = compiled(body, fix ? '[voltage dir=RP]' : '').components;
		// R-4.4.3 and R-4.4.2, stated here: which terminal is at the start of the segment.
		const start = kind.startsWith('battery') ? (invert !== fix ? 'negative' : 'positive') : ['D', 'zD', 'leD'].includes(kind) ? (invert ? 'cathode' : 'anode') : invert ? 'out' : 'in';
		const end = { in: 'out', out: 'in', positive: 'negative', negative: 'positive', anode: 'cathode', cathode: 'anode' }[start]!;
		const a = resolvePortPoint(component!, start), b = resolvePortPoint(component!, end);
		const { at } = scale([from, to]), A = at(from), B = at(to);
		// The start terminal is toward the start of the segment and the end terminal toward its end, on its line.
		expect([Math.sign(b.x - a.x), Math.sign(b.y - a.y)]).toEqual([Math.sign(B.x - A.x), Math.sign(B.y - A.y)]);
		expect(dx === 0 ? [a.x, b.x] : [a.y, b.y]).toEqual(dx === 0 ? [A.x, A.x] : [A.y, A.y]);
		// And the part sits at the middle of the segment, between its two terminals.
		expect([component!.x, component!.y]).toEqual([(A.x + B.x) / 2, (A.y + B.y) / 2]);
		expect([(a.x + b.x) / 2, (a.y + b.y) / 2]).toEqual([component!.x, component!.y]);
	});

	// placement() ends in 'up' for whatever is not drawn rightward, leftward or toward smaller y. Only a part drawn
	// toward larger y gets there: one with no length, or along no axis, is refused before any circuit exists (R-4.4.4).
	it.each([
		['with no length', '\\draw (0,0) to[R] (0,0);'],
		['with no length after a relative step', '\\draw (1,1) to[C] ++(0,0);'],
		['with no length between two names', '\\coordinate (A) at (2,2);\\coordinate (B) at (2.00,2);\\draw (A) to[L] (B);'],
		['along a diagonal', '\\draw (0,0) to[R] (2,2);'],
		['a hundredth of a unit off its axis', '\\draw (0,0) to[battery1] (2,0.01);']
	])('is never asked which way a part %s points', (_, body) => {
		const { ok, source, diagnostics } = convertCircuitikz(wrap(body));
		expect([ok, source, diagnostics.map((d) => `${d.severity} ${d.code}`)]).toEqual([false, undefined, ['error geometry']]);
	});

	it('never writes the default orientation', () => {
		for (const { kind, dx, dy, invert, fix } of cases) {
			const { source } = emitted(`\\draw (1,1) to[${kind}${invert ? ',invert' : ''}] (${1 + 2 * dx},${1 + 2 * dy});`, fix ? '[voltage dir=RP]' : '');
			expect(source).not.toContain('orientation=right');
		}
	});

	it('writes each of the three other orientations for some part', () => {
		const written = new Set(cases.map(({ kind, dx, dy, invert }) => /orientation=(\w+)/.exec(emitted(`\\draw (1,1) to[${kind}${invert ? ',invert' : ''}] (${1 + 2 * dx},${1 + 2 * dy});`).source)?.[1]));
		expect([...written].sort()).toEqual(['down', 'left', 'up', undefined]);
	});
});

describe('grounds, hung below their point (R-5.3.2)', () => {
	const CASES: [string, string, string[]][] = [
		['at the bottom of a vertical resistor', '\\draw (0,2) to[R] (0,0) node[ground]{};',
			['resistor:R1 at (80, 180) #amber [orientation=down]', 'ground:G1 at (80, 406) #slate [style=earth label-pos=right]', '', 'R1.out -> G1.in #amber [ortho]', '']],
		['at the end of a horizontal resistor', '\\draw (0,0) to[R] (2,0) node[ground]{};',
			['resistor:R1 at (180, 80) #amber', 'ground:G1 at (280, 206) #slate [style=earth label-pos=right]', '', 'R1.out -> G1.in #amber [ortho]', '']],
		// sground and cground hang from the same anchor as ground (pgfcircmonopoles.tex lines 62-83, 148 and 202).
		['drawn as sground, core\'s signal ground', '\\draw (0,0) to[R] (2,0) node[sground]{};',
			['resistor:R1 at (180, 80) #amber', 'ground:G1 at (280, 206) #slate [style=signal label-pos=right]', '', 'R1.out -> G1.in #amber [ortho]', '']],
		['drawn as cground, core\'s chassis ground', '\\draw (0,0) to[R] (2,0) node[cground]{};',
			['resistor:R1 at (180, 80) #amber', 'ground:G1 at (280, 206) #slate [style=chassis label-pos=right]', '', 'R1.out -> G1.in #amber [ortho]', '']],
		['where two components meet', '\\draw (0,0) to[R] (2,0) node[ground]{} to[C] (4,0);',
			['resistor:R1 at (180, 80) #amber', 'ground:G1 at (280, 206) #slate [style=earth label-pos=right]', 'capacitor:C1 at (380, 80) #cyan', 'junction:J1 at (280, 80) #slate', '',
				'R1.out -> J1.node #amber [ortho]', 'J1.node -> G1.in #slate [ortho]', 'J1.node -> C1.in #slate [ortho]', '']],
		['at the end of a wire drawn down from a junction', '\\draw (0,0) to[R] (2,0) to[C] (4,0);\n\\draw (2,0) -- (2,-2) node[ground]{};',
			['resistor:R1 at (180, 80) #amber', 'capacitor:C1 at (380, 80) #cyan', 'ground:G1 at (280, 406) #slate [style=earth label-pos=right]', 'junction:J1 at (280, 80) #slate', '',
				'R1.out -> J1.node #amber [ortho]', 'J1.node -> C1.in #slate [ortho]', 'J1.node -> G1.in #slate [ortho]', '']]
	];

	it.each(CASES)('writes a ground %s', (_, body, expected) => {
		expect(lines(body)).toEqual(expected);
	});

	it.each(CASES)('puts in 84 units straight below the point, as core reads it back: %s', (_, body) => {
		const document = compiled(body);
		const ground = document.components.find((c) => c.kind === 'ground')!;
		const { at } = scale([...body.matchAll(/\((-?[\d.]+),(-?[\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const));
		const point = at([...body.matchAll(/\((-?[\d.]+),(-?[\d.]+)\) node\[[sc]?ground\]/g)].map((m) => [Number(m[1]), Number(m[2])] as const)[0]!);
		expect(resolvePortPoint(ground, 'in')).toEqual({ x: point.x, y: point.y + 84 });
		expect([ground.x, ground.y]).toEqual([point.x, point.y + 126]);
	});

	// Core 1.7.0 writes the anchor as an attribute, and earlier releases as a style.
	it('draws the earth symbol, with its designator right of the wire that comes down to it', () => {
		const output = emitted('\\draw (0,0) to[R] (2,0) node[ground]{};');
		const svg = compileSchematic(output.source, output.fence).svg;
		expect(svg).toContain('ground-earth');
		const designator = /<text class="schematic-designator" x="(-?[\d.]+)" y="-?[\d.]+" (?:style="text-anchor:start"|text-anchor="start")>G1<\/text>/.exec(svg);
		expect(Number(designator?.[1])).toBeGreaterThan(0);
	});

	it('maps a ground to its node, and a connection to it to whichever of the two was drawn second', () => {
		const output = emitted('\\draw (0,0) node[ground]{} to[R] (2,0) node[ground]{};');
		const tex = wrap('\\draw (0,0) node[ground]{} to[R] (2,0) node[ground]{};').split('\n'), schemd = output.source.split('\n');
		expect(output.sourceMap.map((m) => [schemd[m.schemdLine - 1], `${m.line}:${m.column}`, tex[m.line - 1]!.slice(m.column - 1, m.endColumn - 1)])).toEqual([
			['ground:G1 at (80, 206) #slate [style=earth label-pos=right]', '2:13', 'node'],
			['resistor:R1 at (180, 80) #amber', '2:28', 'to[R]'],
			['ground:G2 at (280, 206) #slate [style=earth label-pos=right]', '2:40', 'node'],
			['R1.in -> G1.in #amber [ortho]', '2:28', 'to[R]'],
			['R1.out -> G2.in #amber [ortho]', '2:40', 'node']
		]);
	});
});

describe('scale, translation and the fence (R-5.3.1)', () => {
	it.each([
		'\\draw (0,0) to[R] (2,0);',
		'\\draw (0,0) to[R] (0,2);',
		'\\draw (-3,-1) to[R] (-1,-1) -- (-1,4) to[C] (-3,4) -- (-3,-1);',
		'\\draw (0.5,0.25) to[R] (2.75,0.25);',
		'\\draw (0,0) to[R] (10484.16,0);'
	])('states no size for %s: core measures the sheet from the drawing', (body) => {
		expect(emitted(body).fence).toEqual({ bounds: 'auto', title: TITLE });
	});

	it('gets from core a sheet that grows with a label, to both sides of the part it is centred on', () => {
		const sheet = (label: string) => { const { source, fence } = emitted(`\\draw (0,0) to[R${label}] (0,2);`); return compileSchematic(source, fence).sheet; };
		const [bare, short, long] = [sheet(''), sheet(`=${'a'.repeat(22)}`), sheet(`=${'a'.repeat(40)}`)];
		expect([bare.width < short.width, short.width < long.width]).toEqual([true, true]);
		expect([short.x < bare.x, long.x < short.x]).toEqual([true, true]);
		// The label reaches left of x = 0, where a fence that stated its size ended.
		expect(long.x).toBeLessThan(0);
		expect(long.x + long.width).toBeGreaterThan(160);
		// It is beside the part, not above or below it.
		expect([long.y, long.height]).toEqual([bare.y, bare.height]);
	});

	it('passes the title through and adds no other field', () => {
		expect(emit(accepted('\\draw (0,0) to[R] (2,0);'), 'Ohm\'s "law" & more')).toMatchObject({ fence: { bounds: 'auto', title: 'Ohm\'s "law" & more' } });
		expect(Object.keys(emitted('\\draw (0,0) to[R] (2,0);')).sort()).toEqual(['fence', 'source', 'sourceMap']);
	});

	it('puts the leftmost and topmost points of the drawing 80 units from the edge', () => {
		// The junction is the leftmost point and the topmost one: it lands on (80, 80).
		const body = '\\draw (5,7) to[R] (7,7);\\draw (5,7) to[C] (5,5);\\draw (5,7) -- (6,6) to[L] (8,6);';
		expect(declarations(emitted(body).source).find((d) => d.kind === 'junction')).toMatchObject({ x: 80, y: 80 });
	});

	// What sits on each edge of the drawing, and where the translation puts everything the document declares. Worked out by hand.
	it.each([
		['a junction on the left edge', '\\draw (0,2) to[R] (0,4);\\draw (0,2) to[C] (0,0);\\draw (0,2) to[L] (2,2);', { R1: [80, 180], C1: [80, 380], L1: [180, 280], J1: [80, 280] }],
		['a junction on the top edge', '\\draw (0,0) to[R] (2,0);\\draw (2,0) to[C] (4,0);\\draw (2,0) to[L] (2,-2);', { R1: [180, 80], C1: [380, 80], L1: [280, 180], J1: [280, 80] }],
		['a junction on the right edge', '\\draw (2,2) to[R] (2,4);\\draw (2,2) to[C] (2,0);\\draw (0,2) to[L] (2,2);', { R1: [280, 180], C1: [280, 380], L1: [180, 280], J1: [280, 280] }],
		['a junction on the bottom edge', '\\draw (0,0) to[R] (2,0);\\draw (2,0) to[C] (4,0);\\draw (2,0) to[L] (2,2);', { R1: [180, 280], C1: [380, 280], L1: [280, 180], J1: [280, 280] }],
		// A slanted wire lets a junction sit in a corner: three ends meet at (4,0), the rightmost and lowest point.
		['a junction in the bottom right corner', '\\draw (2,0) to[R] (4,0);\\draw (4,0) to[C] (4,2);\\draw (4,0) -- (3,1) to[L] (1,1);', { R1: [280, 280], C1: [380, 180], L1: [180, 180], J1: [380, 280] }],
		// The right and bottom edges hold only corners of a wire, which the document does not declare.
		['only the corners of a wire on two edges', '\\draw (1,0) to[R] (3,0) -- (4,0) -- (4,-3) -- (0,-3) -- (0,-2) to[C] (0,-1);', { R1: [280, 80], C1: [80, 230] }]
	])('with %s, puts each declaration 80 units in from the left and the top of the drawing', (_, body, positions) => {
		expect(Object.fromEntries(declarations(emitted(body).source).map((d) => [d.id, [d.x, d.y]]))).toEqual(positions);
	});

	it('flips y: what TikZ draws higher has the smaller schemd y', () => {
		const [low, high] = declarations(emitted('\\draw (0,0) to[R] (2,0);\\draw (0,3) to[C] (2,3);').source);
		expect([low!.id, low!.y, high!.id, high!.y]).toEqual(['R1', 380, 'C1', 80]);
	});

	it.each([[0, 0], [-10, 7], [3, -4], [0.5, 0.25], [-0.01, 0.01], [400, -400], [5000.13, 5000.87]])('writes the same bytes after a shift by (%s, %s)', (dx, dy) => {
		const p = (x: number, y: number) => `(${(x + dx).toFixed(2)},${(y + dy).toFixed(2)})`;
		const shape = `\\draw ${p(0, 0)} to[R=100] ${p(2, 0)} -- ${p(2, 2)} to[C] ${p(0, 2)} -- ${p(0, 0)};\\draw ${p(2, 0)} -- ${p(4, 0)} to[L] ${p(4, 2)} -- ${p(2, 2)};`;
		expect(emitted(shape).source).toBe(emitted('\\draw (0,0) to[R=100] (2,0) -- (2,2) to[C] (0,2) -- (0,0);\\draw (2,0) -- (4,0) to[L] (4,2) -- (2,2);').source);
	});
});

describe('positions (R-5.3.2, R-5.3.4)', () => {
	it.each([
		// One part, 0.85 units long: its midpoint is on a half unit, and is floored after the flip.
		['\\draw (0,0) to[R] (0.85,0);', [[122, 80]]],
		['\\draw (0.85,0) to[R] (0,0);', [[122, 80]]],
		// Flooring the TikZ midpoint and flipping afterwards would give 123 in both of these.
		['\\draw (0,0) to[C] (0,0.85);', [[80, 122]]],
		['\\draw (0,0) to[C] (0,-0.85);', [[80, 122]]],
		['\\draw (0,0.85) to[C] (0,0);', [[80, 122]]],
		['\\draw (-0.01,-0.01) to[R] (0.84,-0.01);', [[122, 80]]],
		['\\draw (-0.01,-0.01) to[R] (0.84,-0.01);\\draw (2.84,-0.01) to[C] (2.84,0.84);', [[122, 165], [365, 122]]],
		['\\draw (-7.77,3.33) to[L] (-7.77,1.5);', [[80, 171]]],
		// Adding one local offset to a still-absolute endpoint can round a half-unit up.
		['\\draw (90071992547406.90,0) to[R] ++(1.50,0) to[R,l^=X] ++(1.01,0);', [[155, 80], [280, 80]]],
		['\\draw (0,90071992547409.89) to[R] ++(0,-1.50) to[R,l^=X] ++(0,-1.01);', [[80, 155], [80, 280]]],
		// Whole midpoints are untouched.
		['\\draw (0,0) to[R] (0.84,0);', [[122, 80]]],
		['\\draw (0,0) to[R] (0.86,0);', [[123, 80]]]
	])('places %s at %j', (body, positions) => {
		expect(declarations(emitted(body).source).map((d) => [d.x, d.y])).toEqual(positions);
	});

	it('places a junction on its vertex', () => {
		const body = '\\draw (0,0) to[R] (2.5,0);\\draw (2.5,0) to[C] (5,0);\\draw (2.5,0) to[L] (2.5,-2.25);';
		const { at } = scale([[0, 0], [2.5, 0], [5, 0], [2.5, -2.25]]);
		expect(declarations(emitted(body).source).filter((d) => d.kind === 'junction').map((d) => ({ x: d.x, y: d.y }))).toEqual([at([2.5, 0])]);
	});

	it.each([
		'\\draw (0,0) to[R] (10484.16,0);',
		'\\draw (-9000.55,9000.25) to[R] (-8998.5,9000.25) -- (-8998.5,8990.01) to[C] (-9000.55,8990.01) -- (-9000.55,9000.25);',
		'\\draw (0,0) to[R] (0.85,0) -- (0.85,-1.11) to[C] (0,-1.11) -- (0,0);'
	])('writes every number of %s as a plain non-negative integer', (body) => {
		// Every number, with any sign, fraction or exponent it has: IDs such as R1 hold plain digits too.
		expect(emitted(body).source.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)!.filter((token) => !/^\d+$/.test(token))).toEqual([]);
	});
});

describe('the source map (R-3.5)', () => {
	/** Each mapped schemd line with the position and the text of the TeX it points at. */
	const mapped = (body: string) => {
		const output = emitted(body);
		const tex = wrap(body).split('\n'), schemd = output.source.split('\n');
		return output.sourceMap.map((m) => [schemd[m.schemdLine - 1], `${m.line}:${m.column}`, tex[m.line - 1]!.slice(m.column - 1, m.endColumn - 1)]);
	};

	it('has exactly one entry for each non-blank line, in order', () => {
		for (const body of ['\\draw (0,0) to[R] (2,0);', '\\draw (0,0) to[R] (2,0) to[C] (4,0);', '\\draw (0,0) to[R] (2,0);\\draw (2,0) to[C] (4,0);\\draw (2,0) to[L] (2,2);']) {
			const { source, sourceMap } = emitted(body);
			const nonBlank = source.split('\n').map((line, index) => [line, index + 1] as const).filter(([line]) => line !== '').map(([, number]) => number);
			expect(sourceMap.map((m) => m.schemdLine)).toEqual(nonBlank);
			for (const m of sourceMap) expect(Object.keys(m).sort()).toEqual(['column', 'endColumn', 'line', 'schemdLine']);
		}
	});

	it('points a part at its to[...], a junction at the coordinate where its segments meet, and a connection at the operation that made it', () => {
		expect(mapped('\\draw (0,0) to[battery1] (0,3)\n  to[R=$R_1$] (3,3)\n  to[R=$R_2$] (3,0) -- (0,0);\n\\draw (3,3) -- (5,3) to[C=$C_1$] (5,0) -- (3,0);')).toEqual([
			['source:B1 at (80, 230) #blue [type=battery orientation=down]', '2:13', 'to[battery1]'],
			['resistor:R1 "R_1" at (230, 80) #amber', '3:3', 'to[R=$R_1$]'],
			['resistor:R2 "R_2" at (380, 230) #amber [orientation=down]', '4:3', 'to[R=$R_2$]'],
			['capacitor:C1 "C_1" at (580, 230) #cyan [orientation=down]', '5:22', 'to[C=$C_1$]'],
			['junction:J1 at (380, 80) #slate', '3:15', '(3,3)'],
			['junction:J2 at (380, 380) #slate', '4:15', '(3,0)'],
			// Two parts that touch: the operation that drew the second one made the connection.
			['B1.negative -> R1.in #blue [ortho]', '3:3', 'to[R=$R_1$]'],
			['R1.out -> J1.node #amber [ortho]', '3:3', 'to[R=$R_1$]'],
			['J1.node -> R2.in #slate [ortho]', '4:3', 'to[R=$R_2$]'],
			['R2.out -> J2.node #amber [ortho]', '4:3', 'to[R=$R_2$]'],
			// A wire: the first wire drawn on the way.
			['J2.node -> B1.positive #slate [ortho]', '4:21', '--'],
			['J1.node -> C1.in #slate [ortho]', '5:13', '--'],
			['C1.out -> J2.node #cyan [ortho]', '5:40', '--']
		]);
	});

	it.each([
		['|-', '\\draw (0,0) to[R] (2,0) |- (4,2) to[C] (6,2);', '|-'],
		['-|', '\\draw (0,0) to[R] ++(2,0) -| ++(2,2) to[C] ++(2,0);', '-|'],
		['to[short]', '\\draw (0,0) to[R] (2,0) to[short] (4,0) to[C] (6,0);', 'to[short]'],
		['the earliest of two wires drawn apart', '\\draw (0,0) to[R] (2,0);\\draw (6,0) to[C] (8,0);\\draw (6,0) -- (4,0);\\draw (2,0) to[short] (4,0);', '--']
	])('points a connection made by %s at that operation', (_, body, operation) => {
		const [, , connection] = mapped(body);
		expect(connection![2]).toBe(operation);
	});

	// Lines end at \n, \r\n or \r, and a column counts UTF-16 code units (R-4.1.4). Each row is a whole document, so
	// that its line endings are its own, and every position in it was counted by hand: line:column-endColumn, then
	// the TeX between the two columns.
	it.each([
		['tabs before an operation on a line of its own', '\\begin{circuitikz}\n\t\\draw (0,0)\n\t\tto[R]\n\t\t(2,0);\n\\end{circuitikz}', ['R1 3:3-8 to[R]']],
		// Each of the two letters is two code units, so to[C] starts at column 30 and not at 28.
		['two letters outside the BMP in a label', '\\begin{circuitikz}\n\\draw (0,0) to[R=𝛼𝛽] (2,0) to[C] (4,0);\n\\end{circuitikz}', ['R1 2:13-23 to[R=𝛼𝛽]', 'C1 2:30-35 to[C]', 'R1.out -> C1.in 2:30-35 to[C]']],
		['comments that hold such letters', '\\begin{circuitikz}\n% 😀😀\n\\draw (0,0) to[R] (2,0); % 😀\n\\draw (2,0) to[C] (4,0);\n\\end{circuitikz}', ['R1 3:13-18 to[R]', 'C1 4:13-18 to[C]', 'R1.out -> C1.in 4:13-18 to[C]']],
		['lines that end in \\r\\n', '\\begin{circuitikz}\r\n\\draw (0,0) to[R] (2,0)\r\n  to[C] (4,0);\r\n\\end{circuitikz}', ['R1 2:13-18 to[R]', 'C1 3:3-8 to[C]', 'R1.out -> C1.in 3:3-8 to[C]']],
		['lines that end in \\r alone', '\\begin{circuitikz}\r\\draw (0,0) to[R] (2,0)\r  to[C] (4,0);\r\\end{circuitikz}', ['R1 2:13-18 to[R]', 'C1 3:3-8 to[C]', 'R1.out -> C1.in 3:3-8 to[C]']],
		// \r\n, \n, then \r twice: the second \r ends an empty fourth line.
		['every line ending in one document', '\\begin{circuitikz}\r\n\\draw (0,0) to[R] (2,0)\n  to[C] (4,0);\r\r\\draw (4,0) -- (4,2) to[L] (2,2);\n\\end{circuitikz}',
			['R1 2:13-18 to[R]', 'C1 3:3-8 to[C]', 'L1 5:22-27 to[L]', 'R1.out -> C1.in 3:3-8 to[C]', 'C1.out -> L1.in 5:13-15 --']],
		['a whole document on one line', '\\begin{circuitikz}\\draw (0,0) to[R] (2,0); \\draw (2,0) to[C] (4,0); \\draw (2,0) to[L] (2,2);\\end{circuitikz}',
			['R1 1:31-36 to[R]', 'C1 1:56-61 to[C]', 'L1 1:81-86 to[L]', 'J1 1:37-42 (2,0)', 'R1.out -> J1.node 1:31-36 to[R]', 'J1.node -> C1.in 1:56-61 to[C]', 'J1.node -> L1.in 1:81-86 to[L]']],
		// The junction is first reached by a relative coordinate, and is mapped to all of it.
		['relative coordinates', '\\begin{circuitikz}\n\\draw (0,0) to[R] ++(2,0) to[C] ++(2,0);\n\\draw (2,0) to[L] +(0,2);\n\\end{circuitikz}',
			['R1 2:13-18 to[R]', 'C1 2:27-32 to[C]', 'L1 3:13-18 to[L]', 'J1 2:19-26 ++(2,0)', 'R1.out -> J1.node 2:13-18 to[R]', 'J1.node -> C1.in 2:27-32 to[C]', 'J1.node -> L1.in 3:13-18 to[L]']],
		['blanks inside an operation', '\\begin{circuitikz}\n\\draw (0,0) to[R] (2,0) to [ short ] (4,0) to[C] (6,0) --(6,2) to[L] (4,2);\n\\end{circuitikz}',
			['R1 2:13-18 to[R]', 'C1 2:44-49 to[C]', 'L1 2:64-69 to[L]', 'R1.out -> C1.in 2:25-37 to [ short ]', 'C1.out -> L1.in 2:56-58 --']],
		// A mapping has one line. What is written across two is mapped to its first token, so no entry ends before it starts.
		['an operation written across two lines', '\\begin{circuitikz}\n\\draw (0,0) to[R=a\n  b] (2,0) to[\n C ] (4,0);\n\\end{circuitikz}', ['R1 2:13-15 to', 'C1 3:12-14 to', 'R1.out -> C1.in 3:12-14 to']],
		['a coordinate written across two lines', '\\begin{circuitikz}\n\\draw (0,0) to[R] (2,\n0);\\draw (2,0) to[C] (4,0);\\draw (2,0) to[L] (2,2);\n\\end{circuitikz}',
			['R1 2:13-18 to[R]', 'C1 3:16-21 to[C]', 'L1 3:40-45 to[L]', 'J1 2:19-20 (', 'R1.out -> J1.node 2:13-18 to[R]', 'J1.node -> C1.in 3:16-21 to[C]', 'J1.node -> L1.in 3:40-45 to[L]']]
	])('counts lines and columns through %s', (_, tex, entries) => {
		const { circuit } = graphOf(tex);
		const output = emit(circuit!, TITLE);
		const texLines = tex.split(/\r\n|\r|\n/), schemd = output.source.split('\n');
		// A declaration is named by its ID, and a connection by its two ends.
		const subject = (line: string) => line.includes(' -> ') ? line.slice(0, line.indexOf(' #')) : DECLARATION.exec(line)![2]!;
		expect(output.sourceMap.map((m) => `${subject(schemd[m.schemdLine - 1]!)} ${m.line}:${m.column}-${m.endColumn} ${texLines[m.line - 1]!.slice(m.column - 1, m.endColumn - 1)}`)).toEqual(entries);
	});

	it('points a junction at the named coordinate in the path, not at its definition', () => {
		const rows = mapped('\\coordinate (A) at (2,0);\n\\draw (0,0) to[R] (A);\n\\draw (A) to[C] (4,0);\n\\draw (A) to[L] (2,2);');
		expect(rows.find(([line]) => line!.startsWith('junction'))).toEqual(['junction:J1 at (280, 280) #slate', '3:19', '(A)']);
	});
});

describe('what core makes of every random circuit the graph accepts (R-3.3, ahead of the oracle)', () => {
	const KINDS: Record<string, [string, string, string, string]> = { R: ['resistor', 'R', 'in', 'out'], C: ['capacitor', 'C', 'in', 'out'], L: ['inductor', 'L', 'in', 'out'], battery1: ['source', 'B', 'positive', 'negative'] };
	// What each part is labelled with, by turns: nothing, short text, math, and letters enough to reach well past the drawing.
	const LABELS: [string, string][] = [['', ''], ['', ''], ['100', '100'], ['$R_1$', 'R_1'], ['a b', 'a b'], ['a'.repeat(12), 'a'.repeat(12)], ['a'.repeat(24), 'a'.repeat(24)], ['a'.repeat(48), 'a'.repeat(48)]];
	const AWAY = 2000;

	/** Core's own measure of one declaration, taken alone and far from any edge: its body, and its extent with its texts. */
	function measure(line: string, title: string) {
		const moved = line.replace(/ at \((\d+), (\d+)\)/, (_, x: string, y: string) => ` at (${Number(x) + AWAY}, ${Number(y) + AWAY})`);
		const [component] = parseSchematic(`${moved}\n`, { bounds: { width: 10 * AWAY, height: 10 * AWAY }, title }).components;
		const back = (r: { minX: number; minY: number; maxX: number; maxY: number }) => ({ minX: r.minX - AWAY, minY: r.minY - AWAY, maxX: r.maxX - AWAY, maxY: r.maxY - AWAY });
		return { body: back(componentObstacleRectangle(component!, 0)), extent: back(componentRectangle(component!)) };
	}

	it('finds no diagnostic, the parts where the TeX puts them, their terminals the right way round, and the nets the graph expects', () => {
		let clean = 0, crossed = 0;
		const mapped = { parts: 0, junctions: 0, wires: 0, touching: 0 };
		for (let seed = 1; seed <= 3000; seed += 1) {
			const { body: bare, steps } = randomCircuit(seed);
			let turn = seed;
			const labels: string[] = [];
			const body = bare.replace(/to\[(?:R|C|L|battery1)/g, (operation) => {
				const [written, read] = LABELS[turn++ % LABELS.length]!;
				labels.push(read);
				return written === '' ? operation : `${operation}${operation.endsWith('battery1') ? ',l' : ''}=${written}`;
			});
			const label = `seed ${seed}:\n${body}`;
			const { circuit, diagnostics } = graphOf(wrap(body));
			if (circuit === undefined || diagnostics.length > 0) continue;
			const output = emit(circuit, TITLE);
			// What the TeX says, worked out from the steps alone: a zero-length wire is no point of the drawing.
			const drawn = steps.filter((s) => !((s.kind === '--' || s.kind === 'short') && s.from[0] === s.to[0] && s.from[1] === s.to[1]));
			const { at } = scale(drawn.flatMap((s) => [s.from, s.to]));

			// The source map, from the text of the TeX alone (R-3.5): the nth part is the nth component operation, a
			// junction is the first coordinate written at its point, and a connection is an operation of some path.
			const tex = wrap(body).split('\n'), schemd = output.source.split('\n');
			const spots = (pattern: RegExp) => tex.flatMap((text, row) => [...text.matchAll(pattern)].map((m) => ({ text: m[0], line: row + 1, column: m.index + 1, endColumn: m.index + 1 + m[0].length })));
			const operations = spots(/to\[(?:R|C|L|battery1)[^\]]*\]/g), coordinates = spots(/\(-?\d+,-?\d+\)/g);
			const place = ({ line, column, endColumn }: { line: number; column: number; endColumn: number }) => ({ line, column, endColumn });
			const entries = output.sourceMap.map((m) => ({ ...place(m), schemd: schemd[m.schemdLine - 1]!, text: tex[m.line - 1]!.slice(m.column - 1, m.endColumn - 1) }));
			const declared = entries.filter((entry) => DECLARATION.test(entry.schemd));
			const mappedParts = declared.filter((entry) => !entry.schemd.startsWith('junction'));
			expect(mappedParts.map(place), label).toEqual(operations.map(place));
			mapped.parts += mappedParts.length;
			for (const entry of declared.filter((item) => item.schemd.startsWith('junction'))) {
				const [, , , , x, y] = DECLARATION.exec(entry.schemd)!;
				const first = coordinates.find(({ text }) => { const point = at(text.slice(1, -1).split(',').map(Number) as [number, number]); return point.x === Number(x) && point.y === Number(y); });
				expect(place(entry), `${label}\n${entry.schemd}`).toEqual(place(first!));
				mapped.junctions += 1;
			}
			for (const entry of entries.filter((item) => item.schemd.includes(' -> '))) {
				expect(entry.text, `${label}\n${entry.schemd}`).toMatch(/^(?:--|to\[[^\]]*\])$/);
				// A connection mapped to the operation of a part has that part at one of its ends.
				const part = operations.findIndex((operation) => operation.line === entry.line && operation.column === entry.column);
				if (part >= 0) expect(entry.schemd, label).toContain(`${DECLARATION.exec(mappedParts[part]!.schemd)![2]}.`);
				mapped[part >= 0 ? 'touching' : 'wires'] += 1;
			}

			const found = diagnoseSchematic(output.source, output.fence);
			// One thing core refuses on this roomy grid, told apart here by core's own measure of every declaration: two
			// parts drawn across each other, which CircuiTikZ draws on top of each other too. The emitter writes them; the
			// oracle refuses them (R-6.5). A label of any length is drawn, because core measures the sheet from the drawing.
			const measures = output.source.split('\n').filter((line) => DECLARATION.test(line)).map((line) => measure(line, TITLE));
			const overlap = measures.some(({ body: a }, i) => measures.some(({ body: b }, j) => i < j && a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY));
			if (overlap) {
				crossed += 1;
				expect(found.map((d) => d.code), label).toEqual(['geometry']);
				expect(found[0]!.message, label).toMatch(/ overlaps /);
				continue;
			}
			clean += 1;
			expect(found, label).toEqual([]);
			const { document, sheet } = compileSchematic(output.source, output.fence);
			// The sheet core measured holds every declaration with its texts, a label of 48 letters included.
			for (const { extent } of measures) {
				expect(extent.minX >= sheet.x && extent.minY >= sheet.y && extent.maxX <= sheet.x + sheet.width && extent.maxY <= sheet.y + sheet.height, label).toBe(true);
			}
			const counts = new Map<string, number>();
			const parts = drawn.filter((s) => s.kind !== '--' && s.kind !== 'short').map((s, index) => {
				const [kind, prefix, first, last] = KINDS[s.kind.replace('!', '')]!;
				const count = (counts.get(prefix) ?? 0) + 1; counts.set(prefix, count);
				const A = at(s.from), B = at(s.to), inverted = s.kind.endsWith('!');
				return { id: `${prefix}${count}`, kind, label: labels[index]!, x: (A.x + B.x) / 2, y: (A.y + B.y) / 2, A, B, start: inverted ? last : first, end: inverted ? first : last };
			});
			expect(document.components.filter((c) => c.kind !== 'junction').map(({ id, kind, label: text, x, y }) => ({ id, kind, label: text, x, y })), label)
				.toEqual(parts.map(({ id, kind, label: text, x, y }) => ({ id, kind, label: text, x, y })));
			for (const part of parts) {
				const component = document.components.find((c) => c.id === part.id)!;
				const a = resolvePortPoint(component, part.start), b = resolvePortPoint(component, part.end);
				expect([Math.sign(b.x - a.x), Math.sign(b.y - a.y)], `${label}\n${part.id}`).toEqual([Math.sign(part.B.x - part.A.x), Math.sign(part.B.y - part.A.y)]);
			}
			// Core builds nets from connections only, so a terminal nothing reaches is added here as a net of its own (R-6.2).
			const nets = connectivityOf(buildNetlist(document)).map((net) => [...net]);
			const reached = new Set(nets.flat());
			for (const part of parts) for (const port of [part.start, part.end]) if (!reached.has(`${part.id}.${port}`)) nets.push([`${part.id}.${port}`]);
			expect(canonical(nets), label).toEqual(circuit.expected);
		}
		// Of the 364 circuits the graph accepts, core refuses the two with a part drawn across another.
		expect({ clean, crossed }).toEqual({ clean: 362, crossed: 2 });
		// How much of the source map the loop above read, so that it cannot pass by reading nothing: every part, every
		// junction, and every connection, made by a wire or by two things that touch.
		expect(mapped).toEqual({ parts: 789, junctions: 11, wires: 94, touching: 277 });
	});
});

describe('what the graph accepts and core refuses, for the oracle to report (R-6.5)', () => {
	const verdict = (body: string) => { const output = emitted(body); return diagnoseSchematic(output.source, output.fence).map((d) => d.code); };
	const tap = (n: number) => `\\draw (0,0) to[battery1] (0,${2 * n}) -- (2,${2 * n}) to[R] (2,${n}) to[R] (2,0) -- (0,0);\\draw (2,${n}) -- (3,${n}) to[C] (3,0) -- (2,0);`;

	// Each is valid by R-4.4.4 and R-4.5, and too tight for schemd at 100 units to the TikZ unit. The emitter writes a
	// document core will not draw, and the oracle turns core's refusal into a diagnostic at the TeX
	// (tests/oracle.test.ts). The roomier twin is drawn.
	it.each([
		['two parts drawn across each other', '\\draw (0,0) to[R] (2,0);\\draw (1,-1) to[C] (1,1);', 'geometry', '\\draw (0,0) to[R] (2,0);\\draw (1,-3) to[C] (1,-1);'],
		['two 1-unit parts meeting at a corner', '\\draw (0,0) to[R] (1,0) to[C] (1,1);', 'geometry', '\\draw (0,0) to[R] (2,0) to[C] (2,2);'],
		['a 1-unit part ending on a junction', tap(1), 'routing', tap(2)],
		['two parts of the shortest length end to end', '\\draw (0,0) to[R] (0.84,0) to[C] (1.68,0);', 'routing', '\\draw (0,0) to[R] (1,0) to[C] (2,0);']
	])('%s', (_, body, code, roomier) => {
		expect(verdict(body)).toEqual([code]);
		expect(verdict(roomier)).toEqual([]);
	});

	// The exact length at which core starts to draw each of these, in hundredths of a TikZ unit. They are core's
	// numbers, measured here and computed nowhere in the converter. If one moves, core moved it, and whatever the
	// oracle tells the author of the TeX has to move with it.
	const units = (n: number) => (n / 100).toFixed(2);
	it.each<[string, (n: number) => string, [number, string | undefined][]]>([
		['two parts meeting at a corner', (n) => `\\draw (0,0) to[R] (${units(n)},0) to[C] (${units(n)},${units(n)});`, [[84, 'geometry'], [118, 'geometry'], [119, undefined]]],
		['a resistor and a battery meeting at a corner', (n) => `\\draw (0,0) to[R] (${units(n)},0) to[battery1] (${units(n)},${units(n)});`, [[84, 'geometry'], [118, 'geometry'], [119, undefined]]],
		// Up to 0.93 the part lies over the junction itself. From 0.94 it clears it, and its wire has no room to leave.
		['a part ending on a junction', (n) => tap(n / 100), [[84, 'geometry'], [93, 'geometry'], [94, 'routing'], [127, 'routing'], [128, undefined]]],
		// At 0.84 the two terminals that face each other are the same point (2 x 42 = 84), and core wants them apart.
		['two parts end to end across the page', (n) => `\\draw (0,0) to[R] (${units(n)},0) to[C] (${units(2 * n)},0);`, [[84, 'routing'], [85, undefined], [86, undefined]]],
		['two parts end to end up the page', (n) => `\\draw (0,0) to[R] (0,${units(n)}) to[C] (0,${units(2 * n)});`, [[84, 'routing'], [85, undefined], [86, undefined]]]
	])('%s: core draws it from one exact length on', (_, shape, lengths) => {
		for (const [n, code] of lengths) expect(verdict(shape(n)), `${units(n)} units`).toEqual(code === undefined ? [] : [code]);
	});

	// A label is centred on its part, and the emitter puts the drawing 80 units in. Each count is the longest label that
	// stayed inside a fence stating the drawing's size, which core refused from the next letter on. Core now measures
	// the sheet, so it draws that one, and one of 200 letters.
	it.each<[string, (n: number) => string, number]>([
		['lowercase letters on a part that stands upright', (n) => `\\draw (0,0) to[R=${'a'.repeat(n)}] (0,2);`, 22],
		['digits on a part that stands upright', (n) => `\\draw (0,0) to[R=${'0'.repeat(n)}] (0,2);`, 22],
		['math letters on a part that stands upright', (n) => `\\draw (0,0) to[R=$${'a'.repeat(n)}$] (0,2);`, 22],
		['capitals on a part that stands upright', (n) => `\\draw (0,0) to[R=${'W'.repeat(n)}] (0,2);`, 13],
		['lowercase letters on a part 2 units long', (n) => `\\draw (0,0) to[R=${'a'.repeat(n)}] (2,0);`, 52],
		['lowercase letters on the shortest part', (n) => `\\draw (0,0) to[R=${'a'.repeat(n)}] (0.84,0);`, 35]
	])('%s are drawn however many they are', (_, shape, fits) => {
		for (const n of [fits, fits + 1, 200]) expect(verdict(shape(n)), `${n} of them`).toEqual([]);
	});
});
