import { buildNetlist, compileSchematic, diagnoseSchematic } from '@schemd/core';
import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { Diagnostics } from '../src/diagnostics.js';
import { emit } from '../src/emitter.js';
import type { Emission } from '../src/emitter.js';
import { connectivityDifference, connectivityOf } from '../src/topology.js';
import { verify } from '../src/verify.js';
import { accepted, graphOf, randomCircuit, wrap } from './support.js';

/**
 * The oracle (R-6): before `convertCircuitikz` answers `ok`, `@schemd/core` must accept the emitted
 * document and build from it the nets the TeX describes.
 *
 * Core also refuses documents that are correct but too crowded for its symbols. The five refusals a
 * circuit the graph accepts can reach are the author's to fix, and each becomes a `geometry` error at
 * the TeX (R-6.5). Anything else core says, a throw, and any difference in the nets, is `internal`.
 */

const ISSUE = '\\draw (0,0) to[battery1] (0,2)\n  to[R=100] (2,2)\n  to[R=200] (4,2)\n  -- (4,0) -- (0,0);';
const refused = { ok: false, source: undefined, fence: undefined, sourceMap: [] };
/** How many random circuits the R-3.3 test converts, and what becomes of them. */
const SEEDS = 1000;
const SEEN = { ok: 107, crowded: 2, refusedByTheGraph: 891 };
const geometry = (message: string, line: number, column: number, endColumn: number) => ({ code: 'geometry', severity: 'error', message, line, column, endColumn });

/** The three messages a refusal of core's becomes. `other` is where the second thing core names was drawn. */
const SHEET = { code: 'limit', severity: 'error', message: 'The sheet size limit is 10485.76; draw the circuit and its labels within that many TikZ units across and down.', line: 1, column: 1, endColumn: 7 };
/** A label of 34 letters, digits and spaces. */
const LONG = 'electrolytic capacitor 470 uF 25 V';
const over = (by: number, axis: string, other: string) => `schemd draws this over what is at ${other}: they overlap by ${by} TikZ units ${axis}; move the two at least that much further apart.`;
const room = (other: string) => `schemd has no room to route the wires around this and what is at ${other}; move the two further apart, lengthen the segments next to them, or shorten a long label beside them.`;

/** A battery and two resistors in a ring, with a capacitor hanging from a junction n units along the second branch. */
const tap = (n: number) => `\\draw (0,0) to[battery1] (0,${2 * n}) -- (2,${2 * n}) to[R] (2,${n}) to[R] (2,0) -- (0,0);\n\\draw (2,${n}) -- (3,${n}) to[C] (3,0) -- (2,0);`;

