/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { LIMITS } from '../src/limits.js';
import type { Circuit } from '../src/circuit.js';
import readme from '../README.md?raw';
import { accepted, graphOf, random, wrap } from './support.js';

/**
 * Names, anchors, dots, open poles and parts drawn as nodes (#53), from the TeX to the document:
 * what each form connects, and the exact diagnostic of each one that connects nothing.
 */

/** Each diagnostic as `line:column-endColumn code message`; the body starts on line 2. */
const found = (body: string, options = {}) => convertCircuitikz(wrap(body), options).diagnostics
	.map((d) => `${d.line}:${d.column}-${d.endColumn} ${d.severity === 'warning' ? 'warning' : d.code} ${d.message}`);
/** The document of a circuit that converts with no diagnostic. */
const converted = (body: string, env = ''): string => {
	const result = convertCircuitikz(wrap(body, env));
	expect(result.diagnostics, body).toEqual([]);
	return result.source!;
};
/** Where `text` is in the body, as `found` writes a span; `^` marks its first character when `text` is there more than once. */
const spot = (body: string, text: string): string => {
	const start = body.indexOf(text.replace('^', '')) + Math.max(0, text.indexOf('^')), length = text.length - text.indexOf('^') - 1;
	expect(body, text).toContain(text.replace('^', ''));
	const before = body.slice(0, start).split('\n'), column = before.at(-1)!.length + 1;
	return `${before.length + 1}:${column}-${column + length}`;
};
const defined = (name: string) => `reference Coordinate ${name} is already defined; give the second definition a different name.`;
const missing = (name: string) => `reference Coordinate ${name} is not defined; define it before using it.`;
const refused = (construct: string) => `unsupported ${construct} is not supported; use the documented CircuiTikZ subset instead.`;
const ignored = (key: string) => `warning Presentation option ${key} was ignored; schemd draws its own style.`;
const interior = (x: number, y: number) =>
	`geometry Endpoint (${x},${y}) lies inside another segment (hundredths of a TikZ unit), which makes no connection; split that segment at the point or move the endpoint.`;
const OVERLAP = 'geometry Segments overlap along their length; separate them or join them at explicit endpoints.';
const instead = (written: string, points: string) => `unsupported (${written}) is not supported; use ${points} instead.`;
const node = (construct: string) => `unsupported ${construct} is not supported; write node[SHAPE]{} right after a point of a \\draw path, or \\node[SHAPE] at (x,y) {}, where SHAPE is ground, sground, cground, circ, ocirc, not port, american not port, and port, american and port, or port, american or port, nand port, american nand port, nor port, american nor port, xor port, american xor port, xnor port, american xnor port, npn, nmos, njfet or nigbt.`;

