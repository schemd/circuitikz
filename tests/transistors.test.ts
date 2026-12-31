import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { accepted, wrap } from './support.js';

/**
 * The transistors core draws with their pins on the side CircuiTikZ puts them (#56), from the TeX to the document. Where the
 * pins are was measured in CircuiTikZ 1.8.7 with \pgfpointanchor, in hundredths of a unit. The others need a mirror (schemd/core#55).
 */

type Row = { readonly names: Readonly<Record<string, readonly string[]>>; readonly pins: Readonly<Record<string, readonly [number, number]>> };
const BIPOLAR = { base: ['B', 'base'], collector: ['C', 'collector'], emitter: ['E', 'emitter'] }, FET = { gate: ['G', 'gate'], drain: ['D', 'drain'], source: ['S', 'source'] };
const KINDS: Readonly<Record<string, Row>> = {
	npn: { names: BIPOLAR, pins: { base: [-84, 0], collector: [0, 77], emitter: [0, -77] } },
	nmos: { names: FET, pins: { gate: [-98, 0], drain: [0, 77], source: [0, -77] } },
	njfet: { names: FET, pins: { gate: [-98, -27], drain: [0, 77], source: [0, -77] } },
	// An IGBT has a gate, a collector and an emitter, and core calls the last two drain and source.
	nigbt: { names: { gate: ['G', 'gate'], drain: ['C', 'collector'], source: ['E', 'emitter'] }, pins: { gate: [-84, 0], drain: [0, 77], source: [0, -77] } }
};
const found = (body: string) => convertCircuitikz(wrap(body)).diagnostics.map((d) => `${d.line}:${d.column}-${d.endColumn} ${d.code} ${d.message}`);
const converted = (body: string): string => {
	const result = convertCircuitikz(wrap(body));
	expect(result.diagnostics, body).toEqual([]);
	return result.source!;
};
const nets = (body: string) => accepted(body).expected;
const at = (x: number, y: number) => `(${x / 100},${y / 100})`;
const interior = (x: number, y: number) =>
	`geometry Endpoint (${x},${y}) lies inside another segment (hundredths of a TikZ unit), which makes no connection; split that segment at the point or move the endpoint.`;
const NPN = '\\node[npn] (Q) at (0,0) {};\n';

describe.each(Object.entries(KINDS))('node[%s] is a part with three pins (R-4.3.2, R-4.4.1)', (kind, { names, pins }) => {
	const left = Math.min(...Object.values(pins).map(([x]) => x)), ports = Object.keys(pins);

	it('is core\'s transistor of that type, whose far pins are in line with CircuiTikZ\'s', () => {
		// Core's transistor is 84 units long, and its collector or drain, and its emitter or source, are at its end.
		const line = `transistor:Q1 at (${-42 - left + 80}, 157) #rose [type=${kind}]\n`;
		expect(converted(`\\node[${kind}] at (3,1) {};`)).toBe(line);
		expect(converted(`\\draw (3,1) node[${kind}]{};`)).toBe(line);
		expect(nets(`\\node[${kind}] at (3,1) {};`)).toEqual(ports.map((port) => [`Q1.${port}`]).sort());
	});

	it.each([0, 90, 180, 270])('has its pins where CircuiTikZ puts them, turned by %i degrees', (turn) => {
		const spin = (x: number, y: number): [number, number] => { let p: [number, number] = [x, y]; for (let i = 0; i < turn / 90; i += 1) p = [-p[1], p[0]]; return p; };
		for (const held of [undefined, ...ports]) {
			const node = `\\node[${kind}, rotate=${turn}${held === undefined ? '' : `, anchor=${names[held]![0]}`}] (Q) at (3,1) {};\n`, base = held === undefined ? [0, 0] : pins[held]!;
			for (const [port, [px, py]] of Object.entries(pins)) {
				const [x, y] = spin(px - base[0]!, py - base[1]!), [ax, ay] = port === ports[0] ? spin(-200, 0) : spin(200, 0);
				const wire = (from: string) => `${node}\\draw ${from} to[R] ++${at(ax, ay)};`;
				for (const name of names[port]!) expect(converted(wire(`(Q.${name})`)), `${held} ${name}`).toBe(converted(wire(at(300 + x, 100 + y))));
				expect(nets(wire(`(Q.${names[port]![0]})`))).toContainEqual([`Q1.${port}`, 'R1.in']);
			}
		}
		expect(converted(`\\node[${kind}, rotate=${turn}] at (0,0) {};`)).toContain(`[type=${kind}${['', ' orientation=up', ' orientation=left', ' orientation=down'][turn / 90]}]`);
	});

	it('names its own pins when it refuses another', () => {
		const list = Object.values(names).flat().map((name) => `(Q.${name})`), written = `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`;
		for (const other of ['bulk', 'center', 'body C', 'nobase']) expect(found(`\\node[${kind}] (Q) at (0,0) {};\n\\draw (Q.${other}) to[R] ++(2,0);`))
			.toEqual([`3:10-${10 + other.length} unsupported (Q.${other}) is not supported; use ${written} instead.`]);
	});
});