describe('an ok result (R-3.3, R-6.3)', () => {
	it('converts the example of the issue', () => {
		const result = convertCircuitikz(wrap(ISSUE));
		expect(result.source).toBe(
			'source:B1 at (80, 180) #blue [type=battery orientation=down]\n' +
			'resistor:R1 "100" at (180, 80) #amber\n' +
			'resistor:R2 "200" at (380, 80) #amber\n' +
			'\n' +
			'B1.negative -> R1.in #blue [ortho]\n' +
			'R1.out -> R2.in #amber [ortho]\n' +
			'R2.out -> B1.positive #amber [ortho]\n');
		expect(result.fence).toEqual({ bounds: 'auto', title: 'Converted CircuiTikZ circuit' });
		// The parts are at their to[...], on lines 2 to 4 of the TeX.
		expect(result.sourceMap.slice(0, 3)).toEqual([
			{ schemdLine: 1, line: 2, column: 13, endColumn: 25 },
			{ schemdLine: 2, line: 3, column: 3, endColumn: 12 },
			{ schemdLine: 3, line: 4, column: 3, endColumn: 12 }
		]);
		expect(result).toEqual({ ok: true, ...emit(accepted(ISSUE), 'Converted CircuiTikZ circuit'), diagnostics: [] });
	});

	it('writes the title it is given on the fence', () => {
		expect(convertCircuitikz(wrap(ISSUE), { title: 'Series circuit' }).fence).toEqual({ bounds: 'auto', title: 'Series circuit' });
	});

	it('forwards the labels option to fence.labels and converts side-positioned labels in strict mode', () => {
		expect(convertCircuitikz(wrap(ISSUE), { labels: 'both' }).fence).toEqual({ bounds: 'auto', title: 'Converted CircuiTikZ circuit' });
		for (const labels of ['value', 'id', 'none'] as const) {
			const result = convertCircuitikz(wrap(ISSUE), { labels });
			expect(result.ok).toBe(true);
			expect(result.fence).toEqual({ bounds: 'auto', title: 'Converted CircuiTikZ circuit', labels });
		}
		const placed = convertCircuitikz(wrap('\\draw (0,0) to[R,l^=$R_1$] (2,0) to[C,a=$C_1$] (2,-2) to[L,l_=$L_1$] (0,-2) to[battery1,a^=$V_1$] (0,0);'), { strict: true, labels: 'value' });
		expect(placed.ok).toBe(true);
		expect(placed.diagnostics).toEqual([]);
		expect(placed.fence).toEqual({ bounds: 'auto', title: 'Converted CircuiTikZ circuit', labels: 'value' });
		expect(placed.source).toContain('resistor:R1 "R_1" at (180, 80) #amber [label-pos=top]');
		expect(placed.source).toContain('capacitor:C1 "C_1" at (280, 180) #cyan [orientation=down label-pos=left]');
		expect(placed.source).toContain('inductor:L1 "L_1" at (180, 280) #purple [orientation=left label-pos=top]');
		expect(placed.source).toContain('source:B1 "V_1" at (80, 180) #blue [type=battery orientation=down label-pos=left]');
	});

	it.each([
		['one part and nothing else', '\\draw (0,0) to[R] (2,0);', 'resistor:R1 at (180, 80) #amber\n'],
		['a chain open at both ends', '\\draw (0,0) to[R] (2,0) to[C] (4,0);', 'resistor:R1 at (180, 80) #amber\ncapacitor:C1 at (380, 80) #cyan\n\nR1.out -> C1.in #amber [ortho]\n'],
		['two circuits that do not touch', '\\draw (0,0) to[R] (2,0);\n\\draw (0,2) to[C] (2,2);', 'resistor:R1 at (180, 280) #amber\ncapacitor:C1 at (180, 80) #cyan\n']
	])('converts %s, whose open terminals are nets of their own (R-6.2)', (_, body, source) => {
		expect(convertCircuitikz(wrap(body))).toMatchObject({ ok: true, source, diagnostics: [] });
	});

	it('keeps a presentation warning beside the document (R-3.4)', () => {
		const result = convertCircuitikz(wrap('\\draw[thick] (0,0) to[R] (2,0);'));
		expect(result).toMatchObject({ ok: true, source: 'resistor:R1 at (180, 80) #amber\n' });
		expect(result.diagnostics).toEqual([{ code: 'unsupported', severity: 'warning', message: 'Presentation option thick was ignored; schemd draws its own style.', line: 2, column: 7, endColumn: 12 }]);
	});

	it('converts a path of as many parts as the component ceiling allows (R-2.5.3)', () => {
		const result = convertCircuitikz(wrap(`\\draw (0,0)${Array.from({ length: 512 }, (_, i) => ` to[R] (${(1.2 * (i + 1)).toFixed(2)},0)`).join('')};`));
		expect(result.ok).toBe(true);
		expect(result.source!.split('\n').filter((line) => line.includes(' -> '))).toHaveLength(511);
	});

	it('answers ok only with a document core accepts and wires as the TeX does, on random circuits', () => {
		const seen = { ok: 0, crowded: 0, refusedByTheGraph: 0 };
		for (let seed = 1; seed <= SEEDS; seed += 1) {
			const source = wrap(randomCircuit(seed).body), result = convertCircuitikz(source);
			expect(result.diagnostics.map((d) => d.code), source).not.toContain('internal');
			if (!result.ok) {
				expect(result, source).toMatchObject(refused);
				// A circuit the graph accepts is refused only for lack of room, and that is one geometry error.
				if (result.diagnostics.every((d) => /^schemd /.test(d.message))) {
					expect(result.diagnostics, source).toHaveLength(1);
					seen.crowded += 1;
				} else seen.refusedByTheGraph += 1;
				continue;
			}
			seen.ok += 1;
			const { circuit } = graphOf(source);
			expect(result, source).toEqual({ ok: true, ...emit(circuit!, 'Converted CircuiTikZ circuit'), diagnostics: [] });
			expect(diagnoseSchematic(result.source!, result.fence!), source).toEqual([]);
			const compiled = compileSchematic(result.source!, result.fence!);
			expect(connectivityDifference(circuit!.expected, connectivityOf(buildNetlist(compiled.document))), source).toBeUndefined();
		}
		// Pinned, so that the loop cannot pass by converting nothing.
		expect(seen).toEqual(SEEN);
	});
});