describe('name= and n= on a to[...] (R-4.3.3, R-4.4.2)', () => {
	it.each(['name', 'n'])('%s= names the part and changes nothing it draws', (key) => {
		expect(converted(`\\draw (0,0) to[R=$R$, ${key}=A] (2,0) to[C] (4,0);`)).toBe(converted('\\draw (0,0) to[R=$R$] (2,0) to[C] (4,0);'));
	});

	it.each([
		['to the right', '(0,0)', '(2,0)', ''], ['to the left', '(2,0)', '(0,0)', ''],
		['up', '(0,0)', '(0,2)', ''], ['down', '(0,2)', '(0,0)', ''],
		['inverted, whose path still starts where it did', '(0,0)', '(2,0)', ', invert']
	])('defines <name>start and <name>end at the two points of a path %s', (_, from, to, more) => {
		const rest = (start: string, end: string) => `\\draw ${from} to[battery1${more}, name=A] ${to};\n\\draw ${start} -- ++(-3,-3) to[R] ++(-2,0);\n\\draw ${end} -- ++(3,3) to[C] ++(2,0);`;
		expect(converted(rest('(Astart)', '(Aend)'))).toBe(converted(rest(from, to)));
	});

	it.each(['short', 'open'])('names a to[%s] as well', (kind) => {
		const body = (start: string, end: string) => `\\draw (0,0) to[R] (2,0) to[${kind}, name=W] (4,0) to[C] (6,0);\n\\draw ${start} to[L] (2,-2);\n\\draw ${end} to[L] (4,-2);`;
		expect(converted(body('(Wstart)', '(Wend)'))).toBe(converted(body('(2,0)', '(4,0)')));
	});

	it('takes a name with spaces, digits and Unicode, as a coordinate does', () => {
		expect(converted('\\draw (0,0) to[R, name=1 é] (2,0);\n\\draw (1 éend) to[C] (4,0);')).toBe(converted('\\draw (0,0) to[R] (2,0) to[C] (4,0);'));
	});

	it('never makes the name an ID', () => {
		expect(converted('\\draw (0,0) to[R, name=R2] (2,0) to[R, name=J1] (4,0);')).toBe(converted('\\draw (0,0) to[R] (2,0) to[R] (4,0);'));
	});

	it.each([
		['two parts', '\\draw (0,0) to[R, name=A] (2,0) to[C, n=A] (4,0);', 'to[C, ^n', 'A'],
		['a coordinate and a part', '\\coordinate (A) at (0,0);\n\\draw (A) to[R, name=A] (2,0);', 'name', 'A'],
		['a part and a coordinate', '\\draw (0,0) to[R, name=A] (2,0);\n\\coordinate (A) at (3,0);', '\n\\coordinate (^A', 'A'],
		['a coordinate and the start of a part', '\\coordinate (Astart) at (0,0);\n\\draw (0,0) to[R, name=A] (2,0);', 'name', 'Astart'],
		['a coordinate and the end of a part', '\\coordinate (Aend) at (0,0);\n\\draw (0,0) to[R, name=A] (2,0);', 'name', 'Aend'],
		['the end of a part and a coordinate', '\\draw (0,0) to[R, name=A] (2,0) coordinate (Aend);', 'Aend', 'Aend'],
		['the start of a part and another part', '\\draw (0,0) to[R, name=A] (2,0) to[C, name=Astart] (4,0);', 'to[C, ^name', 'Astart']
	])('refuses a name defined twice, once, at the second definition: %s', (_, body, text, name) => {
		expect(found(body)).toEqual([`${spot(body, text)} ${defined(name)}`]);
	});

	it('keeps the first definition of a name defined twice', () => {
		const body = '\\draw (0,0) to[R, name=A] (2,0);\n\\draw (5,5) to[R, name=A] (7,5);\n\\draw (Aend) to[C] (2,3);';
		expect(found(body)).toEqual([`${spot(body, '(5,5) to[R, ^name')} ${defined('A')}`]);
	});

	it.each([
		['the start, before the part', '\\draw (Astart) to[C] (2,0);\n\\draw (0,0) to[R, name=A] (2,0);', '(Astart)', 'Astart'],
		['the end, as the part\'s own target', '\\draw (0,0) to[R, name=A] (Aend);', '(Aend)', 'Aend'],
		['the name of no part', '\\draw (0,0) to[R] (2,0) -- (A);', '(A)', 'A'],
		['an anchor of no part', '\\draw (0,0) to[R] (2,0) -- (A.left);', '(A.left)', 'A']
	])('refuses a reference before the definition: %s', (_, body, text, name) => {
		expect(found(body)).toEqual([`${spot(body, text)} ${missing(name)}`]);
	});

	it.each([
		['the bare name', 'R', 'A'],
		['an anchor on its leads', 'R', 'A.left'],
		['a geographic anchor', 'R', 'A.north'],
		['an angle', 'R', 'A.30'],
		['an anchor of two words', 'R', 'A.north east'],
		['the wiper of a variable resistor, which core has no port for', 'vR', 'A.wiper'],
		['the wiper of a variable capacitor', 'vC', 'A.wiper'],
		['an anchor every object inherits', 'R', 'A.constructor']
	])('refuses %s of a part, and names its two points', (_, kind, written) => {
		const body = `\\draw (0,0) to[${kind}, name=A] (2,0);\n\\draw (${written}) -- (2,2);`, dot = written.indexOf('.');
		expect(found(body)).toEqual([`${spot(body, dot < 0 ? '(A)' : `(A.^${written.slice(dot + 1)}`)} ${instead(written, '(Astart) or (Aend)')}`]);
	});

	it('refuses an anchor of a coordinate, which is its point', () => {
		const body = '\\coordinate (A) at (0,0);\n\\draw (A.north) to[R] (2,0);';
		expect(found(body)).toEqual([`${spot(body, 'north')} ${instead('A.north', '(A)')}`]);
	});

	it.each([
		['with a dot', 'name=A.b', 'name', refused('Coordinate name A.b')],
		['in braces', 'name={A}', 'name', refused('Coordinate name {A}')],
		['that is empty', 'name=', 'name', 'syntax Expected a literal coordinate name; correct the statement before converting it.'],
		['with no value', 'name', 'name', refused('Option name')],
		['given twice', 'name=A, n=B', ' ^n=', refused('Option n')]
	])('refuses a name %s', (_, key, text, message) => {
		const body = `\\draw (0,0) to[R, ${key}] (2,0);`;
		expect(found(body)).toEqual([`${spot(body, text).replace(/-\d+$/, '')}-${text === 'name' ? 23 : 28} ${message}`]);
	});

	it('reports a point that failed once, and nothing about the names made from it', () => {
		expect(found('\\draw (Q) to[R, name=A] (2,0);\n\\draw (Astart) -- (0,5);\n\\draw (Aend) to[C] (4,0);')).toEqual([`2:7-10 ${missing('Q')}`]);
	});
});

describe('a dot, `*` in a pole key, is an explicit junction (R-5.1.4, R-5.1.8)', () => {
	const TEE = '\\draw (0,0) to[R] (2,0) -- (6,0) to[R] (8,0);\n', CROSS = `${TEE}\\draw (4,-2) to[L] (4,-1) -- (4,1) to[L] (4,2);\n`;
	it.each([
		['a T at the start of a part', `${TEE}\\draw (4,0) to[C, *-] (4,-2);`],
		['a T at the end of a part', `${TEE}\\draw (4,-2) to[C, -*] (4,0);`],
		['a T at the end of a wire', `${TEE}\\draw (4,-2) to[short, -*] (4,0);\n\\draw (4,-2) to[C] (2,-2);`],
		['a part on a crossing', `${CROSS}\\draw (4,0) to[short, *-] (5,1) -- (6,1) to[C] (8,1);`],
		['a crossing, from a wire that does not move', `${CROSS}\\draw (4,0) to[short, *-] (4,0);`]
	])('joins every wire through its point: %s', (_, body) => {
		// The same circuit with each wire through (4,0) written as two.
		const split = body.replace(' -- (6,0)', ' -- (4,0) -- (6,0)').replace(' -- (4,1)', ' -- (4,0) -- (4,1)').replace(/, (?:\*-|-\*)/, '');
		expect(split).not.toBe(body);
		expect(converted(body)).toBe(converted(split));
	});

	it('leaves the same T an error and the same crossing apart without it', () => {
		expect(found(`${TEE}\\draw (4,0) to[C] (4,-2);`)).toEqual([`3:7-12 ${interior(400, 0)}`]);
		expect(converted(CROSS)).toContain('R1.out -> R2.in');
		expect(converted(CROSS)).not.toContain('junction');
	});

	it('cuts a wire in the order the pen drew it, whatever the order of its dots', () => {
		const drops = (...at: number[]) => at.map((x) => `\n\\draw (${x},0) to[C, *-] (${x},-2);`).join('');
		for (const [from, to, points] of [['(0,0) to[R] (2,0)', '(12,0)', '(4,0) -- (6,0) -- (8,0)'], ['(14,0) to[R] (12,0)', '(2,0)', '(8,0) -- (6,0) -- (4,0)']] as const) {
			const end = to === '(2,0)' ? '(0,0)' : '(14,0)';
			expect(converted(`\\draw ${from} -- ${to} to[L] ${end};${drops(6, 8, 4)}`))
				.toBe(converted(`\\draw ${from} -- ${points} -- ${to} to[L] ${end};${drops(6, 8, 4).replaceAll(', *-', '')}`));
		}
	});

	it('cuts a wire once for two dots at one point, and both legs of |-', () => {
		expect(converted(`${TEE}\\draw (4,0) to[C, *-] (4,-2);\n\\draw (4,0) to[C, *-] (4,2);`))
			.toBe(converted(`${TEE.replace(' -- (6,0)', ' -- (4,0) -- (6,0)')}\\draw (4,0) to[C] (4,-2);\n\\draw (4,0) to[C] (4,2);`));
		const legs = (path: string, pole: string) => `\\draw (0,0) to[R] (2,0) ${path} (6,4) to[R] (8,4);\n\\draw (2,2) to[C${pole}] (0,2);\n\\draw (4,4) to[C${pole}] (4,2);`;
		expect(converted(legs('|-', ', *-'))).toBe(converted(legs('-- (2,2) -- (2,4) -- (4,4) --', '')));
	});

	it('cuts a diagonal wire, and only the wires that pass exactly through its point', () => {
		const slope = (path: string, pole: string, x = 4) => `\\draw (0,0) to[R] (2,0) ${path} (6,4) to[R] (8,4);\n\\draw (${x},2) to[C${pole}] (${x},0);`;
		expect(converted(slope('--', ', *-'))).toBe(converted(slope('-- (4,2) --', '')));
		expect(found(slope('--', ', *-', 4.01))).toEqual([`3:22-24 ${ignored('*-')}`]);
	});

	it('draws nothing at a corner, where two parts meet or at an open end, and says so', () => {
		const body = '\\draw (0,0) to[R, -*] (2,0) to[C, -*] (4,0) to[short, *-*] (4,2) to[L] (2,2);';
		expect(found(body)).toEqual([`2:19-21 ${ignored('-*')}`, `2:35-37 ${ignored('-*')}`, `2:55-58 ${ignored('*-*')}`]);
		expect(convertCircuitikz(wrap(body)).source).toBe(converted(body.replaceAll(/, [*-]+/g, '')));
		expect(found('\\draw (0,0) to[R, *-*] (2,0);')).toEqual([`2:19-22 ${ignored('*-*')}`]);
	});

	it('draws nothing in the middle of a single wire, which it cuts in two', () => {
		const body = `${TEE}\\draw (4,0) to[short, *-] (4,0);`;
		expect(found(body)).toEqual([`3:23-25 ${ignored('*-')}`]);
		expect(convertCircuitikz(wrap(body)).source).toBe(converted(TEE));
	});

	it('is one dot at its point however often it is drawn, though each one says that it joins nothing', () => {
		const chain = '\\draw (0,0) to[R] (2,0) -- (6,0) to[R] (8,0);', dot = '\\node[circ] at (4,0) {};';
		expect(convertCircuitikz(wrap(`${chain}\n${dot}\n${dot}\n\\draw (4,0) to[short, *-*] (4,0);`))).toMatchObject({ ok: true, source: converted(chain) });
		expect(found(`${chain}\n${dot}\n${dot}`)).toEqual([`3:1-6 ${ignored('circ')}`, `4:1-6 ${ignored('circ')}`]);
	});

	it('says so once when only one of its two dots is a junction', () => {
		expect(found(`${TEE}\\draw (4,0) to[C, *-*] (4,-2);`)).toEqual([`3:19-22 ${ignored('*-*')}`]);
		expect(found(`${TEE}\\draw (4,-2) to[C, *-*] (4,0);`)).toEqual([`3:20-23 ${ignored('*-*')}`]);
	});

	it('gives no warning at a junction, which is a dot, strict or not', () => {
		const body = `${TEE}\\draw (4,0) to[C, *-] (4,-2);`;
		expect(found(body, { strict: true })).toEqual([]);
		expect(found('\\draw (0,0) to[R, -*] (2,0);', { strict: true })).toEqual([`2:19-21 ${ignored('-*').replace('warning', 'unsupported')}`]);
	});

	it('gives its warning beside any other one, strict or not, and beside what the graph refuses (R-3.4, R-5.4.2)', () => {
		const listed = (body: string) => {
			const plain = convertCircuitikz(wrap(body)), strict = convertCircuitikz(wrap(body), { strict: true });
			expect(strict).toEqual({ ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: plain.diagnostics.map((d) => ({ ...d, severity: 'error' })) });
			return found(body);
		};
		expect(listed('\\draw (0,0) to[R, -*, thick] (2,0);')).toEqual([`2:19-21 ${ignored('-*')}`, `2:23-28 ${ignored('thick')}`]);
		expect(listed('\\draw[thick] (0,0) to[R] (2,0) node[circ]{};')).toEqual([`2:7-12 ${ignored('thick')}`, `2:32-36 ${ignored('circ')}`]);
		expect(listed(`${TEE}\\draw[thin] (4,0) to[C, -*] (4,-2);`)).toEqual([`3:7-11 ${ignored('thin')}`, `3:13-18 ${interior(400, 0)}`, `3:25-27 ${ignored('-*')}`]);
	});

	it('cuts no part: a point inside one is still an error, and a dot drawn over one is ignored', () => {
		expect(found('\\draw (0,0) to[R] (4,0);\n\\draw (2,0) to[C, *-] (2,2);')).toEqual([`3:7-12 ${interior(200, 0)}`, `3:19-21 ${ignored('*-')}`]);
		expect(found('\\draw (0,0) to[R] (4,0);\n\\draw (2,0) to[short, *-] (2,0);')).toEqual([`3:23-25 ${ignored('*-')}`]);
		// The wire through the dot is cut, and its new end is as wrong there as any other.
		expect(found('\\draw (0,0) to[R] (4,0);\n\\draw (2,-1) to[L] (2,-2);\n\\draw (2,-1) -- (2,1) to[L] (2,2);\n\\draw (2,0) to[short, *-] (2,0);'))
			.toEqual([`5:7-12 ${interior(200, 0)}`, `5:23-25 ${ignored('*-')}`]);
	});

	it('reports two wires drawn one over the other as it would without the dot', () => {
		const body = (pole: string) => `${TEE}\\draw (3,0) -- (5,0);\n\\draw (4,0) to[C${pole}] (4,-2);`;
		expect(found(body(', *-')).filter((line) => !line.includes('warning'))).toEqual(found(body('')));
		expect(found(body(''))).toEqual([`3:13-15 ${OVERLAP}`]);
	});

	it('takes the last pole key, as CircuiTikZ does', () => {
		expect(converted(`${TEE}\\draw (4,0) to[C, -*, *-] (4,-2);`)).toBe(converted(`${TEE}\\draw (4,0) to[C, *-] (4,-2);`));
		expect(found(`${TEE}\\draw (4,0) to[C, *-, -*] (4,-2);`)).toEqual([`3:7-12 ${interior(400, 0)}`, `3:23-25 ${ignored('-*')}`]);
	});

	it('finds the wires far from the origin and at the largest coordinates', () => {
		const far = (x: string) => `\\draw (${x}0,0) to[R] (${x}2,0) -- (${x}6,0) to[R] (${x}8,0);\n\\draw (${x}4,0) to[C, *-] (${x}4,-2);`;
		expect(converted(far('9007199254740'))).toBe(converted(far('')));
	});

	it('gives the circuit whose wires are written cut at every dot, on random grids', () => {
		const seen = { joined: 0, crossed: 0, ignored: 0 };
		type At = readonly [number, number];
		const at = ([x, y]: At) => `(${x},${y})`;
		for (let seed = 1; seed <= 300; seed += 1) {
			const next = random(seed), chance = (p: number) => next() < p;
			// Each path is a part, a long wire and, unless the wire ends on another one, a second part.
			const rows = [0, 4, 8].filter(() => chance(0.8)), columns = [4, 6, 8].filter(() => chance(0.8));
			const dots: At[] = [];
			const paths = [...rows.map((y): At[] => [[0, y], [2, y], [10, y], [12, y]]), ...columns.map((x): At[] => {
				const end = chance(0.4) ? rows[Math.floor(next() * rows.length)] : undefined;
				if (end !== undefined) dots.push([x, end]);
				return end === undefined ? [[x, 12], [x, 10], [x, -2], [x, -4]] : [[x, 12], [x, 10], [x, end]];
			})].map((path) => path.length === 4 && chance(0.5) ? path.reverse() : path);
			for (const x of [4, 5, 6, 8]) for (const y of rows) if (chance(0.3) && !dots.some((d) => d[0] === x && d[1] === y)) dots.push([x, y]);
			for (const dot of [...dots]) if (chance(0.3)) dots.push(dot);
			const body = (split: boolean) => paths.map(([a, from, to, z]) => {
				const axis = from![0] === to![0] ? 1 : 0, way = Math.sign(to![axis] - from![axis]);
				const inside = split ? dots.filter((p) => p[1 - axis] === from![1 - axis] && (p[axis] - from![axis]) * way > 0 && (to![axis] - p[axis]) * way > 0) : [];
				const wire = [...inside.sort((p, q) => (p[axis] - q[axis]) * way), to!].map((p) => ` -- ${at(p)}`).join('');
				return `\\draw ${at(a!)} to[R] ${at(from!)}${wire}${z === undefined ? '' : ` to[C] ${at(z)}`};`;
			}).join('\n');
			if (paths.length === 0) continue;
			const dotted = graphOf(wrap(`${body(false)}${dots.map((p) => `\n\\draw ${at(p)} to[short, *-] ${at(p)};`).join('')}`)), split = accepted(body(true));
			const label = `seed ${seed}\n${body(false)}\n${dots.map(at).join(' ')}`;
			const junctions = (circuit: Circuit) => circuit.junctions.map((j) => `${circuit.vertices[j.vertex]!.x / 100},${circuit.vertices[j.vertex]!.y / 100}`);
			const drawn = junctions(dotted.circuit!), wires = (circuit: Circuit) => circuit.connections.map(({ from, to, color }) => [from, to, color]);
			expect([dotted.circuit!.expected, drawn, wires(dotted.circuit!)], label).toEqual([split.expected, junctions(split), wires(split)]);
			// Each dot that is no junction has its warning, and nothing else has a diagnostic.
			expect(dotted.diagnostics.map((d) => [d.severity, d.line]), label).toEqual(dots.flatMap((p, i) => drawn.includes(p.join(',')) ? [] : [['warning', 2 + paths.length + i]]));
			seen.joined += drawn.length; seen.ignored += dots.length - drawn.length; seen.crossed += rows.length * columns.length - drawn.length;
		}
		// Enough of each outcome that no rule above holds because nothing reached it.
		for (const count of Object.values(seen)) expect(count).toBeGreaterThan(100);
	});

	it('counts against the junctions ceiling', () => {
		// 32 rows by 17 columns of wires cross 544 times, and each crossing has a dot.
		const grid = [...Array.from({ length: 32 }, (_, y) => `\\draw (-1,${y}) -- (17,${y});`), ...Array.from({ length: 17 }, (_, x) => `\\draw (${x},-1) -- (${x},32);`)];
		const dots = Array.from({ length: 544 }, (_, i) => `\\draw (${i % 17},${Math.floor(i / 17)}) to[short, *-] (${i % 17},${Math.floor(i / 17)});`);
		const limits = (n: number) => graphOf(wrap([...grid, ...dots.slice(0, n)].join('\n'))).diagnostics.filter((d) => d.code === 'limit');
		expect(limits(LIMITS.junctions)).toEqual([]);
		expect(limits(LIMITS.junctions + 1)).toEqual([{ code: 'limit', severity: 'error', message: 'The junctions limit is 512; split the circuit across several documents.', line: 2 + 32 + 17 + 512, column: 7, endColumn: 13 }]);
	});

	it.each(['d-', '-d', '*-d', 'd-*', '-.'])('still refuses the pole key %s', (key) => {
		expect(found(`\\draw (0,0) to[R, ${key}] (2,0);`)).toEqual([`2:19-${19 + key.length} ${refused(`Option ${key}`)}`]);
	});

});

describe('an open pole, `o` in a pole key, is a terminal (R-5.1.1, R-5.3.2)', () => {
	const nets = (body: string) => graphOf(wrap(body)).circuit!.expected;
	const lines = (body: string, kind: string) => converted(body).split('\n').filter((line) => line.startsWith(kind));

	it('is a testpoint at its point, which ends the wire that has nothing else there', () => {
		expect(converted('\\draw (0,0) to[R] (2,0) to[short, -o] (4,0);')).toBe([
			'resistor:R1 at (180, 80) #amber', 'testpoint:X1 at (480, 80) #slate', '', 'R1.out -> X1.node #amber [ortho]', ''].join('\n'));
		expect(found('\\draw (0,0) to[R] (2,0) to[short] (4,0);')).toEqual([`2:25-34 ${refused('A wire with an unconnected end')}`]);
	});

	it('is numbered in the order it is drawn, the start of a path before its end', () => {
		expect(converted('\\draw (0,0) to[R, o-o] (2,0);\n\\draw (0,-2) to[C, o-] (2,-2) to[L, -o] (4,-2);')).toBe([
			'resistor:R1 at (180, 80) #amber', 'testpoint:X1 at (80, 80) #slate', 'testpoint:X2 at (280, 80) #slate',
			'capacitor:C1 at (180, 280) #cyan', 'testpoint:X3 at (80, 280) #slate',
			'inductor:L1 at (380, 280) #purple', 'testpoint:X4 at (480, 280) #slate', '',
			'X1.node -> R1.in #slate [ortho]', 'R1.out -> X2.node #amber [ortho]', 'X3.node -> C1.in #slate [ortho]',
			'C1.out -> L1.in #cyan [ortho]', 'L1.out -> X4.node #purple [ortho]', ''].join('\n'));
	});

	it.each(['', ', invert'])('stays at the end of the path it is written for%s', (invert) => {
		expect(lines(`\\draw (0,0) to[battery1${invert}, -o] (2,0);`, 'testpoint')).toEqual(['testpoint:X1 at (280, 80) #slate']);
		expect(lines(`\\draw (2,0) to[battery1${invert}, -o] (0,0);`, 'testpoint')).toEqual(['testpoint:X1 at (80, 80) #slate']);
	});

	it.each([
		['two paths that end there', '\\draw (0,2) to[R, -o] (0,0);\n\\draw (0,-2) to[C, -o] (0,0);'],
		['one path that ends and one that starts there', '\\draw (0,2) to[R, -o] (0,0);\n\\draw (0,0) to[C, o-] (0,-2);'],
		['both keys on one path', '\\draw (0,2) to[R, -o] (0,0) to[C, o-] (0,-2);']
	])('is one testpoint per point: %s', (_, body) => {
		expect(lines(body, 'testpoint')).toEqual(['testpoint:X1 at (80, 280) #slate']);
		expect(nets(body)).toHaveLength(3);
	});

	it('joins what meets at its point, in place of a junction', () => {
		const body = '\\draw (0,0) to[R] (2,0) to[C] (4,0);\n\\draw (2,0) to[L] (2,2);\n\\draw (2,-2) to[R, -o] (2,0);';
		expect(converted(body)).not.toContain('junction');
		expect(lines(body, 'testpoint')).toHaveLength(1);
		expect(nets(body)).toEqual([['C1.in', 'L1.in', 'R1.out', 'R2.out', 'X1.node'], ['C1.out'], ['L1.out'], ['R1.in'], ['R2.in']]);
		expect(converted('\\draw (0,2) to[R, -o] (0,0) node[ground]{};')).toContain('X1.node -> G1.in #slate [ortho]');
	});

	it('ends the open part of a circuit, which draws no wire between its poles', () => {
		const body = '\\draw (0,0) to[R] (2,0) to[open, o-o] (4,0) to[C] (6,0);';
		expect(nets(body)).toEqual([['C1.in', 'X2.node'], ['C1.out'], ['R1.in'], ['R1.out', 'X1.node']]);
		expect(nets('\\draw (0,0) to[open, o-o] (0,2);\n\\draw (2,0) to[R] (4,0);')).toEqual([['R1.in'], ['R1.out'], ['X1.node'], ['X2.node']]);
		expect(converted('\\draw (0,0) to[open, o-o] (0,2);\n\\draw (2,0) to[R] (4,0);')).toContain('testpoint:X2');
	});

	it('is a part, so a wire between two of them is a circuit', () => {
		expect(converted('\\draw (0,0) to[short, o-o] (2,0);')).toBe(['testpoint:X1 at (80, 80) #slate', 'testpoint:X2 at (280, 80) #slate', '', 'X1.node -> X2.node #slate [ortho]', ''].join('\n'));
	});

	it('joins no wire that only passes through its point, unless a dot does', () => {
		const wire = '\\draw (0,0) to[R] (2,0) -- (6,0) to[C] (8,0);\n';
		const body = `${wire}\\draw (4,2) to[L, -o] (4,0);`;
		expect(found(body)).toEqual([`${spot(body, 'to[L, -o] ^(4,0)')} ${interior(400, 0)}`]);
		expect(nets(`${wire}\\draw (4,2) to[L, -*] (4,0);\n\\draw (4,0) to[R, o-] (4,-2);`)).toContainEqual(['C1.in', 'L1.out', 'R1.out', 'R2.in', 'X1.node']);
	});

	it.each([['*-o', 'X1 at (280, 80)'], ['o-*', 'X1 at (80, 80)']])('goes with a dot at the other end, %s', (key, at) => {
		const body = `\\draw (0,0) to[R, ${key}] (2,0);`;
		expect(found(body)).toEqual([`2:19-22 ${ignored(key)}`]);
		expect(convertCircuitikz(wrap(body)).source).toContain(`testpoint:${at} #slate`);
		expect(found(`${body}\n\\draw (${key === '*-o' ? 0 : 2},2) to[C] (${key === '*-o' ? 0 : 2},-2);`)).toHaveLength(2);
	});

	it('gives its own point to the source map', () => {
		const result = convertCircuitikz(wrap('\\draw (0,0) to[R, -o] (2,0);'));
		expect(result.sourceMap).toEqual([
			{ schemdLine: 1, line: 2, column: 13, endColumn: 22 }, { schemdLine: 2, line: 2, column: 19, endColumn: 21 }, { schemdLine: 4, line: 2, column: 13, endColumn: 22 }]);
	});

	it('counts against the components ceiling, once per point', () => {
		const row = (n: number, key = '') => `\\draw (0,0)${Array.from({ length: n }, (_, i) => ` to[R${key}] (${2 * i + 2},0)`).join('')};`;
		const limits = (body: string) => graphOf(wrap(body)).diagnostics;
		expect(limits(row(LIMITS.components))).toEqual([]);
		expect(limits(`${row(LIMITS.components)}\n\\draw (0,2) to[short, o-] (0,0);`))
			.toEqual([{ code: 'limit', severity: 'error', message: 'The components limit is 512; split the circuit across several documents.', line: 3, column: 23, endColumn: 25 }]);
		// 256 parts and 256 poles, each written by two parts but the last one.
		expect(limits(row(256, ', -o').replace(' to[R, -o]', ' to[R, -o]'))).toEqual([]);
		expect(limits(row(256, ', o-o'))).toMatchObject([{ code: 'limit' }]);
	});

	it('has room at the lengths the README gives, wherever the circuit falls on the 12-unit grid core routes on', () => {
		const [, one, two, lead] = /up to ([\d.]+) units for a part with one at an end, ([\d.]+) for each of two parts\s.*?([\d.]+) of wire/s.exec(readme)!;
		const paths = [
			...['o-', '-o', 'o-o'].flatMap((key) => [`to[R, ${key}] ++(${one},0)`, `to[R, ${key}] ++(-${one},0)`, `to[R, ${key}] ++(0,${one})`, `to[R, ${key}] ++(0,-${one})`]),
			...[[`${two},0`, `${two},0`], [`-${two},0`, `-${two},0`], [`0,${two}`, `0,${two}`], [`0,-${two}`, `0,-${two}`], [`${two},0`, `0,-${two}`]].map(([a, b]) => `to[R, -o] ++(${a}) to[R] ++(${b})`),
			// From a pin, on and to each side, to a loose circle and to one with a part after it.
			...[['', 1, 0], [', rotate=90', 0, 1], [', rotate=180', -1, 0], [', rotate=270', 0, -1]].flatMap(([turn, x, y]) => [['out', 1], ['in', -1]].flatMap(([pin, way]) => {
				const [a, b] = [Number(x) * Number(way), Number(y) * Number(way)], by = (dx: number, dy: number, length: string) => `++(${dx * Number(length)},${dy * Number(length)})`;
				return [[a, b], [-b, a], [b, -a]].flatMap(([dx, dy]) => ['', ` to[R] ${by(dx!, dy!, two!)}`].map((after) => `node[not port${turn}] (A) {} (A.${pin}) -- ${by(dx!, dy!, lead!)} node[ocirc]{}${after}`));
			}))
		];
		expect(paths).toHaveLength(12 + 5 + 48);
		const short = paths.flatMap((path) => Array.from({ length: 12 }, (_, i) => `\\draw (-9,9) node[ground]{} (${i / 100},${i / 100}) ${path};`)).filter((body) => !convertCircuitikz(wrap(body)).ok);
		expect(short).toEqual([]);
	});

	it('is refused, at its key or at the part, where schemd has no room for it', () => {
		expect(found('\\draw (0,0) to[R, -o] (1,0);')).toEqual(['2:19-21 geometry schemd draws this over what is at line 2, column 13: they overlap by 0.04 TikZ units horizontally; move the two at least that much further apart.']);
		expect(found('\\draw (0,0) to[R, o-o] (2,0);')).toEqual([]);
	});
});

describe('a dot, an open pole and a ground as nodes (R-4.2.1, R-4.3.2)', () => {
	const TEE = '\\draw (0,0) to[R] (2,0) -- (6,0) to[R] (8,0);\n';
	it.each([
		['after a point of a path', '\\draw (4,-2) to[C] (4,0) node[circ]{};'],
		['after the first point', '\\draw (4,0) node[circ]{} to[C] (4,-2);'],
		['as a statement', '\\draw (4,-2) to[C] (4,0);\n\\node[circ] at (4,0) {};'],
		['before the wire it cuts', '\\node[circ] at (4,0) {};\n\\draw (4,-2) to[C] (4,0);'],
		['named, and then used by its name', '\\node[circ] (A) at (4,0) {};\n\\draw (4,-2) to[C] (A);'],
		['named in a path', '\\draw (4,-2) to[C] (4,0) node[circ] (A) {} (A) -- (4,0);']
	])('node[circ]{} is the dot of a pole key: %s', (_, body) => {
		const plain = body.replace(/ node\[circ\](?: \(A\))? ?\{\}|\n?\\node\[circ\](?: \(A\))? at \(4,0\) \{\};\n?/g, '').replaceAll('(A)', '(4,0)');
		expect(plain).not.toMatch(/circ|A/);
		expect(converted(TEE + body)).toBe(converted(TEE.replace('-- (6,0)', '-- (4,0) -- (6,0)') + plain));
	});

	it('warns at a node[circ]{} that is no junction', () => {
		const body = '\\draw (0,0) to[R] (2,0) node[circ]{} to[C] (4,0);\n\\node[circ] at (9,9) {};';
		expect(found(body)).toEqual([`2:25-29 ${ignored('circ')}`, `3:1-6 ${ignored('circ')}`]);
		expect(found(body, { strict: true })).toHaveLength(2);
	});

	it.each([
		['one end meets', '\\draw (0,0) to[R, -o] (2,0) node[circ]{};', '2:29-33', 'circ'],
		['one end meets, with the dot in its key', '\\draw (0,0) to[R, -*] (2,0) node[ocirc]{};', '2:19-21', '-*']
	])('warns at a dot on an open circle where only %s, and draws the circle', (_, body, at, key) => {
		expect(found(body)).toEqual([`${at} ${ignored(key)}`]);
		expect(found(body, { strict: true })).toHaveLength(1);
		const result = convertCircuitikz(wrap(body));
		expect(result.source).toBe(converted(body.replace(/ node\[circ\]\{\}|, -\*/, '')));
	});

	it.each(['ground', 'ocirc'])('counts node[%s] as one of the three ends a dot needs', (shape) => {
		const dot = (after: string) => `\\draw (0,0) to[R] (3,0) node[circ]{} node[${shape}]{}${after};\n\\draw (0,0) node[ground]{};`;
		expect(found(dot(''))).toEqual([`2:25-29 ${ignored('circ')}`]);
		expect(found(dot(' to[C] (6,0)'))).toEqual([]);
		expect(found(dot(' to[C] (6,0) (3,0) to[L] (3,3)'))).toEqual([]);
	});

	it.each([
		['after a point of a path', '\\draw (0,0) to[R] (2,0) node[ocirc]{};'],
		['named, as its point', '\\draw (0,0) to[R] (2,0) node[ocirc] (A) {};\n\\draw (A) -- (A);'],
		['as a statement', '\\draw (0,0) to[R] (2,0);\n\\node[ocirc] at (2,0) {};'],
		['as a statement with a name', '\\node[ocirc] (A) at (2,0) {};\n\\draw (0,0) to[R] (A);'],
		['with a pole key at its point', '\\draw (0,0) to[R, -o] (2,0) node[ocirc]{};'],
		['twice at its point', '\\draw (0,0) to[R] (2,0) node[ocirc]{} node[ocirc]{};']
	])('node[ocirc]{} is the terminal of a pole key: %s', (_, body) => {
		expect(converted(body).split('\n').sort()).toEqual(converted('\\draw (0,0) to[R, -o] (2,0);').split('\n').sort());
	});

	it('addresses a terminal at its node, and a junction at its coordinate', () => {
		const spans = (body: string, kind: string) => {
			const { source, sourceMap } = convertCircuitikz(wrap(body)), index = source!.split('\n').findIndex((line) => line.startsWith(kind));
			const { line, column, endColumn } = sourceMap.find((m) => m.schemdLine === index + 1)!;
			return body.split('\n')[line - 2]!.slice(column - 1, endColumn - 1);
		};
		expect(spans('\\draw (0,0) to[R] (2,0) node[ocirc]{};', 'testpoint')).toBe('node');
		expect(spans('\\draw (0,0) to[R] (2,0);\n\\node[ocirc] at (2,0) {};', 'testpoint')).toBe('\\node');
		expect(spans(`\\node[circ] at (4,0) {};\n${TEE}\\draw (4,-2) to[C] (4.0,0);`, 'junction')).toBe('(4,0)');
		expect(spans(`${TEE}\\draw (4,-2) to[C, -*] (4.00,0);`, 'junction')).toBe('(4.00,0)');
	});

	it.each(['ground', 'sground', 'cground'])('\\node[%s] at a point is the ground of a path there', (shape) => {
		expect(converted(`\\draw (0,0) to[R] (2,0);\n\\node[${shape}] at (2,0) {};`)).toBe(converted(`\\draw (0,0) to[R] (2,0) node[${shape}]{};`));
	});

	it('resolves the point of a \\node as any other', () => {
		const at = (point: string) => converted(`\\coordinate (B) at (2,0);\n\\draw (0,0) to[R, name=A] (2,0);\n\\node[ocirc] at ${point} {};`);
		for (const point of ['(B)', '(Aend)', '(2cm,0)', '+(2,0)', '++(2,0)']) expect(at(point), point).toBe(at('(2,0)'));
		expect(found('\\node[ocirc] (A) at (Q) {};\n\\draw (A) to[R] (2,0);')).toEqual([`2:21-24 ${missing('Q')}`]);
	});

	it.each([
		['a \\node with no options', '\\node at (0,0) {};', '\\node', node('\\node')],
		['a \\node that is only text', '\\node (A) at (0,0) {x};', '\\node ^(', node('Node name')],
		['a \\node with no point', '\\node[circ] {};', '{', 'syntax Expected at; correct the statement before converting it.'],
		['a \\node whose name follows its point', '\\node[circ] at (0,0) (A) {};', '(A) {^(', ''],
		['a node placed with at in a path', '\\draw (0,0) node[circ] at (1,0) {};', 'node', node('node')],
		['a name before the options', '\\draw (0,0) node (A) [circ] {};', 'node ^(', node('Node name')],
		['a name before the options of a \\node', '\\node (A) [circ] at (0,0) {};', '\\node ^(', node('Node name')],
		['a ground with a name', '\\draw (0,0) node[ground] (A) {};', '] ^(', node('Node name')],
		['text in a dot', '\\draw (0,0) node[circ] {A};', '{^A', node('Node text')],
		['text in an open pole', '\\node[ocirc] at (0,0) {$A$};', '{^$', node('Node text')],
		['a label', '\\draw (0,0) node[ocirc, label=A] {};', 'label', node('Node option label')],
		['an anchor of a dot', '\\draw (0,0) node[circ, anchor=north] {};', 'anchor', node('Node option anchor')],
		['a turned ground', '\\draw (0,0) node[ground, rotate=180] {};', 'rotate', node('Node option rotate')],
		['another pole', '\\draw (0,0) node[diamondpole] {};', 'diamondpole', node('Node option diamondpole')],
		['two shapes', '\\draw (0,0) node[circ, ocirc] {};', 'ocirc', node('Node option ocirc')],
		['a name that is none', '\\draw (0,0) node[circ] (A.b) {};', 'A.b', refused('Coordinate name A.b')]
	])('refuses %s', (_, body, text, message) => {
		if (message === '') { expect(found(body)).toEqual(['2:22-23 syntax Expected {; correct the statement before converting it.']); return; }
		expect(found(body)).toEqual([`${spot(body, text)} ${message}`]);
	});

	it('refuses a second name, of a node too', () => {
		for (const [body, text] of [
			['\\coordinate (A) at (0,0);\n\\node[circ] (A) at (0,0) {};', '[circ] (^A'], ['\\node[ocirc] (A) at (0,0) {};\n\\draw (0,0) to[R, name=A] (2,0);', 'name'],
			['\\draw (0,0) to[R, name=A] (2,0) node[ocirc] (Aend) {};', 'Aend']
		] as const) expect(found(body)).toEqual([`${spot(body, text)} ${defined(text === 'Aend' ? 'Aend' : 'A')}`]);
	});

	it('ends the skip over a broken statement at a \\node, as at a \\draw', () => {
		expect(found('\\draw (0,0) to[R] (2,0)\n\\node[circ, x] at (0,0) {};\n\\draw (0,0) -- (Q);')).toEqual([
			'2:24-24 syntax Expected ; at the end of the statement; correct the statement before converting it.', `3:13-14 ${node('Node option x')}`, `4:16-19 ${missing('Q')}`]);
	});
});

describe('node[not port] is a part with pins (R-4.3.1, R-4.3.2, R-4.4.1)', () => {
	const nets = (body: string) => accepted(body).expected;
	/** The gate's line, and its two pins in TikZ units, read from the graph. */
	const gate = (body: string) => {
		const { parts, vertices } = accepted(body), part = parts.find((p) => p.id === 'U1')!;
		const pin = ({ x, y }: { readonly x: number; readonly y: number }) => [x / 100, y / 100];
		return { line: converted(body).split('\n')[0], [part.first]: pin(vertices[0]!), [part.last]: pin(vertices[1]!) };
	};

	it('puts its centre at the point, and its pins 0.7 units to each side', () => {
		const at = { line: 'not:U1 at (150, 80) #blue', in1: [2.3, 1], out1: [3.7, 1] };
		expect(gate('\\draw (3,1) node[not port]{};')).toEqual(at);
		expect(gate('\\node[not port] at (3,1) {};')).toEqual(at);
		expect(gate('\\node[not port] (A) at (3,1) {};')).toEqual(at);
	});

	it.each([
		['anchor=in', [3, 1], [4.4, 1], ''], ['anchor=in 1', [3, 1], [4.4, 1], ''], ['anchor=out', [1.6, 1], [3, 1], ''],
		['rotate=0', [2.3, 1], [3.7, 1], ''], ['rotate=90', [3, 0.3], [3, 1.7], 'up'], ['rotate=180', [3.7, 1], [2.3, 1], 'left'], ['rotate=270', [3, 1.7], [3, 0.3], 'down'],
		['rotate=-90', [3, 1.7], [3, 0.3], 'down'], ['rotate=-180', [3.7, 1], [2.3, 1], 'left'], ['rotate=-270', [3, 0.3], [3, 1.7], 'up'],
		['anchor=in, rotate=90', [3, 1], [3, 2.4], 'up'], ['rotate=270, anchor=out', [3, 2.4], [3, 1], 'down'], ['anchor=in, rotate=180', [3, 1], [1.6, 1], 'left'],
		// TikZ turns by the sum of the turns, and places by the last anchor.
		['rotate=90, rotate=90', [3.7, 1], [2.3, 1], 'left'], ['rotate=-270, rotate=-270', [3.7, 1], [2.3, 1], 'left'], ['rotate=270, rotate=180', [3, 0.3], [3, 1.7], 'up'], ['anchor=in, anchor=out', [1.6, 1], [3, 1], '']
	])('%s moves its pins as CircuiTikZ does', (options, in1, out1, orientation) => {
		for (const keys of [`not port, ${options}`, `${options}, not port`]) {
			for (const body of [`\\draw (3,1) node[${keys}]{};`, `\\node[${keys}] at (3,1) {};`]) {
				const upright = in1[0] === out1[0];
				expect(gate(body), body).toEqual({ line: `not:U1 at (${upright ? '80, 150' : '150, 80'}) #blue${orientation === '' ? '' : ` [orientation=${orientation}]`}`, in1, out1 });
			}
		}
	});

	it('takes its text as its label', () => {
		expect(converted('\\draw (0,0) node[not port] (A) {$\\overline{A}$};'.replace('\\overline{A}', 'U_{1}'))).toBe('not:U1 "U_{1}" at (150, 80) #blue\n');
		expect(converted('\\node[not port] at (0,0) { {$X$} };')).toBe('not:U1 "X" at (150, 80) #blue\n');
		const body = '\\node[not port] at (0,0) {A;B};';
		expect(found(body)).toEqual([`${spot(body, ';')} ${refused('Label character ;')}`]);
		expect(found('\\node[not port] at (0,0) {A{b\\draw}c};\n\\draw (Q) -- (0,0);')).toHaveLength(4);
	});

	// CircuiTikZ reads on there, but a label is one line, and l={...} stops at the same place (R-4.1.3).
	it.each([
		['between two words', 'A\n\nB', 3], ['alone', '\n\n', 3], ['first', '\n\nB', 3], ['last', 'A\n\n', 3], ['after a comment', 'A%\n\nB', 3], ['on the third line', 'A\nB\n\nC', 4],
		['in braces', 'A {b\n\nc} d', 3], ['in math', '$A\n\nB$', 3], ['after a brace that closed', '{A}\n\n{B}', 3], ['before a \\draw', '{A\n\n\\draw (0,0)} ;', 3], ['twice', 'A\n\nB\n\nC', 3],
		['after what no label takes', '\\foo\n\nB', 3]
	])('stops at a blank line in its text, %s, and reads the next statement', (_, text, line) => {
		for (const start of ['\\node[not port] at (0,0)', '\\draw (0,0) node[not port]', '\\draw (0,0) node[not port] (A)']) {
			expect(found(`${start} {${text}};\n\\node[circ, x] at (0,0) {};`), start).toEqual([
				`${line}:1-1 syntax Expected }; correct the statement before converting it.`,
				`${3 + text.split('\n').length - 1}:13-14 ${node('Node option x')}`
			]);
		}
	});

	it('keeps the name and the pins of a gate with a blank line in its text, and reads the rest of its statement', () => {
		const blank = '3:1-1 syntax Expected }; correct the statement before converting it.';
		expect(found('\\node[not port] (A) at (0,0) {X\n\nY};\n\\draw (A.out) to[R] (3,0) (A.in) -- (-3,0);')).toEqual([blank]);
		expect(found('\\draw (0,0) node[not port] (A) {X\n\nY} (A.out) to[R] (3,0) node[circ, x]{};\n\\draw (A.north) -- (0,3);')).toEqual([
			blank, `4:35-36 ${node('Node option x')}`, `5:7-16 ${missing('A')}`]);
		expect(found('\\draw (0,0) node[not port] (A) {X\n\nY};\n\\draw (A.north) -- (0,3);')).toEqual([blank, `5:10-15 ${instead('A.north', '(A.in), (A.in 1) or (A.out)')}`]);
	});

	it('stops at a \\par in its text as at a blank line', () => {
		const body = '\\node[not port] at (0,0) {A \\par B};';
		expect(found(body)).toEqual([`${spot(body, '\\par')} syntax Expected }; correct the statement before converting it.`]);
	});

	it('is reached by its pins, wherever a point may be written', () => {
		const NOT = '\\node[not port] (A) at (0,0) {};\n';
		for (const [form, plain] of [
			['\\draw (A.out) to[R] (3,0);', '\\draw (0.7,0) to[R] (3,0);'], ['\\draw (-3,0) to[R] (A.in);', '\\draw (-3,0) to[R] (-0.7,0);'],
			['\\draw (-3,0) to[R] (A.in 1);', '\\draw (-3,0) to[R] (-0.7,0);'], ['\\draw (A.out) -- ++(1,0) to[R] ++(2,0);', '\\draw (0.7,0) -- (1.7,0) to[R] (3.7,0);'],
			['\\draw (A.out) |- (3,2) to[C] (5,2);', '\\draw (0.7,0) |- (3,2) to[C] (5,2);'], ['\\coordinate (B) at (A.out);\n\\draw (B) to[R] (3,0);', '\\draw (0.7,0) to[R] (3,0);'],
			['\\draw (3,0) to[R] (3,2) -| (A.out);', '\\draw (3,0) to[R] (3,2) -| (0.7,0);'], ['\\node[ground] at (A.in) {};', '\\node[ground] at (-0.7,0) {};'],
			['\\draw (A.out) coordinate (B) to[R] (3,0) (B) -- (0.7,2) to[C] (3,2);', '\\draw (0.7,0) to[R] (3,0) (0.7,0) -- (0.7,2) to[C] (3,2);']
		] as const) expect(converted(NOT + form), form).toBe(converted(NOT + plain));
	});

	it('joins what ends at a pin, and leaves a pin that nothing reaches a net of its own', () => {
		expect(nets('\\draw (0,0) node[not port] (A) {};')).toEqual([['U1.in1'], ['U1.out1']]);
		expect(nets('\\draw (0,0) node[not port] (A) {} (A.out) to[R] (3,0);')).toEqual([['R1.in', 'U1.out1'], ['R1.out'], ['U1.in1']]);
		// Twice: a junction, as at any point where three ends meet.
		const twice = '\\draw (0,0) node[not port] (A) {};\n\\draw (A.out) to[R] (3,0);\n\\draw (A.out) -- (0.7,2) to[C] (3,2);';
		expect(nets(twice)).toEqual([['C1.in', 'R1.in', 'U1.out1'], ['C1.out'], ['R1.out'], ['U1.in1']]);
		expect(converted(twice)).toContain('junction:J1');
	});

	it('draws a chain of gates, in the order they appear', () => {
		const body = '\\draw (0,0) node[not port] (A) {} (A.out) -- ++(1,0) node[not port, anchor=in] (B) {} (B.out) to[R] ++(2,0);';
		expect(converted(body)).toBe(['not:U1 at (150, 80) #blue', 'not:U2 at (390, 80) #blue', 'resistor:R1 at (560, 80) #amber', '',
			'U1.out1 -> U2.in1 #blue [ortho]', 'U2.out1 -> R1.in #blue [ortho]', ''].join('\n'));
	});

	it('leaves the current point where it was', () => {
		expect(converted('\\draw (0,0) node[not port]{} ++(0,2) to[R] ++(2,0);')).toBe(converted('\\draw (0,0) node[not port]{};\n\\draw (0,2) to[R] (2,2);'));
	});

	it.each([
		['its bare name', '(A)', '(A)', 'A'], ['its centre', '(A.center)', 'center', 'A.center'], ['a side', '(A.north)', 'north', 'A.north'],
		['the end of its body', '(A.bin)', 'bin', 'A.bin'], ['an angle', '(A.0)', '(A.^0', 'A.0'], ['an input it lacks', '(A.in 2)', 'in 2', 'A.in 2'],
		['a name every object inherits', '(A.constructor)', 'constructor', 'A.constructor'], ['a second dot', '(A.out.x)', '(A.out.x)', '']
	])('refuses %s, and names its pins', (_, reference, text, written) => {
		const body = `\\draw (0,0) node[not port] (A) {};\n\\draw ${reference} to[R] (3,0);`;
		expect(found(body)).toEqual([`${spot(body, text === '(A)' ? '\n\\draw ^(A)' : text)} ${written === '' ? refused('This coordinate form') : instead(written, '(A.in), (A.in 1) or (A.out)')}`]);
	});

	// A comment joins two lines and a line break is a space, so the anchor can start in the token after its dot, or on the next line.
	it.each([
		['A.%\nnorth', '4:1-6', 'A.north'], ['A.%\n\t north', '4:3-8', 'A.north'], ['A%\n.north', '4:2-7', 'A.north'], ['A%\n.%\nnorth', '5:1-6', 'A.north'],
		['A.\nnorth', '4:1-6', 'A. north'], ['A. north', '3:11-16', 'A. north'], ['A.  north', '3:12-17', 'A. north'], ['A. in', '3:11-13', 'A. in'],
		['A.north%\n east', '3:10-15', 'A.northeast'], ['A.%\nnorth east', '4:1-11', 'A.north east'], ['A.n%\north', '3:10-11', 'A.north'], ['A.%\n-1', '4:1-3', 'A.-1']
	])('refuses (%j) at the first character of its anchor', (reference, at, written) => {
		expect(found(`\\node[not port] (A) at (0,0) {};\n\\draw (${reference}) to[R] (-3,0);`)).toEqual([`${at} ${instead(written, '(A.in), (A.in 1) or (A.out)')}`]);
	});

	it('reaches a pin whose name a comment splits, at any place', () => {
		for (let i = 1; i < 'A.out'.length; i += 1) {
			expect(converted(`\\node[not port] (A) at (0,0) {};\n\\draw (${'A.out'.slice(0, i)}%\n${'A.out'.slice(i)}) to[R] (3,0);`)).toBe(converted('\\node[not port] (A) at (0,0) {};\n\\draw (A.out) to[R] (3,0);'));
		}
	});

	it.each([
		['a side as its anchor', 'not port, anchor=north', 'north', 'unsupported anchor=north is not supported; use anchor=in, anchor=in 1 or anchor=out instead.'],
		['an anchor every object inherits', 'not port, anchor=constructor', 'constructor', 'unsupported anchor=constructor is not supported; use anchor=in, anchor=in 1 or anchor=out instead.'],
		['an empty anchor', 'not port, anchor=', 'anchor', 'unsupported anchor= is not supported; use anchor=in, anchor=in 1 or anchor=out instead.'],
		...['45', '9e1', '90.0', '360', '0x5a', '{90}', '1', '-', '9000000000000000000000'].map((turn) =>
			[`rotate=${turn}`, `not port, rotate=${turn}`, `=^${turn}`, `unsupported rotate=${turn} is not supported; use rotate=0, rotate=90, rotate=180, rotate=270, rotate=-90, rotate=-180 or rotate=-270 instead.`]),
		['an empty turn', 'not port, rotate=', 'rotate', 'unsupported rotate= is not supported; use rotate=0, rotate=90, rotate=180, rotate=270, rotate=-90, rotate=-180 or rotate=-270 instead.'],
		['a turn with no value', 'not port, rotate', 'rotate', node('Node option rotate')],
		['a mirror, which core cannot draw', 'not port, xscale=-1', 'xscale', node('Node option xscale')],
		['the other mirror', 'not port, yscale=-1', 'yscale', node('Node option yscale')],
		['a size', 'scale=.5, not port', 'scale', node('Node option scale')],
		['a number of inputs', 'not port, number inputs=2', 'number inputs', node('Node option number inputs')],
		['a gate of another standard', 'european and port', 'european and port', node('Node option european and port')],
		['the shape with a value', 'not port=A', 'not port', node('Node option not port')],
		['the shape twice', 'not port, not port', 'port, ^not port', node('Node option not port')]
	])('refuses %s', (_, options, text, message) => {
		const body = `\\draw (0,0) node[${options}] (A) {};`;
		expect(found(body)).toEqual([`${spot(body, text!)} ${message}`]);
	});

	it.each([
		['its own name twice', '\\node[not port] (A) at (0,0) {};\n\\node[not port] (A) at (3,0) {};', '(3,0)', '3:18-19', defined('A')],
		['a pin before the gate', '\\draw (A.in) -- (0,2);\n\\node[not port] (A) at (0,0) {};', '', '2:7-13', missing('A')]
	])('refuses %s', (_, body, __, at, message) => {
		expect(found(body)).toEqual([`${at} ${message}`]);
	});

	it('keeps the pins of the first of two gates with one name', () => {
		expect(found('\\node[not port] (A) at (0,0) {};\n\\node[not port] (A) at (5,5) {};\n\\draw (A.out) to[R] (3,0.01);')).toEqual([
			`3:18-19 ${defined('A')}`]);
	});

	it('connects no wire that only passes through a pin or its body, and says where', () => {
		const NOT = '\\draw (0,0) node[not port] (A) {};\n';
		const pin = `${NOT}\\draw (0.7,2) to[R] (0.7,1) -- (0.7,-1) to[R] (0.7,-2);`;
		expect(found(pin)).toEqual([`2:13-17 ${interior(70, 0)}`]);
		// Once something refers to the pin, the error is there.
		expect(found(`${pin}\n\\draw (A.out) to[C] (3,0);`)).toEqual([`4:7-14 ${interior(70, 0)}`]);
		expect(found(`${NOT}\\draw (-3,0) to[R] (-1,0) -- (1,0) to[R] (3,0);`)).toEqual([`2:13-17 ${OVERLAP}`]);
		expect(found(`${NOT}\\draw (0,3) to[R] (0,1) -- (0,0);`)).toEqual([`3:28-33 ${interior(0, 0)}`]);
		expect(converted(`${NOT}\\draw (0,3) to[R] (0,1) -- (0,-1) to[R] (0,-3);`)).toContain('R1.out -> R2.in');
	});

	describe('an error at a pin is at the first reference to it (R-5.1.8)', () => {
		const NOT = '\\node[not port] (A) at (0,0) {};\n', WIRE = '\n\\draw (0.7,2) to[R] (0.7,1) -- (0.7,-1) to[R] (0.7,-2);';
		it.each([
			['a second gate put there', '\\node[not port, anchor=in] (B) at (A.out) {};'],
			['a second gate put there in a path', '\\draw (A.out) node[not port, anchor=in] {};'],
			['a \\coordinate', '\\coordinate (P) at (A.out);'],
			['a \\coordinate, and its name in a path later', '\\coordinate (P) at (A.out);\n\\draw (P) to[C] (3,0);'],
			['a \\coordinate, and the pin itself in a path later', '\\coordinate (P) at (A.out);\n\\draw (A.out) to[C] (3,0);'],
			['a point that a path only moves to', '\\draw (9,9) to[C] (12,9) (A.out);'],
			['a point that a path leaves at once', '\\draw (A.out) (9,9) to[C] (12,9);'],
			['a wire that goes nowhere', '\\draw (A.out) -- (A.out);'],
			['a relative point from it', '\\draw (A.out) ++(5,5) to[C] ++(2,0);'],
			['a ground', '\\node[ground] at (A.out) {};'],
			['an open circle', '\\node[ocirc] at (A.out) {};'],
			['a part', '\\draw (A.out) to[C] (3,0);'],
			['a part that ends there', '\\draw (3,0) to[C] (A.out);'],
			['the corner of a wire', '\\draw (3,3) to[C] (3,2) |- (A.out);'],
			['two references, of which it is the first', '\\coordinate (P) at (A.out);\n\\coordinate (Q) at (A.%\nout);']
		])('%s', (_, body) => {
			expect(found(NOT + body + WIRE)).toEqual([`${spot(NOT + body, '(A.out)')} ${interior(70, 0)}`]);
			// The wire can come first too: what it passes through is found once everything is drawn.
			expect(found(`${WIRE.slice(1)}\n${NOT}${body}`)).toEqual([`${spot(`${WIRE.slice(1)}\n${NOT}${body}`, '(A.out)')} ${interior(70, 0)}`]);
		});

		it('is found by the point, so in and in 1 are one pin, and so are two pins at one point', () => {
			const wire = '\n\\draw (-0.7,2) to[R] (-0.7,1) -- (-0.7,-1) to[R] (-0.7,-2);';
			for (const [first, second] of [['in', 'in 1'], ['in 1', 'in']]) {
				const body = `${NOT}\\coordinate (P) at (A.${first});\n\\coordinate (Q) at (A.${second});${wire}`;
				expect(found(body)).toEqual([`${spot(body, `(A.${first})`)} ${interior(-70, 0)}`]);
			}
			const pair = `${NOT}\\node[not port] (B) at (1.4,0) {};\n`;
			for (const [first, second] of [['A.out', 'B.in'], ['B.in', 'A.out']]) {
				const body = `${pair}\\coordinate (P) at (${first});\n\\coordinate (Q) at (${second});${WIRE}`;
				expect(found(body)).toEqual([`${spot(body, `(${first})`)} ${interior(70, 0)}`]);
			}
		});

		it('is the end of a part or a wire at the same point when that comes first, however it is written', () => {
			const part = '\\draw (0.7,0) to[C] (3,0);', name = '\\coordinate (P) at (A.out);';
			expect(found(`${NOT}${part}\n${name}${WIRE}`)).toEqual([`3:7-14 ${interior(70, 0)}`]);
			expect(found(`${NOT}${name}\n${part}${WIRE}`)).toEqual([`3:20-27 ${interior(70, 0)}`]);
			expect(found(`${part}\n${NOT}${name}${WIRE}`)).toEqual([`2:7-14 ${interior(70, 0)}`]);
		});

		it('is the node when nothing refers to that pin, though something refers to the other one', () => {
			expect(found(NOT + WIRE.slice(1))).toEqual([`2:1-6 ${interior(70, 0)}`]);
			expect(found(`${NOT}\\coordinate (P) at (A.in);${WIRE}`)).toEqual([`2:1-6 ${interior(70, 0)}`]);
			expect(found(`\\draw (0,0) node[not port] (A) {} (A.in) to[C] (-3,0);${WIRE}`)).toEqual([`2:13-17 ${interior(70, 0)}`]);
		});

		it('stays at the end of the path for a point that is no pin, whatever names it before', () => {
			const body = '\\coordinate (M) at (4,0);\n\\coordinate (N) at (M);\n\\draw (0,0) to[R] (2,0) -- (6,0) to[R] (8,0);\n\\draw (N) to[C] (4,-2);';
			expect(found(body)).toEqual([`5:7-10 ${interior(400, 0)}`]);
		});

		it('is the first reference inside a part too, which a dot does not cut', () => {
			const body = `\\draw (0.7,2) to[R] (0.7,-2);\n${NOT}\\coordinate (P) at (A.out);\n\\node[circ] at (P) {};`;
			expect(found(body)).toEqual([`${spot(body, '(A.out)')} ${interior(70, 0)}`, `5:1-6 ${ignored('circ')}`]);
		});
	});

	it('gives a junction of gates alone the first reference to its point, and any other the path that ends there', () => {
		const junction = (body: string) => {
			const { junctions } = accepted(body), { line, column, endColumn } = junctions[0]!.span;
			expect(junctions).toHaveLength(1);
			return `${line}:${column}-${endColumn}`;
		};
		const gates = '\\node[not port] (A) at (0,0) {};\n\\node[not port, anchor=in, rotate=90] at (A.out) {};\n';
		expect(junction(`${gates}\\node[not port, anchor=in, rotate=-90] at (A.out) {};`)).toBe(spot(gates, '(A.out)'));
		expect(junction(`${gates}\\draw (0.7,0) -- (2,0) to[R] (4,0);`)).toBe('4:7-14');
		expect(junction('\\node[not port] (A) at (0,0) {};\n\\coordinate (P) at (A.out);\n\\draw (P) to[R] (3,0) (P) to[C] (0.7,2);')).toBe('4:7-10');
		expect(junction('\\draw (3,0) to[R] (0.7,0) to[C] (0.7,2);\n\\node[not port] (A) at (0,0) {};\n\\coordinate (P) at (A.out);')).toBe('2:19-26');
	});

	it('joins a wire through a pin with a dot on it', () => {
		const body = '\\draw (0,0) node[not port] (A) {};\n\\draw (0.7,2) to[R] (0.7,1) -- (0.7,-1) to[R] (0.7,-2);\n\\node[circ] at (A.out) {};';
		expect(nets(body)).toEqual([['R1.in'], ['R1.out', 'R2.in', 'U1.out1'], ['R2.out'], ['U1.in1']]);
	});

	it('reports a point that failed once, and nothing about the gate placed there', () => {
		expect(found('\\draw (Q) node[not port] (A) {};\n\\draw (A.out) to[R] (3,0);\n\\draw (A.in) -- (0,2);')).toEqual([`2:7-10 ${missing('Q')}`]);
	});

	it('refuses pins beyond the largest exact coordinate', () => {
		const max = '90071992547409.91', overflow = 'limit The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.';
		expect(found(`\\node[not port] (A) at (${max},0) {};\n\\draw (A.out) -- (0,0);`)).toEqual([`2:24-${24 + max.length + 4} ${overflow}`]);
		expect(found(`\\draw (0,-${max}) node[not port, rotate=90] {};`)).toEqual([`2:7-${7 + max.length + 5} ${overflow}`]);
		expect(converted(`\\node[not port, anchor=out] at (${max},0) {};`)).toBe('not:U1 at (150, 80) #blue\n');
	});

	it.each([
		['two gates', '\\node[not port] at (0,0) {};\n\\node[not port] at (0.95,0.4) {};', '3:1-6', '0.01 TikZ units horizontally'],
		['two gates turned up', '\\node[not port, rotate=90] at (0,0) {};\n\\node[not port, rotate=90] at (0.4,0.95) {};', '3:1-6', '0.01 TikZ units vertically'],
		['a gate and a part', '\\node[not port] at (0,0) {};\n\\draw (0.47,0.4) to[R] (1.31,0.4);', '3:18-23', '0.01 TikZ units horizontally'],
		['a gate and a ground, which is the one that cannot move', '\\node[not port, rotate=90] at (0,0) {};\n\\draw (0,2.1) node[ground]{};', '3:15-19', '0.06 TikZ units vertically']
	])('is refused where core draws it over another part, up to 0.96 units away: %s', (_, body, at, by) => {
		expect(found(body)).toEqual([`${at} geometry schemd draws this over what is at line 2, column 1: they overlap by ${by}; move the two at least that much further apart.`]);
	});

	it.each(['\\node[not port] at (0.96,0.4) {};', '\\draw (0.48,0.4) to[R] (1.32,0.4);'])('fits beside another part at that distance: %s', (beside) => {
		expect(converted(`\\node[not port] at (0,0) {};\n${beside}`)).toContain('not:U1');
	});

	it('says so once when its text is left open, and reads the next statement', () => {
		const open = (column: number) => `2:${column}-${column + 1} syntax Expected }; correct the statement before converting it.`;
		expect(found('\\node[not port] at (0,0) {A\n\\draw (0,0) to[R] (2,0);')).toEqual([open(27)]);
		expect(found('\\draw (0,0) node[not port] {$A\n\\node[circ, x] at (0,0) {};')).toEqual([open(29), `3:13-14 ${node('Node option x')}`]);
	});

	it('ends a list or a point left open before it', () => {
		for (const [body, expected] of [['\\draw (0,0) to[R', 'a closing ] with balanced braces and math delimiters'], ['\\draw (0,0', ')']] as const) {
			expect(found(`${body}\n\\node[circ, x] at (0,0) {};`)).toEqual([`3:1-6 syntax Expected ${expected}; correct the statement before converting it.`, `3:13-14 ${node('Node option x')}`]);
		}
	});

	// Read back from tectonic with CircuiTikZ 1.8.7: a blank line is skipped after \draw, between the parts of a path and before the ;.
	// Everywhere else TikZ stops, but for the text of a node (R-4.1.3).
	it.each([
		[['\\node', '[', 'not port', ',', 'anchor', '=', 'in', ']', '(', 'A', ')', 'at', '(', '1', ',', '0', ')', '{', '$', 'X', '$', '}', ';'], [';']],
		[['\\draw', '(', '0', ',', '0', ')', 'node', '[', 'not port', ',', 'rotate', '=', '90', ']', '(', 'A', ')', '{', 'X', '}', '(', 'A.in', ')', 'to', '[', 'R', ',', 'l', '=', 'Y', ']', '++', '(', '0', ',', '-', '2', ')', ';'],
			['(', 'node', 'to', ';']],
		[['\\draw', '[', 'thin', ']', '(', '0', ',', '0', ')', 'coordinate', '(', 'B', ')', 'to', '[', 'R', ']', '(', '2', ',', '0', ')', '--', '+', '(', '0', ',', '2', ')', 'node', '[', 'ground', ']', '{', '}', ';'],
			['[', '(', 'coordinate', 'to', '--', 'node', ';']],
		[['\\coordinate', '(', 'A', ')', 'at', '(', '1', ',', '0', ')', ';'], [';']]
	])('skips a blank line where TikZ does and is a syntax error at it anywhere else: %s', (parts, skipped) => {
		const read = (body: string) => found(`${body}\n\\draw (9,9) to[R] (11,9);`), messages = (body: string) => read(body).map((one) => one.replace(/^\S+ /, '')), whole = messages(parts.join(' ')), places: string[] = [];
		for (let i = 1; i < parts.length; i += 1) {
			const body = `${parts.slice(0, i).join(' ')}\n\n${parts.slice(i).join(' ')}`, errors = read(body).filter((one) => !one.includes('warning'));
			if (errors.length === 0) { places.push(parts[i]!); expect(messages(body), body).toEqual(whole); }
			else expect(errors, body).toEqual([expect.stringMatching(/^3:1-1 syntax Expected .+; correct the statement before converting it\.$/)]);
		}
		expect([...new Set(places)].sort()).toEqual([...skipped].sort());
	});

	it('counts against the components ceiling, as a ground does', () => {
		const gates = (n: number) => Array.from({ length: n }, (_, i) => `\\node[not port] at (${2 * i},0) {};`).join('\n');
		expect(graphOf(wrap(gates(LIMITS.components))).diagnostics).toEqual([]);
		// One terminal, however many nodes draw it, and a dot is no part.
		const poles = '\n\\node[ocirc] at (0,9) {};\n\\node[ocirc] at (0,9) {};\n\\node[circ] at (0,9) {};';
		expect(graphOf(wrap(gates(LIMITS.components - 1) + poles)).diagnostics.map((d) => d.message)).toEqual([ignored('circ').replace('warning ', '')]);
		expect(found(gates(LIMITS.components + 1))).toEqual(['514:1-6 limit The components limit is 512; split the circuit across several documents.']);
	});
});
