import { describe, expect, it } from 'vitest';

import { DEFINITIONS } from '../src/components.js';
import { convertCircuitikz } from '../src/index.js';
import { accepted, wrap } from './support.js';

/**
 * The transistors core draws with their pins on the side CircuiTikZ puts them (#56), from the TeX to the document. Where the
 * pins are was measured in CircuiTikZ 1.8.7 with \pgfpointanchor, in hundredths of a unit. The others need a mirror (schemd/core#55).
 */

type Row = { readonly ports: readonly string[]; readonly control: readonly [number, number] };
const KINDS: Readonly<Record<string, Row>> = {
	npn: { ports: ['base', 'collector', 'emitter'], control: [-84, 0] },
	nmos: { ports: ['gate', 'drain', 'source'], control: [-98, 0] },
	njfet: { ports: ['gate', 'drain', 'source'], control: [-98, -27] },
	// An IGBT has a collector and an emitter, and core calls them drain and source.
	nigbt: { ports: ['gate', 'drain', 'source'], control: [-84, 0] }
};
/** CircuiTikZ has these four names for each pin of any transistor (pgfcirctripoles.tex lines 3878-3985). */
const NAMES = [['B', 'base', 'G', 'gate'], ['C', 'collector', 'D', 'drain'], ['E', 'emitter', 'S', 'source']] as const;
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