describe('the connections of a transistor (R-5.1, R-5.2)', () => {
	it('go to the pin that is written, never to the one that core draws nearer', () => {
		const body = `${NPN}\\draw (Q.C) to[R] ++(0,2);\n\\draw (Q.E) to[C] ++(0,-2);\n\\draw (Q.B) to[L] ++(-2,0);`;
		expect(nets(body)).toEqual([['C1.in', 'Q1.emitter'], ['C1.out'], ['L1.in', 'Q1.base'], ['L1.out'], ['Q1.collector', 'R1.in'], ['R1.out']]);
		expect(nets(body.replace('Q.C', 'Q.x').replace('Q.E', 'Q.C').replace('Q.x', 'Q.E').replace('(0,2)', '(2,0)').replace('(0,-2)', '(2,0)'))).toContainEqual(['C1.in', 'Q1.collector']);
	});

	it('join two transistors in series, and numbers them with their own letter', () => {
		const lines = converted('\\node[nmos] (A) at (0,0) {};\n\\node[nmos, anchor=D] (B) at (A.S) {};\n\\node[not port, anchor=out] at (A.G) {};').split('\n');
		expect(lines.map((line) => line.split(' ')[0]).slice(0, 3)).toEqual(['transistor:Q1', 'transistor:Q2', 'not:U1']);
		expect(lines.slice(4)).toEqual(['Q1.gate -> U1.out1 #rose [ortho]', 'Q1.source -> Q2.drain #rose [ortho]', '']);
	});

	it('tie the base to the collector, as a diode', () => {
		expect(nets(`${NPN}\\draw (Q.B) |- (Q.C);`)).toEqual([['Q1.base', 'Q1.collector'], ['Q1.emitter']]);
	});

	it('takes its text as its label', () => {
		expect(converted('\\node[npn] at (0,0) {$Q_1$};')).toBe('transistor:Q1 "Q_1" at (122, 157) #rose [type=npn]\n');
	});
});