describe('a wire drawn where a ground hangs (R-5.2.1, R-5.3.2)', () => {
	// The TeX wire is contracted into a connection, which core routes around the ground; the oracle checks the nets.
	it.each([
		['straight down from the ground\'s point', '\\draw (0,2) to[R] (0,0) node[ground]{} -- (0,-2) to[C] (2,-2);'],
		['down past the whole ground', '\\draw (0,0) to[R] (2,0) node[ground]{} -- (2,-3);\n\\draw (2,-3) to[C] (4,-3);'],
		['down to a part beside it', '\\draw (0,0) to[R] (2,0) node[ground]{} -- (2,-1) to[C] (4,-1);']
	])('converts a wire %s, as a connection from the junction core routes', (_, body) => {
		const result = convertCircuitikz(wrap(body));
		expect(result.diagnostics).toEqual([]);
		expect(result.source!.split('\n').filter((line) => line.includes(' -> '))).toEqual(['R1.out -> J1.node #amber [ortho]', 'J1.node -> G1.in #slate [ortho]', 'J1.node -> C1.in #slate [ortho]']);
	});
});

describe('a circuit core has no room for (R-6.5)', () => {
	const A40 = 'a'.repeat(40);
	it.each([
		// C1 overlaps R1 by 10 units horizontally
		['two parts 1 unit long that meet at a corner', '\\draw (0,0) to[R] (1,0) to[C] (1,1);', geometry(over(0.1, 'horizontally', 'line 2, column 13'), 2, 25, 30)],
		// C1 overlaps R1 by 1 unit horizontally: core writes "unit", not "units"
		['two parts 1.18 units long that meet at a corner', '\\draw (0,0) to[R] (1.18,0) to[C] (1.18,1.18);', geometry(over(0.01, 'horizontally', 'line 2, column 13'), 2, 28, 33)],
		// C1 overlaps R1 by 36 units horizontally
		['two parts drawn across each other', '\\draw (0,0) to[R] (2,0);\n\\draw (1,-1) to[C] (1,1);', geometry(over(0.36, 'horizontally', 'line 2, column 13'), 3, 14, 19)],
		// R2 overlaps R1 by 1 unit horizontally: their midpoints are 0.83 units apart, the furthest two parts that overlap can be
		['two parts in a row that overlap by a hundredth', '\\draw (0,0) to[R] (0.84,0);\n\\draw (0.83,0.2) to[R] (1.67,0.2);', geometry(over(0.01, 'horizontally', 'line 2, column 13'), 3, 18, 23)],
		// At large offsets the raw doubled midpoints would round their distance from 167 to 168.
		['a half-unit midpoint near the safe integer limit', '\\draw (90071992547407.90,0) to[R] ++(0.84,0);\n\\draw (90071992547408.73,0.2) to[R] ++(0.85,0);', geometry(over(0.01, 'horizontally', 'line 2, column 29'), 3, 31, 36)],
		// R2 overlaps R1 by 1 unit vertically, 0.83 units apart the other way
		['two parts in a column that overlap by a hundredth', '\\draw (0,0) to[R] (0,0.84);\n\\draw (0.2,0.83) to[R] (0.2,1.67);', geometry(over(0.01, 'vertically', 'line 2, column 13'), 3, 18, 23)],
		// J1 overlaps R1 by 2 units vertically: the junction is the thing underlined, at the first coordinate written at its point
		['a junction 0.9 units along a branch', tap(0.9), geometry(over(0.02, 'vertically', 'line 2, column 45'), 2, 51, 58)],
		// R1.out sits against J1
		['a junction 1 unit along a branch', tap(1), geometry(room('line 2, column 47'), 2, 41, 46)],
		// R1.out sits against C1
		['two parts 0.84 units long end to end', '\\draw (0,0) to[R] (0,0.84) to[C] (0,1.68);', geometry(room('line 2, column 28'), 2, 13, 18)],
		// No orthogonal route from R1.out to C1.in
		['a part 1.2 units long that turns into one 0.84 units long', '\\draw (0,0) to[R] (1.2,0) to[C] (1.2,-0.84);', geometry(room('line 2, column 27'), 2, 13, 18)],
		// R1.out sits against L1.in, which nothing is wired to: the wire leaving R1 is 0.12 units long, and L1 starts where it ends
		['an unwired terminal 0.04 units from a wired one', '\\draw (0,0) to[R] (1,0) -- (1,2) to[C] (3,2);\n\\draw (1.04,0) to[L] (1.88,0);', geometry(room('line 3, column 16'), 2, 13, 18)],
		// R1.in and C1.out sit too close to route apart as separate nets
		['two terminals of different nets that nearly touch', '\\draw (0,0.9) to[R,invert] (0,1.8) -- (2,1.8) to[R] (2,3);\n\\draw (1,2) to[C] (0,2) to[R] (-1.2,2);', geometry(room('line 3, column 13'), 2, 15, 27)],
		// C1 overlaps G1 by 58 units vertically: a ground hangs 1.68 units below its point, and C1 runs down from it.
		// Core names C1 first; the error is at the ground's node, which is what has no room (#34)
		['a part drawn down from a ground', '\\draw (0,2) to[R] (0,0) node[ground]{} to[C] (0,-2);', geometry(over(0.58, 'vertically', 'line 2, column 40'), 2, 25, 29)],
		// G2 overlaps G1 by 44 units horizontally: two grounds at one point hang in the same place, and neither is moved
		['two grounds at one point', '\\draw (0,0) to[R] (2,0) node[ground]{} node[ground]{};', geometry(over(0.44, 'horizontally', 'line 2, column 25'), 2, 40, 44)],
		// G1 overlaps G2 by 34 units vertically: a ground 0.5 units above another
		['a ground just above another', '\\draw (0,0) to[R] (2,0) node[ground]{};\n\\draw (2,0.5) node[ground]{};', geometry(over(0.34, 'vertically', 'line 3, column 15'), 2, 25, 29)],
		// J1 overlaps R1 by 5 units horizontally: a ground between two parts 0.84 units long gives them a junction
		['a ground between two parts 0.84 units long', '\\draw (0,0) to[R] (0.84,0) node[ground]{} to[C] (1.68,0);', geometry(over(0.05, 'horizontally', 'line 2, column 13'), 2, 19, 27)]
	])('refuses %s with one geometry error at the TeX', (_, body, diagnostic) => {
		expect(convertCircuitikz(wrap(body))).toEqual({ ...refused, diagnostics: [diagnostic] });
	});

	// 10484.16 units is the widest drawing the graph accepts (R-2.5.3), and a sheet may measure 10485.76: 1.6 units more.
	// A part at each end reaches past the drawing, by 0.42 units with no label and further with one. The counts are
	// core's: the last label it draws and the first it refuses.
	const wide = (first: string, last: string) => `\\draw (0,0) to[C${first}] (0,2) -- (10484.16,2)\n  to[C${last}] (10484.16,0);`;
	const a = (n: number) => `=${'a'.repeat(n)}`;
	it.each([
		// The drawing spans 1048652x182, which is more than the 1,048,576 units a sheet may measure on a side
		['a long label at each end', wide(`=${LONG}`, `=${LONG}`)],
		// The drawing spans 1048580x182
		['a label of 16 letters at each end', wide(a(16), a(16))],
		// The drawing spans 1048577x182: one schemd unit too many
		['a label of 27 letters at one end', wide(a(27), '')],
		['a label of 27 letters at the other end', wide('', a(27))]
	])('refuses a circuit as wide as the canvas with %s, with one limit error at the environment', (_, body) => {
		expect(convertCircuitikz(wrap(body))).toEqual({ ...refused, diagnostics: [SHEET] });
	});

	it.each([
		['no label', wide('', '')],
		['a long label at one end', wide(`=${LONG}`, '')],
		['a label of 15 letters at each end', wide(a(15), a(15))],
		['a label of 26 letters at one end', wide(a(26), '')],
		// One unit less across, and the label that was one schemd unit too many fits.
		['a label of 27 letters at one end, a hundredth narrower', wide(a(27), '').replaceAll('10484.16', '10484.15')]
	])('converts a circuit as wide as the canvas with %s', (_, body) => {
		expect(convertCircuitikz(wrap(body))).toMatchObject({ ok: true, diagnostics: [] });
	});

	it('says in full what to change, for each of the three messages (R-7.1.3)', () => {
		expect(convertCircuitikz(wrap(wide(`=${LONG}`, `=${LONG}`))).diagnostics[0]?.message)
			.toBe('The sheet size limit is 10485.76; draw the circuit and its labels within that many TikZ units across and down.');
		expect(convertCircuitikz(wrap('\\draw (0,0) to[R] (1,0) to[C] (1,1);')).diagnostics[0]?.message)
			.toBe('schemd draws this over what is at line 2, column 13: they overlap by 0.1 TikZ units horizontally; move the two at least that much further apart.');
		expect(convertCircuitikz(wrap(tap(1))).diagnostics[0]?.message)
			.toBe('schemd has no room to route the wires around this and what is at line 2, column 47; move the two further apart, lengthen the segments next to them, or shorten a long label beside them.');
	});

	it.each([
		['two parts 1.19 units long that meet at a corner', '\\draw (0,0) to[R] (1.19,0) to[C] (1.19,1.19);'],
		['a junction 1.28 units along a branch', tap(1.28)],
		['two parts 0.85 units long end to end', '\\draw (0,0) to[R] (0,0.85) to[C] (0,1.7);'],
		['an unwired terminal 0.05 units from a wired one', '\\draw (0,0) to[R] (1,0) -- (1,2) to[C] (3,2);\n\\draw (1.05,0) to[L] (1.89,0);'],
	])('converts %s, the first size core draws', (_, body) => {
		expect(convertCircuitikz(wrap(body))).toMatchObject({ ok: true, diagnostics: [] });
	});

	// A fence that stated the drawing's size left 80 units around it, and core refused a label that reached further.
	// The sheet is now core's to measure, so a label is drawn at any length.
	it.each([
		['a label wider than the whole drawing', `\\draw (0,0) to[R=${A40}] (0,2);`],
		['a long label on the right edge', `\\draw (0,0) to[C] (2,0) to[R=${A40}] (2,2);`],
		['a long label on the left edge', `\\draw (0,0) to[R=${A40}] (0,2) to[C] (2,2);`],
		['a long label on a horizontal part', `\\draw (0,0) to[R=${'a'.repeat(60)}] (2,0);`],
		['a label of 23 letters, one more than the margin held', `\\draw (0,0) to[R=${'a'.repeat(23)}] (0,2);`],
		['a label of 500 letters', `\\draw (0,0) to[R=${'a'.repeat(500)}] (0,2);`],
		['a long label on every part of the issue example', ISSUE.replace('battery1', `battery1=${A40}`).replace('R=100', `R=${A40}`).replace('R=200', `R=${A40}`)]
	])('converts %s', (_, body) => {
		expect(convertCircuitikz(wrap(body))).toMatchObject({ ok: true, diagnostics: [], fence: { bounds: 'auto' } });
	});

	it('keeps a presentation warning beside the refusal (R-3.4)', () => {
		expect(convertCircuitikz(wrap('\\draw[thick] (0,0) to[R] (1,0) to[C] (1,1);'))).toEqual({ ...refused, diagnostics: [
			{ code: 'unsupported', severity: 'warning', message: 'Presentation option thick was ignored; schemd draws its own style.', line: 2, column: 7, endColumn: 12 },
			geometry(over(0.1, 'horizontally', 'line 2, column 20'), 2, 32, 37)
		] });
	});

	it('keeps the refusal beside a warning that strict makes an error (R-3.4, R-5.4.2)', () => {
		const input = wrap('\\draw[thick] (0,0) to[R] (1,0) to[C] (1,1);');
		expect(convertCircuitikz(input, { strict: true })).toEqual({ ...refused, diagnostics: convertCircuitikz(input).diagnostics.map((d) => ({ ...d, severity: 'error' })) });
		expect(convertCircuitikz(input, { strict: true }).diagnostics.map((d) => d.code)).toEqual(['unsupported', 'geometry']);
	});

	// A label is drawn at any length, but one long enough lies across the way of a wire: core's "No orthogonal route".
	// 126 letters are the most core routes this wire past, and the parts are as far apart as the author likes.
	const under = (n: number, height = 2) => `\\draw (0,0) to[R] (2,0) -- (2,${height})\n  to[R=${'a'.repeat(n)}] (0,${height});`;
	it('refuses a wire that a long label leaves no way for, and says the label may be why', () => {
		expect(convertCircuitikz(wrap(under(126)))).toMatchObject({ ok: true, diagnostics: [] });
		for (const body of [under(127), under(127, 50)]) expect(convertCircuitikz(wrap(body))).toEqual({ ...refused, diagnostics: [geometry(room('line 3, column 3'), 2, 13, 18)] });
	});

	it('reports the one refusal core finds first', () => {
		// Two corners that are too tight, ten units apart. Core stops at the first.
		expect(convertCircuitikz(wrap('\\draw (0,0) to[R] (1,0) to[C] (1,1);\n\\draw (10,0) to[R] (11,0) to[C] (11,1);')).diagnostics).toEqual([geometry(over(0.1, 'horizontally', 'line 2, column 13'), 2, 25, 30)]);
		// A corner that is too tight, and a part with no room beside a junction, which is what core says of the second alone.
		expect(convertCircuitikz(wrap(`\\draw (10,0) to[R] (11,0) to[C] (11,1);\n${tap(1)}`)).diagnostics).toEqual([geometry(over(0.1, 'horizontally', 'line 2, column 14'), 2, 27, 32)]);
		// The label is long as well, which is no longer anything to report.
		expect(convertCircuitikz(wrap(`\\draw (0,0) to[R=${A40}] (0,1) to[C] (1,1);`)).diagnostics).toEqual([geometry(over(0.1, 'horizontally', 'line 2, column 13'), 2, 66, 71)]);
	});
});