describe.each(Object.entries(KINDS))('node[%s] is a part with three pins (R-4.3.2, R-4.4.1)', (kind, { ports, control }) => {
	const pins = [control, [0, 77], [0, -77]] as const;

	it('is core\'s transistor of that type with no circle, whose control pin is 0.24 units inside CircuiTikZ\'s', () => {
		// Core's transistor is 84 units long, so its middle is 42 after its control pin, and the sheet starts 80 before CircuiTikZ's.
		const line = `transistor:Q1 at (${80 + 24 + 42}, 157) #rose [type=${kind} enclosure=none]\n`;
		expect(converted(`\\node[${kind}] at (3,1) {};`)).toBe(line);
		expect(converted(`\\draw (3,1) node[${kind}]{};`)).toBe(line);
		expect(nets(`\\node[${kind}] at (3,1) {};`)).toEqual(ports.map((port) => [`Q1.${port}`]).sort());
	});

	it('has core\'s circle with tr circle, wherever it stands among the options', () => {
		for (const list of [`${kind}, tr circle`, `tr circle, ${kind}`, `${kind}, tr % note\n circle, tr circle`]) {
			expect(converted(`\\node[${list}] at (3,1) {};`)).toBe(converted(`\\node[${kind}] at (3,1) {};`).replace(' enclosure=none', ''));
			expect(converted(`\\draw (3,1) node[${list}, rotate=90]{};`)).toContain(` #rose [type=${kind} orientation=up]\n`);
		}
		expect(convertCircuitikz(wrap(`\\node[${kind}, tr circle] at (0,0) {};`), { strict: true })).toMatchObject({ ok: true, diagnostics: [] });
		expect(converted(`\\node[${kind}, tr circle] at (0,0) {};\n\\node[${kind}] at (4,0) {};`).match(/\[.*\]/g)).toEqual([`[type=${kind}]`, `[type=${kind} enclosure=none]`]);
	});

	it.each([0, 90, 180, 270])('has its pins where CircuiTikZ puts them, by each of their four names, turned by %i degrees', (turn) => {
		const spin = (x: number, y: number): [number, number] => { let p: [number, number] = [x, y]; for (let i = 0; i < turn / 90; i += 1) p = [-p[1], p[0]]; return p; };
		for (const held of [undefined, ...NAMES.flat()]) {
			const node = `\\node[${kind}, rotate=${turn}${held === undefined ? '' : `, anchor=${held}`}] (Q) at (3,1) {};\n`;
			const base = pins[NAMES.findIndex((names) => (names as readonly (string | undefined)[]).includes(held))] ?? [0, 0];
			for (const [i, [px, py]] of pins.entries()) {
				const [x, y] = spin(px - base[0], py - base[1]), [ax, ay] = i === 0 ? spin(-200, 0) : spin(200, 0);
				const wire = (from: string) => `${node}\\draw ${from} to[R] ++${at(ax, ay)};`;
				for (const name of NAMES[i]!) expect(converted(wire(`(Q.${name})`)), `${held} ${name}`).toBe(converted(wire(at(300 + x, 100 + y))));
				expect(nets(wire(`(Q.${NAMES[i]![0]})`))).toContainEqual([`Q1.${ports[i]}`, 'R1.in']);
			}
		}
		expect(converted(`\\node[${kind}, rotate=${turn}] at (0,0) {};`)).toContain(`[type=${kind} enclosure=none${['', ' orientation=up', ' orientation=left', ' orientation=down'][turn / 90]}]`);
	});

	it('names its pins when it refuses another', () => {
		const list = NAMES.flat().map((name) => `(Q.${name})`), written = `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`;
		for (const other of ['bulk', 'center', 'body C', 'nobase', 'b', 'G1']) expect(found(`\\node[${kind}] (Q) at (0,0) {};\n\\draw (Q.${other}) to[R] ++(2,0);`))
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

	it.each([
		[0, '(3.98,2.04)', '++(-2,0)', '++(2,0)'], [90, '(1.96,1.98)', '++(0,-2)', '++(0,2)'], [180, '(2.02,-0.04)', '++(2,0)', '++(-2,0)'], [270, '(4.04,0.02)', '++(0,2)', '++(0,-2)']
	])('reach a njfet held by its gate, which is off its axis, by name or by point, turned by %i degrees', (turn, drain, out, along) => {
		const wired = (gate: string, high: string) => nets(`\\node[njfet, anchor=G, rotate=${turn}] (Q) at (3,1) {};\n\\draw ${gate} to[R] ${out};\n\\draw ${high} to[C] ${along};`);
		expect(wired('(Q.G)', '(Q.D)')).toEqual([['C1.in', 'Q1.drain'], ['C1.out'], ['Q1.gate', 'R1.in'], ['Q1.source'], ['R1.out']]);
		expect(wired('(3,1)', drain)).toEqual(wired('(Q.G)', '(Q.D)'));
	});

	it('number the four types together, in the order of the source, and the names of the author stay his', () => {
		const source = converted(Object.keys(KINDS).map((kind, i) => `\\node[${kind}] (Q${4 - i}) at (${4 * i},0) {};`).join('\n'));
		expect([...source.matchAll(/transistor:(Q\d) .*type=(\w+)/g)].map(([, id, type]) => [id, type])).toEqual([['Q1', 'npn'], ['Q2', 'nmos'], ['Q3', 'njfet'], ['Q4', 'nigbt']]);
	});

	it('takes its text as its label', () => {
		expect(converted('\\node[npn] at (0,0) {$Q_1$};')).toBe('transistor:Q1 "Q_1" at (146, 157) #rose [type=npn enclosure=none]\n');
	});
});

const TURNS = [0, 90, 180, 270];
/** A point, in hundredths of a unit, turned with the transistor. */
const turned = (turn: number, x: number, y: number): readonly [number, number] => turn === 0 ? [x, y] : turned(turn - 90, -y, x);

describe('the room round a transistor (R-5.3.2, R-6.5)', () => {
	const spun = (turn: number) => (x: number, y: number) => { const [a, b] = turned(turn, x, y); return `++(${a},${b})`; };
	type Draw = (pin: string, away: (x: number, y: number) => string) => string;
	// From each pin, away from the transistor and to both of its sides.
	const drawn: readonly (readonly [string, Draw])[] = [
		['two parts', (pin, away) => `\\draw ${pin} to[R] ${away(2, 0)};\n\\draw ${pin} to[C] ${away(0, -2)};`],
		['a part to each side', (pin, away) => `\\draw ${pin} to[R] ${away(0, 2)};\n\\draw ${pin} to[C] ${away(0, -2)};`],
		['three parts', (pin, away) => `\\draw ${pin} to[R] ${away(0, 2)};\n\\draw ${pin} to[C] ${away(0, -2)};\n\\draw ${pin} to[L] ${away(2, 0)};`],
		['an open circle', (pin) => `\\draw ${pin} node[ocirc]{};`],
		['a part with an open circle there', (pin, away) => `\\draw ${pin} to[R, o-] ${away(2, 0)};`],
		['the shortest part', (pin, away) => `\\draw ${pin} to[R] ${away(0.84, 0)};`]
	];
	it.each(drawn)('takes %s right at any of its pins, wherever the circuit falls on the 12-unit grid core routes on', (_, draw) => {
		const short = Object.keys(KINDS).flatMap((kind) => NAMES.flatMap(([pin], i) => [0, 90, 180, 270].flatMap((turn) => Array.from({ length: 12 }, (__, n) =>
			`\\draw (-9,9) node[ground]{};\n\\node[${kind}, rotate=${turn}] (Q) at (${n / 100},${n / 100}) {};\n${draw(`(Q.${pin})`, spun(turn + [180, 90, 270][i]!))}`))))
			.filter((body) => !convertCircuitikz(wrap(body)).ok);
		expect(short).toEqual([]);
	});

	/** Whether what a transistor of a kind is drawn with has room, at each turn and at so many places on the grid. */
	const room = (kind: string, places: number, draw: (turn: number, at: (x: number, y: number) => string) => string): readonly boolean[] => TURNS.flatMap((turn) => Array.from({ length: places }, (_, n) => {
		const result = convertCircuitikz(wrap(`\\draw (-9,9) node[ground]{};\n\\node[${kind}, rotate=${turn}] (Q) at (${n / 100},${n / 100}) {};\n${draw(turn, (x, y) => { const [a, b] = turned(turn, x, y); return at(a + n, b + n); })}`));
		// With less room than it takes, it is never anything but the error that says so.
		if (!result.ok) expect(result.diagnostics.map(({ code }) => code)).toEqual(['geometry']);
		return result.ok;
	}));
	// Every part there is, so that a new one is measured too: a name of each, how much wider than a resistor it is, and how many places on the grid to try.
	const PARTS = DEFINITIONS.filter(([, { kind }]) => kind !== 'wire' && kind !== 'open').map(([[name], { kind, variant }]) => ({
		part: name === 'rmeter' ? 'rmeter, t=A' : name!, places: name === 'R' || name === 'V' ? 12 : 1,
		wider: kind === 'source' ? 16 : variant === 'led' ? 12 : ['load', 'protection', 'meter'].includes(kind) ? 6 : ['diode', 'switch'].includes(kind) || variant === 'variable' ? 2 : 0
	}));

	it.each([
		['npn', 1, 110, 160], ['npn', -1, 109, 160], ['nmos', 1, 110, 160], ['nmos', -1, 109, 160], ['nigbt', 1, 110, 160], ['nigbt', -1, 109, 160],
		// Its gate is level with its source, and core draws it in the middle, nearer to what goes towards the drain.
		['njfet', 1, 164, 214], ['njfet', -1, 84, 106]
	])('a part to one side of the control pin of an %s (%i: up) fits from %i hundredths on, and a source, a battery or an LED from %i', (kind, up, other, wide) => {
		for (const { part, places, wider } of PARTS) {
			const least = wider > 6 ? wide : other, fits = (length: number) => room(kind, places, (turn) => `\\draw (Q.B) to[${part}] ${spun(turn)(0, up * length / 100)};`);
			for (const length of [least, 250]) expect(fits(length), `${part} ${length}`).not.toContain(false);
			// The shortest part there is fits towards the source of a njfet.
			if (least > 84) expect(fits(least - 1), `${part} under ${least}`).toContain(false);
		}
	});

	it.each([['npn', 128], ['nmos', 128], ['nigbt', 128], ['njfet', 138]])('a resistor to each side of the control pin of an %s fits from %i hundredths on', (kind, least) => {
		const fits = (length: number) => room(kind, 12, (turn) => [1, -1].map((side) => `\\draw (Q.B) to[R] ${spun(turn)(0, side * length / 100)};`).join('\n'));
		expect(fits(least)).not.toContain(false);
		expect(fits(least - 1)).toContain(false);
	});

	it('two parts in line with a third at the point between them need 1.28 units each, with no transistor too', () => {
		const fits = (length: number) => TURNS.map((turn) => convertCircuitikz(wrap(`\\draw (0,0) to[R] ${spun(turn)(2, 0)};\n${[1, -1].map((side) => `\\draw (0,0) to[R] ${spun(turn)(0, side * length / 100)};`).join('\n')}`)).ok);
		expect(fits(128)).not.toContain(false);
		expect(fits(127)).toContain(false);
	});

	it.each(Object.keys(KINDS))('the shortest part there is fits straight out from any pin of an %s, and to both sides of the last two', (kind) => {
		for (const { part, places } of PARTS) for (const [pin, x, y] of [['B', -84, 0], ['C', 0, 84], ['C', 84, 0], ['C', -84, 0], ['E', 0, -84], ['E', 84, 0], ['E', -84, 0]] as const)
			expect(room(kind, places, (turn) => `\\draw (Q.${pin}) to[${part}] ${spun(turn)(x / 100, y / 100)};`), `${pin} ${part} ${x} ${y}`).not.toContain(false);
	});

	it.each([['npn', 54], ['nigbt', 54], ['nmos', 40], ['njfet', 40]])('a resistor from the collector to the emitter of an %s fits from %i hundredths beside them, a source 16 further, and one that nothing joins to it 12 nearer', (kind, least) => {
		for (const { part, places, wider } of PARTS) {
			const wired = (x: number) => room(kind, places, (_, at) => `\\draw (Q.C) -- ${at(x, 77)} to[${part}] ${at(x, -77)} -- (Q.E);`);
			const alone = (x: number) => room(kind, places, (_, at) => `\\draw ${at(x, 77)} to[${part}] ${at(x, -77)};`);
			for (const [fits, x] of [[wired, least + wider], [alone, least + wider - 12]] as const) {
				expect(fits(x), `${part} ${x}`).not.toContain(false);
				expect(fits(x - 1), `${part} ${x - 1}`).not.toContain(true);
			}
		}
	});

	it('is enough at each edge of the largest sheet, though core draws it further right than its pins', () => {
		// The last two pins of the transistor are the furthest point of the drawing, at each turn.
		for (const kind of Object.keys(KINDS)) for (const [turn, x, y] of [[0, 1048416, 0], [90, 0, 1048416], [180, -1048416, 0], [270, 0, -1048416]] as const)
			expect(converted(`\\draw (0,0) node[ocirc]{};\n\\node[${kind}, rotate=${turn}] at ${at(x, y)} {};`), `${kind} ${turn}`).toContain('transistor:Q1');
	});
});

describe('a voltage from a pin of a transistor (R-4.5.5, R-5.3.7)', () => {
	it.each([[0, 'left', 'right'], [90, 'bottom', 'top'], [180, 'right', 'left'], [270, 'top', 'bottom']])('goes between its two far pins, turned by %i degrees', (turn, down, up) => {
		for (const [kind, { ports }] of Object.entries(KINDS)) {
			const [, high, low] = ports as [string, string, string], node = `\\node[${kind}, rotate=${turn}] (Q) at (0,0) {};\n`, at = (port: string) => `(Q.${port})`;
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
		for (const [kind, { ports }] of Object.entries(KINDS)) for (const [i, port] of ports.entries()) for (const turn of [0, 90, 180, 270]) for (const x of [-3, 3]) for (const y of [-3, 3]) for (let by = -80; by <= 80; by += 8) {
			const to = `(${x},${(y * 100 + by) / 100})`, source = converted(`\\node[${kind}, rotate=${turn}] (Q) at (0,0) {};\n\\draw (Q.${port}) to[open, v=E, -o] ++${to};`);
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

	describe.each(Object.entries(KINDS))('on node[%s], at each turn', (kind, { control: [far, level] }) => {
		const ends = (turn: number, x: number, y: number) => { const [a, b] = turned(turn, x, y); return { a, b, body: `\\node[${kind}, rotate=${turn}] (Q) at (0,0) {};\n\\draw ${at(a, b)} node[ocirc]{};` }; };

		it('every point of the line of its control pin and of the line between the other two is an error', () => {
			const along = Array.from({ length: -far }, (_, i) => [far + 1 + i, level] as const), across = Array.from({ length: 153 }, (_, i) => [0, i - 76] as const);
			for (const turn of TURNS) for (const [x, y] of [...along, ...across]) {
				const { a, b, body } = ends(turn, x, y);
				expect(found(body)).toEqual([`3:7-${7 + at(a, b).length} ${interior(a, b)}`]);
			}
		});

		it('and no other point is, be it of its bar, its channel or its arms', () => {
			for (const turn of TURNS) for (let x = -105; x <= 20; x += 5) for (let y = -90; y <= 90; y += 9) {
				if (x === 0 && Math.abs(y) <= 77 || y === level && x >= far && x <= 0) continue;
				expect(found(ends(turn, x, y).body).filter((one) => one.includes('lies inside')), `${turn} ${x} ${y}`).toEqual([]);
			}
		});
	});

	it.each([['npn', -42, 20], ['nmos', -49, 20], ['nmos', -30, 27], ['njfet', -49, 10], ['njfet', -30, 27], ['nigbt', -42, 20]])('a part that ends on the drawing of a %s off those lines, at (%i, %i), is joined to nothing, as in the TeX', (kind, x, y) => {
		for (const turn of TURNS) {
			const [a, b] = turned(turn, x, y), [dx, dy] = turned(turn, 0, 200);
			expect(nets(`\\node[${kind}, rotate=${turn}] at (0,0) {};\n\\draw ${at(a, b)} to[R] ++${at(dx, dy)};`)).toEqual([...KINDS[kind]!.ports.map((port) => [`Q1.${port}`]), ['R1.in'], ['R1.out']].sort());
		}
	});

	it('lets a path start at its point and go on from a pin', () => {
		expect(nets('\\draw (0,0) node[npn] (Q) {} (Q.C) to[R] ++(0,2);')).toContainEqual(['Q1.collector', 'R1.in']);
	});
});

describe('what is refused (R-4.3.2)', () => {
	it.each(['pnp', 'pmos', 'pjfet', 'pigbt', 'nmosd', 'nigfete', 'nigfetd', 'nfet', 'bjtnpn', 'hemt', 'op amp'])('node[%s], whose pins core draws on other sides or whose drawing it lacks', (shape) => {
		expect(found(`\\node[${shape}] at (0,0) {};`)).toEqual([expect.stringMatching(new RegExp(`^2:7-${7 + shape.length} unsupported Node option ${shape} is not supported; write node\\[SHAPE\\]`))]);
	});

	it.each(['xscale=-1', 'yscale=-1', 'bulk', 'bodydiode', 'nobase', 'scale=2'])('the option %s, at its key', (option) => {
		const key = option.split('=')[0]!;
		expect(found(`\\node[npn, ${option}] at (0,0) {};`)).toEqual([expect.stringMatching(new RegExp(`^2:12-${12 + key.length} unsupported Node option ${key} is not supported; `))]);
	});

	it.each(['bulk', 'nobase', 'G1', 'center'])('the anchor %s, at its value', (anchor) => {
		expect(found(`\\node[npn, anchor=${anchor}] at (0,0) {};`)).toEqual([`2:19-${19 + anchor.length} unsupported anchor=${anchor} is not supported; use ${NAMES.flat().slice(0, -1).map((name) => `anchor=${name}`).join(', ')} or anchor=source instead.`]);
	});

	it.each(['true', 'false', '{a b}', ''])('tr circle=%s, all of it, with what to write instead', (value) => {
		const end = value === '' ? 21 : 22 + value.length;
		expect(found(`\\node[npn, tr circle=${value}] at (0,0) {};`)).toEqual([`2:12-${end} unsupported tr circle=${value} is not supported; write tr circle for the circle, or omit it for none.`]);
	});

	it.each(['ground', 'circ', 'not port', 'and port'])('tr circle on node[%s], which has none', (shape) => {
		expect(found(`\\draw (0,0) node[${shape}, tr circle]{};`)).toEqual([expect.stringMatching(/^2:\d+-\d+ unsupported Node option tr circle is not supported; /)]);
	});

	it('tr circle for the whole picture or a path', () => {
		expect(convertCircuitikz('\\begin{circuitikz}[tr circle]\n\\node[npn] at (0,0) {};\n\\end{circuitikz}').diagnostics.map(({ message }) => message)).toEqual([expect.stringContaining('Option tr circle is not supported')]);
		expect(found('\\draw[tr circle] (0,0) node[npn]{};')).toEqual([expect.stringContaining('Option tr circle is not supported')]);
	});
});