describe('a voltage from a pin of a transistor (R-4.5.5, R-5.3.7)', () => {
	it.each([[0, 'left', 'right'], [90, 'bottom', 'top'], [180, 'right', 'left'], [270, 'top', 'bottom']])('goes between its two far pins, turned by %i degrees', (turn, down, up) => {
		for (const [kind, { names }] of Object.entries(KINDS)) {
			const [, high, low] = Object.keys(names) as [string, string, string], node = `\\node[${kind}, rotate=${turn}] (Q) at (0,0) {};\n`, at = (port: string) => `(Q.${names[port]![0]})`;
			expect(converted(`${node}\\draw ${at(high)} to[open, v=$V$] ${at(low)};`), kind).toContain(`\nvoltage "V" across Q1.${high} -> Q1.${low} [side=${down}]\n`);
			expect(converted(`${node}\\draw ${at(low)} to[open, v=$V$] ${at(high)};`), kind).toContain(`\nvoltage "V" across Q1.${low} -> Q1.${high} [side=${up}]\n`);
		}
	});

	it('goes from its base to its emitter, along the longer way core draws between them', () => {
		expect(converted(`${NPN}\\draw (Q.B) to[open, v=$V_{BE}$] (Q.E);`)).toContain('\nvoltage "V_{BE}" across Q1.base -> Q1.emitter [side=bottom]\n');
	});

	it('is on the side of the longer axis between its ends where core draws them, and not where CircuiTikZ does', () => {
		// From the middle of core's transistor, y down. Its far pins are 22 units from its axis, and CircuiTikZ's 77.
		const drawn = [[-42, 0], [42, -22], [42, 22]] as const;
		for (const [kind, { names }] of Object.entries(KINDS)) for (const [i, port] of Object.keys(names).entries()) for (const turn of [0, 90, 180, 270]) for (const x of [-3, 3]) for (const y of [-3, 3]) for (let by = -80; by <= 80; by += 8) {
			const to = `(${x},${(y * 100 + by) / 100})`, source = converted(`\\node[${kind}, rotate=${turn}] (Q) at (0,0) {};\n\\draw (Q.${names[port]![0]}) to[open, v=E, -o] ++${to};`);
			const place = (id: string) => new RegExp(`${id} at \\((\\d+), (\\d+)\\)`).exec(source)!.slice(1).map(Number), body = place('transistor:Q1'), circle = place('testpoint:X1');
			let [px, py]: readonly number[] = drawn[i]!;
			for (let k = 0; k < turn / 90; k += 1) [px, py] = [py!, -px!];
			const dx = circle[0]! - body[0]! - px!, dy = circle[1]! - body[1]! - py!;
			expect(source, `${kind} ${port} ${turn} ${to}`).toContain(`[side=${Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? 'bottom' : 'top' : dy > 0 ? 'left' : 'right'}]`);
		}
	});
});

describe('what a transistor draws is in the way of what passes through it (R-5.1.7, R-5.1.8)', () => {
	it.each([
		['the line of its base', '(-0.7,0) to[R] ++(0,2)', -70, 0], ['the line of its collector', '(0,0.6) to[R] ++(2,0)', 0, 60], ['the line of its emitter', '(0,-0.6) to[R] ++(2,0)', 0, -60],
		['its point, between them', '(0,0) to[R] ++(2,0)', 0, 0], ['its body', '(-0.3,0) to[R] ++(0,2)', -30, 0]
	])('a part that ends on %s is an error, not a connection', (_, path, x, y) => {
		expect(found(`${NPN}\\draw ${path};`)).toEqual([`3:7-${7 + path.indexOf(')') + 1} ${interior(x, y)}`]);
	});

	it('lets a path start at its point and go on from a pin', () => {
		expect(nets('\\draw (0,0) node[npn] (Q) {} (Q.C) to[R] ++(0,2);')).toContainEqual(['Q1.collector', 'R1.in']);
	});
});

describe('what is refused (R-4.3.2)', () => {
	it.each(['pnp', 'pmos', 'pjfet', 'pigbt', 'nmosd', 'nigfete', 'nigfetd', 'nfet', 'bjtnpn', 'hemt', 'op amp'])('node[%s], whose pins core draws on other sides or whose drawing it lacks', (shape) => {
		expect(found(`\\node[${shape}] at (0,0) {};`)).toEqual([expect.stringMatching(new RegExp(`^2:7-${7 + shape.length} unsupported Node option ${shape} is not supported; write node\\[SHAPE\\]`))]);
	});

	it.each(['xscale=-1', 'yscale=-1', 'tr circle', 'bulk', 'bodydiode', 'nobase', 'scale=2'])('the option %s, at its key', (option) => {
		const key = option.split('=')[0]!;
		expect(found(`\\node[npn, ${option}] at (0,0) {};`)).toEqual([expect.stringMatching(new RegExp(`^2:12-${12 + key.length} unsupported Node option ${key} is not supported; `))]);
	});

	it('the anchor of another kind of transistor', () => {
		expect(found('\\node[npn, anchor=G] at (0,0) {};')).toEqual(['2:19-20 unsupported anchor=G is not supported; use anchor=B, anchor=base, anchor=C, anchor=collector, anchor=E or anchor=emitter instead.']);
	});
});