describe('an internal diagnostic (R-6.3, R-6.4)', () => {
	const BEGIN = { start: 0, end: 6, line: 1, column: 1, endColumn: 7 };
	const CHAIN = '\\draw (0,0) to[R] (2,0) to[C] (4,0);';
	const CORNER = '\\draw (0,0) to[R] (1,0) to[C] (1,1);';
	const A40 = 'a'.repeat(40);
	const internal = (detail: string) => [{ code: 'internal', severity: 'error', message: `Converter bug, not a problem in the TeX: ${detail} Please report it with this input.`, line: 1, column: 1, endColumn: 7 }];

	/** What the oracle reports for a circuit when its emission is changed the way an emitter bug would change it. */
	function verdict(body: string, corrupt: (output: Emission) => unknown = (output) => output) {
		const circuit = accepted(body), d = new Diagnostics(false);
		verify(circuit, corrupt(emit(circuit, 'T')) as Emission, d, BEGIN);
		return d.items;
	}
	const text = (change: (source: string) => string) => (output: Emission) => ({ ...output, source: change(output.source) });
	const sized = (width: number, height: number) => (output: Emission) => ({ ...output, fence: { ...output.fence, bounds: { width, height } } });
	/** What core throws when it is asked to compile a document, so that these tests do not pin wording that is core's to change. */
	const said = (body: string, corrupt: (output: Emission) => unknown) => {
		const { source, fence } = corrupt(emit(accepted(body), 'T')) as Emission;
		try {
			compileSchematic(source, fence);
		} catch (error) {
			return String(error);
		}
		return 'core compiled it';
	};
	/** Core throws its words behind the name of its error and, when it has one, the line of the document. */
	const THROWN = /^SchematicSyntaxError: (?:Line \d+: )?/;

	it('is not given to an emission left as the emitter wrote it', () => {
		for (const body of [ISSUE, CHAIN, tap(1.28)]) expect(verdict(body)).toEqual([]);
	});

	it('says in full what differs, where, and what to do (R-7.1.3)', () => {
		expect(verdict(ISSUE, text((s) => s.replace('B1.negative -> R1.in', 'B1.positive -> R1.in').replace('R2.out -> B1.positive', 'R2.out -> B1.negative')))).toEqual([{
			code: 'internal', severity: 'error', line: 1, column: 1, endColumn: 7,
			message: 'Converter bug, not a problem in the TeX: B1.negative should be on the net {B1.negative, R1.in}, but is on {B1.negative, R2.out}. Please report it with this input.'
		}]);
	});

	it.each([
		['a terminal swapped on one part', ISSUE, (s: string) => s.replace('R1.out -> R2.in', 'R1.in -> R2.in'), 'B1.negative should be on the net {B1.negative, R1.in}, but is on {B1.negative, R1.in, R2.in}.'],
		['a connection left out', ISSUE, (s: string) => s.replace('R2.out -> B1.positive #amber [ortho]\n', ''), 'B1.positive should be on the net {B1.positive, R2.out}, but is on {B1.positive}.'],
		['a connection the TeX never made', CHAIN, (s: string) => `${s}C1.out -> R1.in #cyan [ortho]\n`, 'C1.out should be on the net {C1.out}, but is on {C1.out, R1.in}.'],
		['an extra part wired onto each existing net', '\\draw (0,0) to[R] (2,0);', (s: string) => `${s}resistor:Z1 at (180, 280) #amber\n\nR1.in -> Z1.in #amber [ortho]\nR1.out -> Z1.out #amber [ortho]\n`, 'R1.in should be on the net {R1.in}, but is on {R1.in, Z1.in}.']
	])('is given for %s, with the difference in the nets', (_, body, change, difference) => {
		expect(verdict(body, text(change))).toEqual(internal(difference));
	});

	it.each([
		['a port that does not exist', ISSUE, text((s) => s.replace('R1.in', 'R1.input')), /^Port R1\.input/],
		['two ports that do not exist', ISSUE, text((s) => s.replace('R1.in', 'R1.input').replace('R2.in', 'R2.input')), /^Port R1\.input/],
		['a part that is not declared', ISSUE, text((s) => s.replace('R2.out ->', 'R3.out ->')), /R3/],
		['a part declared twice', ISSUE, text((s) => s.replace('resistor:R2', 'resistor:R1')), /R1/],
		['a line that is not schemd', ISSUE, text((s) => `${s}nonsense\n`), /./],
		['an empty document', ISSUE, text(() => ''), /./],
		// Core 1.11 rounds these two label extents one unit wider than 1.10. The full diagnostic must match the installed core.
		// A fence that states a size, which the emitter does not write. Core's words for a label that reaches past it are
		// no refusal the converter knows: with the sheet left for core to measure, only a converter bug can bring them.
		['a fence that states the size of the drawing, and a long label', `\\draw (0,0) to[R=${A40}] (0,2);`, sized(160, 360), /^R1 geometry exceeds the declared 160x360 bounds: extends 5[89] left of x=0/],
		['a fence that states the size of the drawing, and a label one letter too long', `\\draw (0,0) to[R=${'a'.repeat(23)}] (0,2);`, sized(160, 360), /^R1 geometry exceeds the declared 160x360 bounds: extends [12] left of x=0/],
		['a fence that states a size smaller than the drawing', ISSUE, sized(400, 200), /^B1 geometry exceeds the declared 400x200/],
		['a fence that states a size, and a coordinate above it', ISSUE, (output: Emission) => sized(560, 360)(text((s) => s.replace('at (180, 80)', 'at (180, -80)'))(output)), /^R1 is outside the declared/],
		['a fence that states a size, and a part in its top margin', ISSUE, (output: Emission) => sized(560, 360)(text((s) => s.replace('at (180, 80)', 'at (180, 10)'))(output)), /^R1 geometry exceeds the declared .* above y=0/],
		// Core's words are the ones it uses for two crowded parts, but it names a part the emitter was never asked for.
		['a part under another name', CORNER, text((s) => s.replaceAll('R1', 'R9')), /^C1 overlaps R9 by 10 units/],
		// Core's words for a wire with no room, about a junction and then a part the emitter was never asked for.
		['a junction under another name', tap(1), text((s) => s.replaceAll('J1', 'J9')), /^R1\.out sits against J9: the wire leaving it/],
		['a part beside a junction under another name', tap(1), text((s) => s.replaceAll('R1', 'R9')), /^R9\.out sits against J1: the wire leaving it/],
		// The same words again, for parts the TeX draws 2 units apart: across, then down.
		['a part moved onto the one beside it', ISSUE, text((s) => s.replace('at (380, 80)', 'at (200, 80)')), /^R2 overlaps R1 by/],
		['a part moved onto the one below it', '\\draw (0,0) to[R] (0,2) to[C] (0,4);', text((s) => s.replace('at (80, 380)', 'at (80, 200)')), /^R1 overlaps C1 by|^C1 overlaps R1 by/],
		// 0.84 units apart in the TeX, where two parts cannot overlap: the emission moves one a hundredth towards the other.
		['a part moved a hundredth onto the one it touches', '\\draw (0,0) to[R] (0.84,0) to[C] (1.68,0);', text((s) => s.replace('at (206, 80)', 'at (205, 80)')), /^C1 overlaps R1 by 1 unit horizontally/],
		['a part moved a hundredth onto the one above it', '\\draw (0,0) to[R] (0,0.84) to[C] (0,1.68);', text((s) => s.replace('at (80, 122)', 'at (80, 123)')), /^R1 overlaps C1 by 1 unit vertically|^C1 overlaps R1 by 1 unit vertically/],
		['a junction moved onto a part', tap(1.28), text((s) => s.replace(/junction:J1 at \(\d+, \d+\)/, 'junction:J1 at (80, 208)')), /^J1 overlaps B1 by|^B1 overlaps J1 by/],
		// A refusal of the routing family that is none of the three the converter knows.
		['a straight line drawn through a part', '\\draw (0,0) to[R] (2,0) to[C] (4,0) to[L] (6,0);', text((s) => `${s}R1.in -> L1.out #amber [line]\n`), /^Line route intersects/]
	])('is given for %s, with what core said', (_, body, corrupt, shape) => {
		// The row is about these words of core's and no others.
		const thrown = said(body, corrupt);
		expect(thrown).toMatch(THROWN);
		expect(thrown.replace(THROWN, '')).toMatch(shape);
		expect(verdict(body, corrupt)).toEqual(internal(thrown));
	});

	it('is given with the name of core\'s error and the line of the document, as core throws them', () => {
		expect(verdict(ISSUE, text((s) => s.replace('R1.in', 'R1.input')))).toEqual(internal('SchematicSyntaxError: Line 5: Port R1.input is invalid for resistor.'));
		expect(verdict(ISSUE, text(() => ''))).toEqual(internal('SchematicSyntaxError: A schematic must declare at least one component.'));
	});

	it('is given when core throws something that is no refusal of a document, with what it threw', () => {
		expect(verdict(ISSUE, (output) => ({ ...output, source: 42 }))).toEqual(internal('SchematicSyntaxError: Schematic source must be a string.'));
		// A fence that is not there: core leaves it to the engine, which throws a TypeError. Which error, and its words, are core's to change.
		expect(verdict(ISSUE, (output) => ({ ...output, fence: undefined }))).toEqual([{
			code: 'internal', severity: 'error', line: 1, column: 1, endColumn: 7,
			message: expect.stringMatching(/^Converter bug, not a problem in the TeX: \w*Error: .+ Please report it with this input\.$/)
		}]);
	});
});
