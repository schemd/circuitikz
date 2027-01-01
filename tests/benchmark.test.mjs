import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Diagnostics } from '../src/diagnostics.ts';
import { convertCircuitikz } from '../src/index.ts';
import { scan } from '../src/lexer.ts';
import { buildReport, controlsOf, differencesOf, loadBenchmark, main, normalise, partsOf, scoreCase, splitOf, wilson } from '../scripts/benchmark.mjs';

/*
 * The compatibility benchmark (#48): how often a whole circuit found outside this repository survives conversion with
 * the connectivity a reviewer read on its CircuiTikZ render. These tests hold each rule the scorer applies, on small
 * cases run through the real converter and core, and that the committed baseline is the one it writes.
 */

const repository = fileURLToPath(new URL('..', import.meta.url));
const wrap = (body) => `\\begin{circuitikz}\n${body}\n\\end{circuitikz}\n`;
const LOOP = wrap('\\draw (0,0) to[battery1] (0,2) to[R] (2,2) -- (2,0) -- (0,0);');
const LOOP_NETS = [['B1.negative', 'R1.in'], ['R1.out', 'B1.positive']];
const meta = (overrides = {}) => ({
	source: 'test', licence: 'MIT', upstream: 'CircuiTikZ 1.8.7 (be9cedb)', family: 'passive', split: 'dev', reviewed: 'test', connectivity: LOOP_NETS, ...overrides
});
const benchCase = (id, input, overrides = {}) => {
	const m = meta(overrides);
	return { id, family: m.family, input, meta: { ...m, split: overrides.split ?? splitOf(input) } };
};

describe('the benchmark', () => {
	describe('the split', () => {
		it('ignores line endings and trailing blanks, so an editor never moves a case', () => {
			expect(normalise('a  \r\nb\t\n\n')).toBe('a\nb\n');
			expect(splitOf('\\draw (0,0) to[R] (2,0);\r\n')).toBe(splitOf('\\draw (0,0) to[R] (2,0);   \n\n'));
		});

		it('puts one case in five in the holdout, by the first 32 bits of the SHA-256', () => {
			const splits = Array.from({ length: 2000 }, (_, n) => splitOf(`case ${n}`));
			const holdout = splits.filter((split) => split === 'holdout').length;
			expect(holdout).toBeGreaterThan(330);
			expect(holdout).toBeLessThan(470);
			expect(new Set(splits)).toEqual(new Set(['dev', 'holdout']));
			// sha256 of "case 0\n" starts 58f8ea6c (1492708972, 3 mod 5) and of "case 1\n" 6b3f7a08 (1799322120, 0 mod 5).
			expect(splitOf('case 0')).toBe('dev');
			expect(splitOf('case 1')).toBe('holdout');
		});
	});

	describe('the Wilson interval', () => {
		it('is the 95% score interval, to four places', () => {
			expect(wilson(5, 10)).toEqual([0.2366, 0.7634]);
			expect(wilson(10, 10)).toEqual([0.7225, 1]);
			expect(wilson(0, 10)).toEqual([0, 0.2775]);
		});

		it('is absent with nothing to count', () => expect(wilson(0, 0)).toBeNull());
	});

	describe('the parts of a circuit', () => {
		const parts = (body, unmapped) => partsOf(wrap(body), unmapped);

		it('names each to[...] by its component, ignoring a label value and spaces', () => {
			expect(parts('\\draw (0,0) to[ V=12 V ] (0,2) to[R, l=$a,b$] (2,2) to[C] (2,0);')).toEqual(['to[V]', 'to[R]', 'to[C]']);
			expect(parts('\\draw (0,0) to[invert, D] (2,0) to[thR, l=x] (2,2);')).toEqual(['to[D]', 'to[thR]']);
			// TikZ allows a space before the bracket, and the manual writes it.
			expect(parts('\\draw (0,0) to [sV] (0,2) to\t[R] (2,2);')).toEqual(['to[sV]', 'to[R]']);
		});

		it('finds the component behind a style, a label or a pole key, known to the converter or not', () => {
			expect(parts('\\draw (0,0) to[color=red, thR] (2,0) to[*-*, pR] (4,0) to[l=$R_1$, thR] (6,0);')).toEqual(['to[thR]', 'to[pR]', 'to[thR]']);
			expect(parts('\\draw (0,0) to[color=red, R] (2,0) to[o-o, lamp] (4,0);')).toEqual(['to[R]', 'to[lamp]']);
		});

		it('reads several blanks inside a name as one, as TeX does', () => {
			expect(parts('\\node[or  port] (a) {}; \\node[and\n\t port] (b) {}; \\draw (0,0) to[voltage   source = 5 V] (2,0);')).toEqual(['node[or port]', 'node[and port]', 'to[voltage source]']);
		});

		it('joins a name that a comment splits, as TeX does', () => {
			expect(parts('\\draw (0,0) to[fu% note\n  se] (2,0) node[gro% [ , ]\nund]{};')).toEqual(['to[fuse]', 'node[ground]']);
			expect(parts('\\node[shape=op % note\n amp] {}; \\node[and% note\n port] {};')).toEqual(['node[op amp]']);
		});

		it.each(['\n', '\n\t', '% note\n', ' % note\r\n  '])('reads the first name of a list after %j', (gap) => {
			expect(parts(`\\draw (0,0) to[${gap}R] (2,0) node[${gap}ground${gap}]{};`)).toEqual(['to[R]', 'node[ground]']);
		});

		it('names a node[...] that gives its shape by the shape key, and no to[...]', () => {
			expect(parts('\\draw (0,0) node[red, shape=ground]{} to[R] (2,0) node[shape = op amp] (a) {} to[shape=C] (4,0) node[shape=circle]{};')).toEqual(['node[ground]', 'to[R]', 'node[op amp]']);
		});

		it('reads the value of the shape key as TeX does, several blanks as one and without the braces around it', () => {
			expect(parts('\\node[shape=or  port] {}; \\node[shape={op amp}, red] {}; \\node[shape={and\n\t port}] {};')).toEqual(['node[or port]', 'node[op amp]', 'node[and port]']);
		});

		// CircuiTikZ 1.8.7 draws an npn for each of these.
		it.each(['{npn}', '{{npn}}', '{{{npn}}}', '{ npn }', '{\n\tnpn\n}', '{ {npn} }', ' {npn} '])('reads shape=%j as npn', (value) => {
			expect(parts(`\\node[shape=${value}] {}; \\node[red, shape =${value}, blue] {};`)).toEqual(['node[npn]', 'node[npn]']);
		});

		it('names nothing in a to[...] that only bends a wire', () => {
			expect(parts('\\draw (0,0) to[out=60, in=120] (2,0) to[bend left] (4,0) to[] (6,0) to[R] (8,0);')).toEqual(['to[R]']);
			// A key of Object.prototype is no CircuiTikZ name.
			expect(parts('\\draw (0,0) to[constructor] (2,0) node[toString]{};')).toEqual([]);
		});

		it('skips what a % comment hides, but not after \\%', () => {
			expect(parts('% \\draw (0,0) to[V] (2,0) node[npn]{};\n\\draw (0,0) to[R] (2,0); % to[C]')).toEqual(['to[R]']);
			expect(parts('\\draw (0,0) to[R, l=50\\%] (2,0) to[C] (4,0);')).toEqual(['to[R]', 'to[C]']);
			expect(parts('\\draw (0,0) to[R] (2,0) \\\\% to[C] (4,0)\n;')).toEqual(['to[R]']);
			expect(parts('\\draw (0,0) to% the resistor\n[R, % its value\n l=x] (2,0);')).toEqual(['to[R]']);
		});

		it('stops at the end of a list that is never closed', () => {
			expect(partsOf('to[R] node (Q)[npn')).toEqual(['to[R]', 'node[npn]']);
			expect(partsOf('to[R] node at (0,0')).toEqual(['to[R]']);
		});

		it('takes \\to for the arrow it is', () => {
			expect(parts('\\draw (0,0) to[C] (2,0); \\node at (1,1) {$x \\to[R] y$};')).toEqual(['to[C]']);
		});

		it('names each node[...] by its shape, wherever its options stand', () => {
			expect(parts('\\draw (0,0) node[ground]{} to[R] (2,0) node[npn, anchor=B](Q1){};')).toEqual(['node[ground]', 'to[R]', 'node[npn]']);
			expect(parts('\\node[op amp] (U1) at (2,0) {}; \\node (Q2) at (4,0) [pnp] {}; \\node (Q3) [nmos] {};')).toEqual(['node[op amp]', 'node[pnp]', 'node[nmos]']);
			expect(parts('\\node[xscale=-1] (Q1) at (0,0) [npn] {}; \\node at ($(a)!.5!(b)$) [pmos] {}; \\node at (0,{sin(30)}) [njfet] {};')).toEqual(['node[npn]', 'node[pmos]', 'node[njfet]']);
		});

		it('names no node that only holds text, and reads no further than the node', () => {
			expect(parts('\\draw (0,0) to[R] (2,0) node[left, font=\\tiny]{$x$} node{y}; \\draw[npn] (0,0) -- (1,0);')).toEqual(['to[R]']);
			expect(parts('\\tikzset{every node/.style={font=\\tiny}} \\draw (0,0) node{$x$} [npn] to[R] (2,0);')).toEqual(['to[R]']);
			// The name of a node is no shape, a list after a coordinate is the path's, and what a label holds is its text.
			expect(parts('\\draw (0,0) node[left] (npn) {$x$} to[R] (2,0) [lamp] -- (3,0);')).toEqual(['to[R]']);
			expect(parts('\\draw (0,0) to[R, l={a to[C] node[npn]{}}] (2,0);')).toEqual(['to[R]']);
		});

		it('names a part CircuiTikZ defines as a style or a path form, with no help from the case', () => {
			expect(parts('\\draw (0,0) node[and port](A){} to[Tnmosd, n=T] (2,0) node[rotary switch <-=8 in 120 wiper 40]{} to[inline not] (4,0) node[seven segment val=A dot off box on]{};'))
				.toEqual(['node[and port]', 'to[Tnmosd]', 'node[rotary switch <-]', 'to[inline not]', 'node[seven segment val]']);
		});

		it('takes box for the frame it draws round a block', () => {
			expect(parts('\\draw (0,0) node[box, mixer](M){} to[R] (2,0);')).toEqual(['node[mixer]', 'to[R]']);
		});

		it('takes a name the circuit defines itself from the case\'s own unmapped', () => {
			const body = '\\tikzset{my gate/.style={and port}} \\draw (0,0) node[my gate](A){} to[R] (2,0);';
			expect(parts(body)).toEqual(['to[R]']);
			expect(parts(body, ['my gate'])).toEqual(['node[my gate]', 'to[R]']);
		});

		// to[short] is the wire -- draws, open draws nothing (R-4.4.1), and a pole is what -o or *-* draws at a point.
		it('counts no wire, no open and no pole as a part', () => {
			expect(parts('\\draw (0,0) to[short, -o] (2,0) to [short] (4,0) to[open, v=$v$] (6,0) to[R] (8,0);')).toEqual(['to[R]']);
			expect(parts('\\draw (0,0) node[circ]{} -- (1,0) node[ocirc](A){} node[diamondpole]{} node[odiamondpole]{} node[squarepole]{} node[osquarepole]{} node[rectjoinfill]{};')).toEqual([]);
		});
	});

	describe('the negative control', () => {
		const controls = (body) => controlsOf(wrap(body));
		const wrapped = (...bodies) => bodies.map((body) => wrap(body));

		it('turns each polar part in order, one at a time, leaving the others alone', () => {
			expect(controls('\\draw (0,0) to[R] (2,0) to[battery1] (2,2) to[D] (0,2);')).toEqual(wrapped(
				'\\draw (0,0) to[R] (2,0) to[battery1, invert] (2,2) to[D] (0,2);',
				'\\draw (0,0) to[R] (2,0) to[battery1] (2,2) to[D, invert] (0,2);'
			));
		});

		it('takes invert off when the part already has it', () => {
			expect(controls('\\draw (0,0) to[D, invert] (2,0);')).toEqual(wrapped('\\draw (0,0) to[D] (2,0);'));
			expect(controls('\\draw (0,0) to[ invert , D] (2,0);')).toEqual(wrapped('\\draw (0,0) to[D] (2,0);'));
		});

		it('turns a source, a diode or a meter, by any name', () => {
			expect(controls('\\draw (0,0) to[V] (0,2);')).toEqual(wrapped('\\draw (0,0) to[V, invert] (0,2);'));
			expect(controls('\\draw (0,0) to[european current source] (0,2);')).toEqual(wrapped('\\draw (0,0) to[european current source, invert] (0,2);'));
			expect(controls('\\draw (0,0) to[rmeter, t=A] (0,2);')).toEqual(wrapped('\\draw (0,0) to[rmeter, t=A, invert] (0,2);'));
			expect(controls('\\draw (0,0) to[zD] (0,2);')).toEqual(wrapped('\\draw (0,0) to[zD, invert] (0,2);'));
			expect(controls('\\draw (0,0) to [sI] (0,2);')).toEqual(wrapped('\\draw (0,0) to [sI, invert] (0,2);'));
		});

		// Also try the plain label form when testing polarity independently of the reference.
		it('offers a value on the name as l= too, after every part as it is written', () => {
			expect(controls('\\draw (0,0) to[V=12 V] (0,2) to[D] (2,2);')).toEqual(wrapped(
				'\\draw (0,0) to[V=12 V, invert] (0,2) to[D] (2,2);',
				'\\draw (0,0) to[V=12 V] (0,2) to[D, invert] (2,2);',
				'\\draw (0,0) to[V, l=12 V, invert] (0,2) to[D] (2,2);'
			));
			expect(controls('\\draw (0,0) to[voltage  source=5 V] (0,2);')).toEqual(wrapped(
				'\\draw (0,0) to[voltage source=5 V, invert] (0,2);',
				'\\draw (0,0) to[voltage source, l=5 V, invert] (0,2);'
			));
			expect(controls('\\draw (0,0) to[voltage  source] (0,2);')).toEqual(wrapped('\\draw (0,0) to[voltage source, invert] (0,2);'));
			expect(controls('\\draw (0,0) to[I=$a,b=c$, color=red] (0,2);')).toEqual(wrapped(
				'\\draw (0,0) to[I=$a,b=c$, color=red, invert] (0,2);',
				'\\draw (0,0) to[I, l=$a,b=c$, color=red, invert] (0,2);'
			));
		});

		it('never turns what a % comment hides, and keeps every character around the part it turns', () => {
			expect(controls('% to[V] and \\draw (0,0) to[D] (2,0);\n\\draw (0,0) to[battery1] (0,2); % to[D]')).toEqual(wrapped(
				'% to[V] and \\draw (0,0) to[D] (2,0);\n\\draw (0,0) to[battery1, invert] (0,2); % to[D]'
			));
			expect(controls('\\draw (0,0) to[battery1, % the cell, to[D]\n l=9 V] (0,2);')).toEqual(wrapped('\\draw (0,0) to[battery1, l=9 V, invert] (0,2);'));
			expect(controls('\\node at (1,1) {$x \\to[V] y$}; \\draw (0,0) to[D] (2,0);')).toEqual(wrapped('\\node at (1,1) {$x \\to[V] y$}; \\draw (0,0) to[D, invert] (2,0);'));
		});

		it('has nothing to turn in a circuit of symmetric parts', () => {
			expect(controls('\\draw (0,0) to[R] (2,0) to[lamp] (2,2) to[nos] (0,2) to[C] (0,0);')).toEqual([]);
			expect(scoreCase(benchCase('plain', wrap('\\draw (0,0) to[R] (2,0);'), { connectivity: [['R1.in'], ['R1.out']] }))).not.toHaveProperty('control');
		});
	});

	describe('scoring one case', () => {
		it('passes a case that converts with the reviewed nets, and catches its control', () => {
			expect(scoreCase(benchCase('loop', LOOP))).toEqual({ id: 'loop', family: 'passive', split: 'dev', status: 'pass', control: 'caught' });
		});

		it('counts a wrong connection as a mismatch, never a pass', () => {
			const swapped = [['B1.positive', 'R1.in'], ['R1.out', 'B1.negative']];
			expect(scoreCase(benchCase('loop', LOOP, { connectivity: swapped }))).toEqual({
				id: 'loop', family: 'passive', split: 'dev', status: 'mismatch', difference: 'B1.negative should be on the net {B1.negative, R1.out}, but is on {B1.negative, R1.in}.'
			});
		});

		it('keeps a refusal, with its code and message', () => {
			expect(scoreCase(benchCase('refused', wrap('\\draw (0,0) to[R, f=$v$] (2,0);'), { connectivity: [['R1.in'], ['R1.out']] }))).toEqual({
				id: 'refused', family: 'passive', split: 'dev', status: 'refused', code: 'unsupported', message: 'Option f is not supported; use the documented CircuiTikZ subset instead.'
			});
		});

		it('refuses a case without nets the moment it converts, so its nets get written', () => {
			expect(scoreCase(benchCase('loop', LOOP, { connectivity: null, unmapped: ['battery1'] }))).toEqual({ id: 'loop', family: 'passive', split: 'dev', status: 'unreviewed' });
		});

		/** The converter and core stood in for: each input in turn gets the next outcome, `null` for a refusal or its nets. */
		const outcomes = (...list) => ({
			convert: () => { const nets = list.shift(); return nets === null ? { ok: false, diagnostics: [{ severity: 'error', code: 'unsupported', message: 'no' }] } : { ok: true, source: nets, fence: {}, diagnostics: [] }; },
			connectivity: (result) => result.source
		});
		const TURNED = [['B1.positive', 'R1.in'], ['R1.out', 'B1.negative']];
		const TWO = wrap('\\draw (0,0) to[battery1] (0,2) to[D] (2,2) -- (2,0) -- (0,0);');

		it('reports a control that still has the case\'s nets, even when a later one would not', () => {
			expect(scoreCase(benchCase('pair', TWO), outcomes(LOOP_NETS, LOOP_NETS, TURNED)).control).toBe('passed');
		});

		it('tries the next control while the converter refuses one, and reports a refusal only when it refuses them all', () => {
			expect(scoreCase(benchCase('pair', TWO), outcomes(LOOP_NETS, null, TURNED)).control).toBe('caught');
			expect(scoreCase(benchCase('pair', TWO), outcomes(LOOP_NETS, null, LOOP_NETS)).control).toBe('passed');
			expect(scoreCase(benchCase('pair', TWO), outcomes(LOOP_NETS, null, null)).control).toBe('refused');
		});

		it('catches a source with its value on the name by its other polar part, or by moving the value to l=', () => {
			const diode = wrap('\\draw (0,0) to[V=5 V] (0,3) to[D] (3,3) to[R] (3,0) -- (0,0);');
			expect(scoreCase(benchCase('diode', diode, { connectivity: [['V1.negative', 'D1.anode'], ['D1.cathode', 'R1.in'], ['R1.out', 'V1.positive']] })).control).toBe('caught');
			for (const [name, from, to] of [['V', 'V1.negative', 'V1.positive'], ['I', 'I1.negative', 'I1.positive']]) {
				const alone = wrap(`\\draw (0,0) to[${name}=$x$] (0,2) to[R] (2,2) -- (2,0) -- (0,0);`);
				expect(scoreCase(benchCase('alone', alone, { connectivity: [[from, 'R1.in'], ['R1.out', to]] })).control).toBe('caught');
			}
		});

		it('is not misled by a component inside a % comment', () => {
			expect(scoreCase(benchCase('commented', wrap('% \\draw (0,0) to[V] (0,2);\n\\draw (0,0) to[battery1] (0,2) to[R] (2,2) -- (2,0) -- (0,0);'))).control).toBe('caught');
		});
	});

	describe('what a circuit shows otherwise than CircuiTikZ does', () => {
		const SOURCE = 'CircuiTikZ\'s European voltage source is a circle crossed along the path; core draws its circle with + and −.';
		const VOLTAGE = 'Core\'s arrow points at the positive terminal, and CircuiTikZ\'s can point away from it (R-5.3.7).';
		const CURRENT = 'CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it.';
		const COIL = 'CircuiTikZ draws a looped coil; core draws plain arcs.';
		const POLE = 'CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it.';
		const TURNED = 'CircuiTikZ mirrors the symbol and core turns it round, so what is drawn on one side of the path, such as an arrow or a lever, changes side.';
		const shown = (body, options = '') => differencesOf(wrap(body).replace('{circuitikz}', `{circuitikz}${options}`));
		const drawn = (list, options) => shown(`\\draw (0,0) to[${list}] (2,0);`, options);

		it('is nothing for the parts drawn as CircuiTikZ does, whatever their label', () => {
			expect(shown('\\draw (0,0) to[battery1, l=9 V] (0,2) to[R=$R_1$] (2,2) to[C, a=x] (2,0) -- (0,0) node[ground]{};')).toEqual([]);
		});

		it('is what support/inventory.json says of each part, once for each text', () => {
			expect(shown('\\draw (0,0) to[V] (0,2) to[vsource] (2,2) to[cute inductor] (2,0);')).toEqual([COIL, SOURCE]);
			expect(drawn('fuse')).toEqual(['CircuiTikZ draws the wire through the fuse; core draws an empty box with round corners.']);
			expect(drawn('zD')).toEqual(['CircuiTikZ bends the bar at one end, square; core bends both ends at a slant.']);
		});

		// Every spelling R-4.5 accepts, in both programs' order.
		const MARKS = ['', '_', '^', '<', '>', '_<', '_>', '^<', '^>'];
		it.each(MARKS.map((mark) => `v${mark}`))('has the arrow of a voltage reference, %s', (mark) => expect(drawn(`R, ${mark}=x`)).toEqual([VOLTAGE]));
		it.each([...MARKS, '<_', '<^', '>_', '>^'].map((mark) => `i${mark}`))('has the arrow of a current reference, %s, on a part or a short', (mark) => {
			expect(drawn(`R, ${mark}=x`)).toEqual([CURRENT]);
			expect(drawn(`short, ${mark}=x`)).toEqual([CURRENT]);
		});

		it('has no arrow of a voltage where voltage dir makes CircuiTikZ point at the positive terminal too', () => {
			// Read on the renders of CircuiTikZ 1.8.7: a battery turns its plates under RP and EF, and the rest their arrow or their sign under old and RP.
			const differs = (list, dir) => drawn(list, `[${dir}]`).includes(VOLTAGE);
			const styles = ['voltage dir=noold', 'voltage dir=EF', 'voltage dir=old', 'voltage  dir = RP', 'voltage dir=RP, voltage dir=noold', 'voltage dir=noold, voltage dir=RP'];
			expect(styles.map((dir) => differs('R, v=x', dir))).toEqual([true, true, false, false, true, false]);
			expect(styles.map((dir) => differs('V=x', dir))).toEqual([true, true, false, false, true, false]);
			expect(styles.map((dir) => differs('battery2, v<=x', dir))).toEqual([true, false, true, false, true, false]);
			expect(drawn('R, i=x', '[voltage dir=RP]')).toEqual([CURRENT]);
		});

		it('takes the text on the name of a source for the reference it is, and on any other part for a label', () => {
			expect(drawn('battery1=9 V')).toEqual([VOLTAGE]);
			expect(drawn('isourceAM=$I$')).toEqual([CURRENT]);
			expect(drawn('lamp=$L$')).toEqual([]);
		});

		it('has an open circle, as a node or at the end of a path, and no dot', () => {
			expect(shown('\\draw (0,0) node[ocirc]{} to[R] (2,0);')).toEqual([POLE]);
			expect(drawn('R, *-o')).toEqual([POLE]);
			expect(shown('\\draw (0,0) node[circ]{} to[R, *-*] (2,0);')).toEqual([]);
		});

		it('draws L and inductor in the last inductor style of the environment, looped with none', () => {
			for (const name of ['L', 'inductor']) {
				expect(drawn(name)).toEqual([COIL]);
				expect(drawn(name, '[american resistors, european inductors, cute inductors]')).toEqual([COIL]);
				expect(drawn(name, ' [cute inductors, american  inductors]')).toEqual([]);
				expect(drawn(name, '[european inductors]')).toEqual([]);
				expect(drawn(`${name}, invert`, '[european inductors]')).toEqual([]);
			}
			expect(drawn('cute inductor', '[american inductors]')).toEqual([COIL]);
			expect(drawn('L', '[thick] % [american inductors]')).toEqual([COIL]);
		});

		it.each(['vR', 'vC', 'leD', 'ncs', 'normal open switch', 'american inductor'])('has the side of %s with invert', (name) => {
			expect(drawn(name)).toEqual([]);
			expect(drawn(`${name}, invert`)).toEqual([TURNED]);
		});

		it('has the side of the plus sign of a polarized capacitor with invert', () => {
			expect(drawn('eC, invert')).toEqual([...drawn('eC'), TURNED].sort());
			expect(drawn('eC')).toHaveLength(1);
		});

		it.each(['battery1', 'D', 'R', 'C', 'sV', 'european inductor'])('has nothing of %s with invert, which is the same on both sides', (name) => expect(drawn(`${name}, invert`)).toEqual([]));

		// Each pair of #93's review: what the converter reads as one circuit is counted as one.
		const coil = (begin) => `${begin}[european inductors]\n\\draw (0,0) to[L] (3,0);\n\\end{circuitikz}\n`;
		const part = (list, options = '') => wrap(`\\draw (0,0) to[${list}] (3,0);`).replace('{circuitikz}', `{circuitikz}${options}`);
		const star = (poles) => wrap(`\\draw (0,0) to[R,${poles}] (3,0)\n      (0,0) to[C] (0,3)\n      (0,0) to[R] (-3,0);`);
		const FUSE = 'CircuiTikZ draws the wire through the fuse; core draws an empty box with round corners.';
		it.each([
			['a blank after \\begin', coil('\\begin{circuitikz}'), coil('\\begin {circuitikz}'), []],
			['blanks and a comment around the name of the environment', coil('\\begin{circuitikz}'), coil('\\begin % the\n{ circuitikz } % styles\n'), []],
			['a comment inside the name of a style', part('L', '[european inductors]'), part('L', '[euro% note\npean inductors]'), []],
			['a comment inside the name of a part', part('fuse'), part('fu% note\nse'), [FUSE]],
			['a comment inside the name of an option', part('R, i>=x'), part('R, i% note\n>=x'), [CURRENT]],
			['a comment inside the value of voltage dir', part('R, v=x', '[voltage dir=RP]'), part('R, v=x', '[voltage dir=R% note\nP]'), []],
			['a comment inside invert', part('vR, invert'), part('vR, in% note\n  vert'), [TURNED]],
			['poles that later poles replace', star('*-'), star('o-,*-'), []],
			['poles that later open poles replace', star('o-'), star('*-, o-'), [POLE]]
		])('is the same with %s', (_, one, other, differences) => {
			const [plain, written] = [one, other].map((tex) => convertCircuitikz(tex));
			expect(plain).toMatchObject({ ok: true, diagnostics: [] });
			expect(written).toMatchObject({ ok: true, diagnostics: [], source: plain.source });
			expect(differencesOf(one)).toEqual(differences);
			expect(differencesOf(other)).toEqual(differences);
		});

		// In four parts, each with a time limit of its own, as converting every variant is slow on a busy machine. They take turns
		// with the variants, so each one has a quarter of them, and the four floors add up to 3,000.
		it.each([1, 2, 3, 4])('is the same, and so are its parts, wherever a comment or a line break leaves the circuit of a case as it is (part %i of 4)', async (part) => {
			let turn = 0, tried = 0;
			for (const { id, input } of await loadBenchmark(repository)) {
				const { ok, source } = convertCircuitikz(input);
				if (!ok) continue;
				const shown = [differencesOf(input), partsOf(input)];
				for (const { start, end, kind } of scan(input, new Diagnostics(false))) {
					const middle = (start + end) >> 1;
					for (const [at, text] of [[start, '\n'], [start, '% [note], to[fuse]\n'], ...(kind === 'atom' ? [[middle, '% [note], to[fuse]\n  ']] : [])]) {
						if (turn++ % 4 !== part - 1) continue;
						const written = input.slice(0, at) + text + input.slice(at);
						if (convertCircuitikz(written).source !== source) continue;
						tried += 1;
						expect([differencesOf(written), partsOf(written)], `${id}: ${written}`).toEqual(shown);
					}
				}
			}
			expect(tried).toBeGreaterThan(750);
		});

		it('reads no list in the text of a node or of a label, where it draws nothing', () => {
			expect(shown('\\node[not port] at (0,0) {to[fuse] node[ocirc]};')).toEqual(shown('\\node[not port] at (0,0) {};'));
			expect(drawn('R, l={to[fuse]}')).toEqual([]);
		});

		it('has each warning of the converter, and nothing a comment hides', () => {
			expect(differencesOf(wrap('\\draw (0,0) to[R] (2,0); % to[V, v=x]'), ['Option thick was ignored.', 'Option thick was ignored.'])).toEqual(['Option thick was ignored.']);
		});
	});

	describe('the report', () => {
		const exe = benchCase('exe-lamp', wrap('\\draw (0,0) to[battery1, l=9 V] (0,2) to[lamp] (2,2) -- (2,0) -- (0,0);'), { family: 'exe', connectivity: [['B1.negative', 'E1.in'], ['E1.out', 'B1.positive']] });
		const refused = benchCase('refused', wrap('\\draw (0,0) to[R, f=$v$] (2,0);'), { connectivity: [['R1.in'], ['R1.out']] });
		const unmapped = benchCase('unmapped', wrap('\\draw (0,0) to[thR] (2,0);'), { family: 'source', connectivity: null, unmapped: ['thR'] });
		const excluded = benchCase('invalid', wrap('\\draw (0,0) to[lD] (2,0) to[R] (4,0);'), { family: 'exe', connectivity: null, excluded: 'lD is not a CircuiTikZ 1.8.7 name; the render stops on it.' });

		it('gives the headline over the four families, and every family its own rate', () => {
			const { report, problems } = buildReport([benchCase('loop', LOOP), refused, unmapped, exe, excluded]);
			expect(problems).toEqual([]);
			expect(report.headline).toEqual({ families: ['passive', 'source', 'analog', 'digital'], dev: { passed: 1, total: 3, rate: 0.3333, wilson: [0.0615, 0.7923] }, holdout: { passed: 0, total: 0, rate: null, wilson: null } });
			expect(report.families.exe.dev).toEqual({ passed: 1, total: 1, rate: 1, wilson: [0.2065, 1] });
			expect(report.families.source.dev).toEqual({ passed: 0, total: 1, rate: 0, wilson: [0, 0.7935] });
			expect(report.families.analog.dev.total).toBe(0);
		});

		it('lists every error message as a blocker, by count and then by message, with the cases it stops', () => {
			const another = benchCase('refused-2', wrap('\\draw (0,0) to[L, f=$I$] (2,0);'), { connectivity: [['L1.in'], ['L1.out']] });
			const { report } = buildReport([refused, unmapped, another]);
			expect(report.blockers).toEqual([
				{ message: 'Option f is not supported; use the documented CircuiTikZ subset instead.', count: 2, cases: ['refused', 'refused-2'] },
				{ message: 'Expected one supported component kind in to[...]; correct the statement before converting it.', count: 1, cases: ['unmapped'] },
				{ message: 'Option thR is not supported; use the documented CircuiTikZ subset instead.', count: 1, cases: ['unmapped'] }
			]);
		});

		it('lists exclusions with their reasons, outside every denominator', () => {
			const { report } = buildReport([excluded, exe]);
			expect(report.excluded).toEqual([{ id: 'invalid', reason: 'lD is not a CircuiTikZ 1.8.7 name; the render stops on it.' }]);
			expect(report.families.exe.dev.total).toBe(1);
		});

		describe('coverage', () => {
			const none = { recognised: 0, total: 0, rate: null };
			const npn = benchCase('npn', wrap('\\draw (0,0) to[R] (2,0) node[npn, anchor=B](Q){} (Q.E) node[ground]{};'), { family: 'analog', connectivity: null, unmapped: ['npn'] });

			it('is the share of the parts drawn, to[...] and node[...], that the converter maps', () => {
				const { report, problems } = buildReport([benchCase('loop', LOOP), unmapped, npn]);
				expect(problems).toEqual([]);
				expect(report.coverage.headline).toEqual({
					dev: { recognised: 4, total: 6, rate: 0.6667, unrecognised: [{ name: 'node[npn]', count: 1 }, { name: 'to[thR]', count: 1 }] }, holdout: none
				});
			});

			it('keeps the eXe family apart, and leaves out an excluded case', () => {
				const { report } = buildReport([unmapped, exe, excluded]);
				expect(report.coverage).toEqual({
					headline: { dev: { recognised: 0, total: 1, rate: 0, unrecognised: [{ name: 'to[thR]', count: 1 }] }, holdout: none },
					exe: { dev: { recognised: 2, total: 2, rate: 1, unrecognised: [] }, holdout: none }
				});
			});

			it('counts no wire, however it is written', () => {
				const shorted = benchCase('shorted', wrap('\\draw (0,0) to[battery1] (0,2) to[R] (2,2) to[short] (2,0) to[short, -*] (0,0);'));
				expect(buildReport([shorted]).report.coverage.headline.dev).toEqual({ recognised: 2, total: 2, rate: 1, unrecognised: [] });
			});

			it('counts a name once for each part, most used first and then by name', () => {
				const many = benchCase('many', wrap('\\draw (0,0) to[thR] (2,0) to[pR] (4,0) to[thR] (6,0) node[npn]{};'), { connectivity: null, unmapped: ['thR', 'pR', 'npn'] });
				expect(buildReport([many]).report.coverage.headline.dev.unrecognised).toEqual([{ name: 'to[thR]', count: 2 }, { name: 'node[npn]', count: 1 }, { name: 'to[pR]', count: 1 }]);
			});

			it('leaves out a case that is not scored', () => {
				const bad = benchCase('bad', wrap('\\draw (0,0) to[thR] (2,0) to[R] (4,0);'), { connectivity: undefined });
				const { report, problems } = buildReport([benchCase('loop', LOOP), bad]);
				expect(problems).toHaveLength(1);
				expect(report.coverage.headline.dev).toEqual({ recognised: 2, total: 2, rate: 1, unrecognised: [] });
				expect(report.headline.dev.total).toBe(1);
			});
		});

		describe('the visual differences', () => {
			const POLES = [['B1.negative', 'R1.in'], ['R1.out', 'B1.positive']];
			const thick = benchCase('thick', wrap('\\draw[thick] (0,0) to[battery2] (0,2) to[R] (2,2) -- (2,0) -- (0,0);'), { connectivity: POLES });
			const plates = benchCase('plates', wrap('\\draw (0,0) to[battery2] (0,2) to[R, l=2] (2,2) -- (2,0) -- (0,0);'), { family: 'exe', connectivity: POLES });
			const none = { alike: 0, different: 0 };
			const PLATE = 'CircuiTikZ draws the short plate thick; core draws both plates thin.';

			it('count the cases that pass with and without one, apart from the rate, and list each by the cases it is in', () => {
				const two = benchCase('two', wrap('\\draw (0,0) to[battery2] (0,2) to[C] (2,2) -- (2,0) -- (0,0);'), { connectivity: [['B1.negative', 'C1.in'], ['C1.out', 'B1.positive']] });
				const { report, problems } = buildReport([two, benchCase('loop', LOOP), thick]);
				expect(problems).toEqual([]);
				expect(report.headline.dev.passed).toBe(3);
				expect(report.visual).toEqual({
					headline: { dev: { alike: 1, different: 2, differences: [
						{ difference: PLATE, count: 2, cases: ['thick', 'two'] },
						{ difference: 'Presentation option thick was ignored; schemd draws its own style.', count: 1, cases: ['thick'] }
					] }, holdout: none },
					exe: { dev: { ...none, differences: [] }, holdout: none }
				});
			});

			it('keep the eXe family apart, and leave out what does not pass', () => {
				const wrong = benchCase('wrong', wrap('\\draw (0,0) to[battery2] (0,2) to[lamp] (2,2) -- (2,0) -- (0,0);'), { connectivity: [['B1.positive', 'E1.in'], ['E1.out', 'B1.negative']] });
				const { visual } = buildReport([plates, refused, unmapped, excluded, wrong]).report;
				expect(visual.headline).toEqual({ dev: { ...none, differences: [] }, holdout: none });
				expect(visual.exe).toEqual({ dev: { alike: 0, different: 1, differences: [{ difference: PLATE, count: 1, cases: ['plates'] }] }, holdout: none });
			});

			it('only count the holdout, and never say what differs in it', () => {
				const held = Array.from({ length: 50 }, (_, k) => wrap(`\\draw (0,0) to[battery2] (0,2) to[R=${k}] (2,2) -- (2,0) -- (0,0);`)).find((tex) => splitOf(tex) === 'holdout');
				expect(buildReport([benchCase('held', held)]).report.visual.headline).toEqual({ dev: { ...none, differences: [] }, holdout: { alike: 0, different: 1 } });
			});
		});

		it('shows each dev case, but only counts for the holdout', () => {
			const rc = (n) => wrap(`\\draw (0,0) to[battery1] (0,2) to[R=${n}] (2,2) to[C] (2,0) -- (0,0);`);
			const n = Array.from({ length: 50 }, (_, k) => k).find((k) => splitOf(rc(k)) === 'holdout');
			const holdout = benchCase('held', rc(n), { connectivity: [['B1.negative', 'R1.in'], ['R1.out', 'C1.in'], ['C1.out', 'B1.positive']] });
			const { report, problems } = buildReport([benchCase('loop', LOOP), holdout]);
			expect(holdout.meta.split).toBe('holdout');
			expect(problems).toEqual([]);
			expect(report.cases.map((c) => c.id)).toEqual(['loop']);
			expect(report.headline.holdout).toEqual({ passed: 1, total: 1, rate: 1, wilson: [0.2065, 1] });
		});

		it('names no holdout case, and quotes none of its failures', () => {
			const held = (tex, overrides) => {
				const found = Array.from({ length: 200 }, (_, k) => tex(k)).find((t) => splitOf(t) === 'holdout');
				return benchCase(`held-${found.length}`, found, overrides);
			};
			const refusedHeld = held((k) => wrap(`\\draw (0,0) to[R, f=$v_{${k}}$] (2,0);`), { connectivity: [['R1.in'], ['R1.out']] });
			const wrongHeld = held((k) => wrap(`\\draw (0,0) to[battery1] (0,2) to[R=${k}] (2,2) to[lamp] (2,0) -- (0,0);`), { connectivity: [['B1.positive', 'R1.in'], ['R1.out', 'E1.in'], ['E1.out', 'B1.negative']] });
			const caughtControl = held((k) => wrap(`\\draw (0,0) to[V=$E_{${k}}$] (0,2) to[C] (2,2) -- (2,0) -- (0,0);`), { connectivity: [['V1.negative', 'C1.in'], ['C1.out', 'V1.positive']] });
			const excludedHeld = held((k) => wrap(`\\draw (0,0) to[lD=${k}] (2,0);`), { connectivity: null, excluded: 'lD' });
			const unknownHeld = held((k) => wrap(`\\draw (0,0) to[thR=${k}] (2,0) to[R] (4,0) to[R] (6,0);`), { connectivity: null, unmapped: ['thR'] });
			const { report, problems } = buildReport([refusedHeld, wrongHeld, caughtControl, excludedHeld, unknownHeld]);
			expect(problems).toEqual([]);
			expect(report.headline.holdout.total).toBe(4);
			// Its parts are counted, and the one the converter does not map is not named.
			expect(report.coverage.headline).toEqual({ dev: { recognised: 0, total: 0, rate: null, unrecognised: [] }, holdout: { recognised: 8, total: 9, rate: 0.8889 } });
			expect(report.blockers).toEqual([]);
			expect(report.mismatches).toEqual([]);
			expect(report.controls).toEqual({ dev: { caught: 0, refused: [], passed: [] }, holdout: { caught: 1, refused: 0, passed: 0 } });
			expect(JSON.stringify(report)).not.toContain('held-');
			expect(report.excluded).toEqual([]);
		});

		it('lists the topology mismatches and the controls apart from the rate', () => {
			const wrong = benchCase('wrong', LOOP, { connectivity: [['B1.positive', 'R1.in'], ['R1.out', 'B1.negative']] });
			const { report } = buildReport([wrong, benchCase('loop', LOOP)]);
			expect(report.mismatches).toEqual([{ id: 'wrong', difference: 'B1.negative should be on the net {B1.negative, R1.out}, but is on {B1.negative, R1.in}.' }]);
			expect(report.controls).toEqual({ dev: { caught: 1, refused: [], passed: [] }, holdout: { caught: 0, refused: 0, passed: 0 } });
		});

		it('names a dev control that is refused or passes, and only counts one of the holdout', () => {
			const held = Array.from({ length: 50 }, (_, k) => wrap(`\\draw (0,0) to[battery1] (0,2) to[R=${k}] (2,2) -- (2,0) -- (0,0);`)).find((tex) => splitOf(tex) === 'holdout');
			const ok = { ok: true, source: 'x', fence: {}, diagnostics: [] };
			const onlyAsWritten = { convert: (tex) => tex.includes('invert') ? { ok: false, diagnostics: [{ severity: 'error', code: 'unsupported', message: 'no' }] } : ok, connectivity: () => LOOP_NETS };
			const cases = [benchCase('loop', LOOP), benchCase('held', held.replace('to[C]', 'to[R]'))];
			expect(buildReport(cases, onlyAsWritten).report.controls).toEqual({ dev: { caught: 0, refused: ['loop'], passed: [] }, holdout: { caught: 0, refused: 1, passed: 0 } });
			expect(buildReport(cases, { convert: () => ok, connectivity: () => LOOP_NETS }).report.controls).toEqual({ dev: { caught: 0, refused: [], passed: ['loop'] }, holdout: { caught: 0, refused: 0, passed: 1 } });
		});

		describe('fails the run', () => {
			const problemsOf = (cases) => buildReport(cases).problems;

			it('on a split that is not the hash\'s', () => {
				const moved = benchCase('moved', LOOP, { split: splitOf(LOOP) === 'dev' ? 'holdout' : 'dev' });
				expect(problemsOf([moved])).toEqual([`moved says split ${moved.meta.split}, but its input hashes to ${splitOf(LOOP)}.`]);
			});

			it('on a case in another family\'s folder', () => {
				const stray = { ...benchCase('stray', LOOP), family: 'digital' };
				expect(problemsOf([stray])).toEqual(['stray is in benchmark/digital, but its meta.json says family passive.']);
			});

			it('on an unknown family, or a field left out', () => {
				expect(problemsOf([benchCase('odd', LOOP, { family: 'mixed' })])).toEqual(['odd has family mixed; use one of passive, source, analog, digital, exe.']);
				const bare = benchCase('bare', LOOP); delete bare.meta.licence;
				expect(problemsOf([bare])).toEqual(['bare has no licence in its meta.json.']);
				expect(problemsOf([benchCase('blank', LOOP, { licence: ' ' })])).toEqual(['blank has no licence in its meta.json.']);
			});

			it('on a case without nets that says neither what has no mapping nor why it is excluded', () => {
				expect(problemsOf([benchCase('blank', wrap('\\draw (0,0) to[thR] (2,0);'), { connectivity: null })]))
					.toEqual(['blank has no connectivity, so it must list its unmapped names or say why it is excluded.']);
			});

			const NO_NETS = 'has no nets in its connectivity: write null, or each net as a list of terminals such as R1.in, none of them twice.';
			it.each([
				['left out', undefined], ['a string', 'R1.in'], ['an object', {}], ['with no net', []], ['with an empty net', [['R1.in'], []]], ['with a net that is no list', ['R1.in', 'R1.out']],
				['with a terminal that is no text', [[1, 'R1.out']]], ['with a part and no terminal', [['R1'], ['R1.out']]], ['with a terminal and no part', [['.in'], ['R1.out']]],
				['with a terminal on two nets', [['R1.in', 'B1.negative'], ['R1.in', 'B1.positive']]], ['with a terminal twice on a net', [['R1.in', 'R1.in'], ['R1.out']]]
			])('on a connectivity %s', (_, connectivity) => {
				const { report, problems } = buildReport([benchCase('odd', LOOP, { connectivity })]);
				expect(problems).toEqual([`odd ${NO_NETS}`]);
				expect(report.headline.dev.total).toBe(0);
			});

			it('takes every terminal name core has', () => {
				const nets = [['Q1.base', 'U1.in1'], ['U2.v+', 'U2.v-'], ['T1.primary-in'], ['amp1.EN']];
				expect(problemsOf([benchCase('named', wrap('\\draw (0,0) to[R, f=$v$] (2,0);'), { connectivity: nets })])).toEqual([]);
			});

			it.each([['empty', ''], ['blank', '  '], ['null', null], ['true', true]])('on an exclusion with no reason: %s', (_, reason) => {
				expect(problemsOf([benchCase('odd', LOOP, { connectivity: null, excluded: reason })])).toEqual(['odd is excluded without a reason.']);
			});

			it.each([['empty', []], ['a string', 'thR'], ['null', null], ['with an empty name', ['thR', '']], ['with no text', [3]]])('on an unmapped that is %s', (_, unmapped) => {
				expect(problemsOf([benchCase('odd', wrap('\\draw (0,0) to[thR] (2,0);'), { connectivity: null, unmapped })])).toEqual(['odd has an unmapped that is no list of names.']);
			});

			it.each([
				['connectivity and unmapped', { unmapped: ['battery1'] }], ['connectivity and excluded', { excluded: 'why' }],
				['unmapped and excluded', { connectivity: null, unmapped: ['battery1'], excluded: 'why' }], ['connectivity, unmapped and excluded', { unmapped: ['battery1'], excluded: 'why' }]
			])('on a case that gives %s at once', (both, overrides) => {
				expect(problemsOf([benchCase('odd', LOOP, overrides)])).toEqual([`odd gives ${both}; a case has only one of them.`]);
			});

			it('on an unmapped name the circuit does not draw, so a slip never leaves the coverage short', () => {
				const slip = benchCase('slip', wrap('\\draw (0,0) node[and port](A){} to[thR] (2,0);'), { connectivity: null, unmapped: ['thR', 'and prot'] });
				expect(problemsOf([slip])).toEqual(['slip lists and prot in unmapped, but draws no such part.']);
				expect(problemsOf([benchCase('dot', wrap('\\draw (0,0) node[circ]{} to[thR] (2,0);'), { connectivity: null, unmapped: ['circ', 'thR'] })])).toEqual(['dot lists circ in unmapped, but draws no such part.']);
			});

			it('on an unmapped name the converter maps, so no list goes stale when a part is added', () => {
				const listing = (body, unmapped) => problemsOf([benchCase('old', wrap(body), { connectivity: null, unmapped })]);
				const stale = (name) => [`old lists ${name} in unmapped, but the converter maps it; take it out, and write the nets when no other is left.`];
				expect(listing('\\draw (0,0) node[ground]{} to[thR] (2,0);', ['thR', 'ground'])).toEqual(stale('ground'));
				// rmeter is mapped with t=A or t=V alone (R-4.4.2), so one with another t keeps it in the list.
				expect(listing('\\draw (0,0) to[rmeter, t = V] (2,0) to[thR] (4,0);', ['rmeter', 'thR'])).toEqual(stale('rmeter'));
				expect(listing('\\draw (0,0) to[rmeter, t=$+$] (2,0) to[R] (4,0);', ['rmeter'])).toEqual([]);
				expect(listing('\\draw (0,0) to[rmeter, t=A] (2,0) to[rmeter] (4,0);', ['rmeter'])).toEqual([]);
				// Refused for another reason, with every part mapped.
				expect(listing('\\draw (0,0) to[R, wrong=1] (2,0);', ['R'])).toEqual(stale('R'));
				// The converter maps to[R], but not the node[R] a circuit can define for itself.
				expect(listing('\\draw (0,0) to[R] (2,0) node[R](A){};', ['R'])).toEqual([]);
			});

			it('on a part with no mapping that unmapped leaves out', () => {
				const gate = benchCase('gate', wrap('\\draw (0,0) to[thR] (2,0) node[flipflop JK]{};'), { connectivity: null, unmapped: ['thR'] });
				expect(problemsOf([gate])).toEqual(['gate draws node[flipflop JK], which the converter does not map, so list it in unmapped.']);
				const short = benchCase('short', wrap('\\draw (0,0) to[thR] (2,0) node[npn]{};'), { connectivity: null, unmapped: ['thR'] });
				expect(problemsOf([short])).toEqual(['short draws node[npn], which the converter does not map, so list it in unmapped.']);
				const shaped = benchCase('shaped', wrap('\\draw (0,0) node[shape={european or  port}](A){} to[thR] (2,0);'), { connectivity: null, unmapped: ['thR'] });
				expect(problemsOf([shaped])).toEqual(['shaped draws node[european or port], which the converter does not map, so list it in unmapped.']);
			});

			it('but not on a mark without terminals in a case that has its nets, which only the coverage counts', () => {
				const { report, problems } = buildReport([benchCase('marked', wrap('\\draw (0,0) to[R] (2,0) node[waves]{};'), { connectivity: [['R1.in'], ['R1.out']] })]);
				expect(problems).toEqual([]);
				expect(report.coverage.headline.dev).toEqual({ recognised: 1, total: 2, rate: 0.5, unrecognised: [{ name: 'node[waves]', count: 1 }] });
			});

			it('on a refusal that comes with no error, which breaks R-3.2', () => {
				const silent = { convert: () => ({ ok: false, diagnostics: [{ severity: 'warning', code: 'unsupported', message: 'x' }] }), connectivity: () => [] };
				const { report, problems } = buildReport([benchCase('loop', LOOP)], silent);
				expect(problems).toEqual(['loop is refused, but no diagnostic is an error.']);
				expect(report.headline.dev).toEqual({ passed: 0, total: 1, rate: 0, wilson: [0, 0.7935] });
			});

			it('on a case with unmapped parts that converts, which until then counts as a failure', () => {
				const unmapped = benchCase('unmapped', wrap('\\draw (0,0) to[thR] (2,0);'), { connectivity: null, unmapped: ['thR'] });
				const converts = benchCase('loop', LOOP, { connectivity: null, unmapped: ['battery1'] });
				expect(buildReport([unmapped]).report.headline.dev).toEqual({ passed: 0, total: 1, rate: 0, wilson: [0, 0.7935] });
				const { report, problems } = buildReport([converts]);
				expect(report.headline.dev).toEqual({ passed: 0, total: 1, rate: 0, wilson: [0, 0.7935] });
				expect(problems).toEqual(['loop converts, so write the connectivity read on its render in place of unmapped.']);
			});

			it('on a case that converts without nets', () => {
				expect(problemsOf([benchCase('loop', LOOP, { connectivity: null, unmapped: ['battery1'] })]))
					.toEqual(['loop converts, so write the connectivity read on its render in place of unmapped.']);
			});

			it('on a control that converts to the case\'s own nets', () => {
				const nets = [['B1.negative', 'R1.in'], ['R1.out', 'B1.positive']];
				const same = { convert: () => ({ ok: true, source: 'x', fence: {}, diagnostics: [] }), connectivity: () => nets };
				expect(buildReport([benchCase('loop', LOOP)], same).problems).toEqual(['loop: its negative control, with invert turned on one polar part, still has the reviewed nets.']);
			});

			describe('on a near copy: the same parts and the same nets as an earlier case', () => {
				const copy = (body, overrides) => problemsOf([benchCase('loop', LOOP), benchCase('again', wrap(body), overrides)]);
				const REPEATS = ['again repeats loop: the same parts and the same nets.'];

				it('with other values', () => expect(copy('\\draw (0,0) to[battery1, l=6 V] (0,2) to[R=1 k] (2,2) -- (2,0) -- (0,0);')).toEqual(REPEATS));

				it('drawn in another order, or with its nets written in another', () => {
					expect(copy('\\draw (0,2) to[R] (2,2) -- (2,0) -- (0,0) to[battery1] (0,2);')).toEqual(REPEATS);
					expect(copy(LOOP.split('\n')[1], { connectivity: LOOP_NETS.map((net) => [...net].reverse()).reverse() })).toEqual(REPEATS);
				});

				it('without nets, when only blanks and comments differ', () => {
					const bare = (id, body) => benchCase(id, wrap(body), { connectivity: null, unmapped: ['thR'] });
					expect(problemsOf([bare('one', '\\draw (0,0) to[thR] (2,0);'), bare('two', '  \\draw (0,0)\n\tto[thR] (2,0); % the same')])).toEqual(['two repeats one: the same text, but for blanks and comments.']);
					expect(problemsOf([bare('one', '\\draw (0,0) to[thR, l=5\\%] (2,0);'), bare('two', '\\draw (0,0) to[thR, l=5\\% x] (2,0);')])).toEqual([]);
				});

				// `\\\\` is a line break, so the % after it starts a comment; in `\\\\\\%` the last backslash escapes it.
				it('without nets, when the comment follows a line break', () => {
					const bare = (id, text) => benchCase(id, wrap(`\\draw (0,0) to[thR] (2,0) node[align=left] {a${text}\nb};`), { connectivity: null, unmapped: ['thR'] });
					expect(problemsOf([bare('one', '\\\\'), bare('two', '\\\\% a note')])).toEqual(['two repeats one: the same text, but for blanks and comments.']);
					expect(problemsOf([bare('one', '\\\\\\%'), bare('two', '\\\\\\% no note')])).toEqual([]);
				});

				it('with a wire written as to[short]', () => expect(copy('\\draw (0,0) to[battery1] (0,2) to[R] (2,2) to[short] (2,0) to [short] (0,0);')).toEqual(REPEATS));

				it('with a style before the component, a comment, a dot, an open pole or an open', () => {
					expect(copy('\\draw (0,0) to[color=red, battery1] (0,2) to[*-*, R] (2,2) -- (2,0) -- (0,0);')).toEqual(REPEATS);
					expect(copy('% \\draw (0,0) to[V] (0,2) node[npn]{};\n\\draw (0,0) to[battery1] (0,2) to[R] (2,2) -- (2,0) -- (0,0);')).toEqual(REPEATS);
					expect(copy('\\draw (0,0) node[circ]{} to[battery1] (0,2) node[ocirc]{} to[R] (2,2) -- (2,0) -- (0,0);')).toEqual(REPEATS);
					expect(copy('\\draw (0,0) to[battery1] (0,2) to[R] (2,2) -- (2,0) -- (0,0); \\draw (0,0) to[open, v=$v$] (0,2);')).toEqual(REPEATS);
				});
			});

			describe('but not', () => {
				// The names are CircuiTikZ's, never folded by the converter's own table: battery2 draws another symbol.
				it('on the same nets under another CircuiTikZ name', () => {
					expect(problemsOf([benchCase('loop', LOOP), benchCase('two-cells', wrap('\\draw (0,0) to[battery2] (0,2) to[R] (2,2) -- (2,0) -- (0,0);'))])).toEqual([]);
				});

				// ground, sground and cground all name their terminal G1.in, so only the shape tells them apart.
				it('on the same nets with another ground', () => {
					const grounded = (shape) => benchCase(shape, wrap(`\\draw (0,0) node[${shape}]{} to[R] (2,0);`), { connectivity: [['G1.in', 'R1.in'], ['R1.out']] });
					expect(problemsOf([grounded('ground'), grounded('sground'), grounded('cground')])).toEqual([]);
					expect(problemsOf([grounded('ground'), { ...grounded('ground'), id: 'again' }])).toEqual(['again repeats ground: the same parts and the same nets.']);
				});

				it('on the same parts with other nets', () => {
					const parallel = benchCase('parallel', wrap('\\draw (0,0) to[battery1] (0,2) -- (2,2) to[R] (2,0) -- (0,0) node[circ]{};'), { connectivity: [['B1.negative', 'R1.out'], ['B1.positive', 'R1.in']] });
					expect(problemsOf([benchCase('loop', LOOP), parallel]).filter((problem) => problem.includes('repeats'))).toEqual([]);
				});
			});
		});
	});

	describe('as committed', () => {
		it('is benchmark/baseline.json, so that file is never stale; run bun run benchmark after a change', async () => {
			const lines = [];
			expect(await main(repository, ['--check'], (line) => lines.push(line))).toBe(0);
			expect(lines).toEqual(['benchmark/baseline.json is up to date.']);
		});

		it('records every excluded case with its reason, and none of the near copies it dropped, in benchmark/manifest.json', async () => {
			const manifest = JSON.parse(await readFile(join(repository, 'benchmark', 'manifest.json'), 'utf8'));
			const cases = await loadBenchmark(repository);
			const excluded = cases.filter((c) => c.meta.excluded !== undefined).map((c) => ({ id: c.id, reason: c.meta.excluded }));
			expect(manifest.exe.excluded).toEqual(excluded);
			const ids = new Set(cases.map((c) => c.id));
			const dropped = [
				...Object.values(manifest.manual.nearCopies).flat().map((line) => `manual-l${line}`),
				...Object.values(manifest.exe.nearCopies).flat(),
				...Object.values(manifest.manual.notCompiledAlone).flat().map((line) => `manual-l${line}`)
			];
			expect(dropped.filter((id) => ids.has(id))).toEqual([]);
			for (const [kept] of Object.entries(manifest.manual.nearCopies)) expect(ids.has(`manual-l${kept}`)).toBe(true);
		});

		it.each(['dev', 'holdout'])('accounts for every %s environment of the manual it read: kept, a near copy, not compiled alone or no circuit', async (split) => {
			const { manual } = JSON.parse(await readFile(join(repository, 'benchmark', 'manifest.json'), 'utf8'));
			const kept = (await loadBenchmark(repository)).filter((c) => c.id.startsWith('manual-l') && c.meta.split === split).map((c) => Number(c.id.slice('manual-l'.length)));
			const held = new Set(manual.holdout.lines);
			const ofSplit = (lists) => Object.values(lists).flat().filter((line) => held.has(line) === (split === 'holdout'));
			const lines = [...kept, ...ofSplit(manual.nearCopies), ...ofSplit(manual.notCompiledAlone), ...ofSplit(manual.noCircuit)];
			expect(new Set(lines).size).toBe(lines.length);
			const read = split === 'dev' ? Object.values(manual.ranksRead).map(([first, last]) => last - first + 1) : Object.values(manual.holdout.read);
			expect(lines.length).toBe(read.reduce((sum, count) => sum + count, 0));
		});

		describe('the TeX.SE answers', () => {
			const load = async () => ({
				texse: JSON.parse(await readFile(join(repository, 'benchmark', 'manifest.json'), 'utf8')).texse,
				cases: (await loadBenchmark(repository)).filter((c) => c.id.startsWith('texse-'))
			});

			it('are each kept, a near copy, not compiled alone or no circuit, 25 kept of each family the pattern sorted them into', async () => {
				const { texse, cases } = await load();
				const lists = [...cases.map((c) => Number(c.id.slice('texse-'.length))), ...Object.values(texse.nearCopies).flat(), ...Object.values(texse.notCompiledAlone).flat(), ...Object.values(texse.noCircuit).flat()];
				expect(new Set(lists).size).toBe(lists.length);
				const read = Object.values(texse.ranksRead).map(([first, last]) => last - first + 1);
				expect(lists.length).toBe(read.reduce((sum, count) => sum + count, 0));
				expect(cases).toHaveLength(100);
				expect(Object.values(texse.kept).map((ids) => ids.length)).toEqual([25, 25, 25, 25]);
				expect(Object.values(texse.kept).flat().sort((a, b) => a - b)).toEqual(cases.map((c) => Number(c.id.slice('texse-'.length))).sort((a, b) => a - b));
				const ids = new Set((await loadBenchmark(repository)).map((c) => c.id));
				for (const kept of Object.keys(texse.nearCopies)) expect(ids).toContain(kept);
			});

			it('are read in the order of their hash, with the last rank kept', async () => {
				const { texse, cases } = await load();
				const hashes = new Map(cases.map((c) => [Number(c.id.slice('texse-'.length)), createHash('sha256').update(normalise(c.input)).digest('hex')]));
				for (const ids of Object.values(texse.kept)) {
					const order = ids.map((id) => hashes.get(id));
					expect(order).toEqual([...order].sort());
				}
			});

			it('each carry the author, the link, the CC BY-SA version and the snapshot date their licence needs, and the README the notice', async () => {
				const { cases } = await load();
				const readme = await readFile(join(repository, 'benchmark', 'README.md'), 'utf8');
				for (const { id, meta } of cases) {
					expect(meta.source).toBe(`https://tex.stackexchange.com/a/${id.slice('texse-'.length)}`);
					expect(meta.author).toMatch(/^[^()]+( \(https:\/\/tex\.stackexchange\.com\/users\/\d+\/\S+\))?$/); // no link for a deleted account
					expect(meta.licence).toMatch(/^CC-BY-SA-(2\.5|3\.0|4\.0)$/);
					expect(meta.snapshot).toMatch(/^\d{4}-\d\d-\d\d$/);
				}
				for (const version of ['2.5', '3.0', '4.0']) expect(readme).toContain(`https://creativecommons.org/licenses/by-sa/${version}/`);
			});
		});

		it('has the exe holdout the manifest counts, and the counts of each family in benchmark/README.md', async () => {
			const manifest = JSON.parse(await readFile(join(repository, 'benchmark', 'manifest.json'), 'utf8'));
			const readme = await readFile(join(repository, 'benchmark', 'README.md'), 'utf8');
			const cases = await loadBenchmark(repository);
			const count = (family, split) => cases.filter((c) => c.family === family && c.meta.split === split).length;
			expect(count('exe', 'holdout')).toBe(manifest.exe.holdout);
			const rows = [...readme.matchAll(/^\| `(\w+)` \| [^|]+ \| (\d+) \| (\d+) \|/gm)].map(([, family, dev, holdout]) => [family, Number(dev), Number(holdout)]);
			expect(rows).toEqual(['passive', 'source', 'analog', 'digital', 'exe'].map((family) => [family, count(family, 'dev'), count(family, 'holdout')]));
		});

		it('finds every part of every case in support/inventory.json, so a name left out of unmapped is seen (#76), but for a style the circuit defines', async () => {
			const cases = await loadBenchmark(repository);
			const hidden = cases.flatMap((c) => {
				const found = new Set(partsOf(c.input));
				return partsOf(c.input, c.meta.unmapped).filter((part) => !found.has(part)).map((part) => ({ part, input: c.input }));
			});
			expect(hidden.filter(({ part, input }) => !input.includes(`${part.slice(part.indexOf('[') + 1, -1)}/.style`)).map(({ part }) => part)).toEqual([]);
		});

		// CircuiTikZ labels a source by its voltage or current, so its label key in the inventory starts with v or i.
		it('has every circuit with a source out of passive, and a source in every circuit of source', async () => {
			const { to } = JSON.parse(await readFile(join(repository, 'support', 'inventory.json'), 'utf8'));
			const sourced = (c) => partsOf(c.input, c.meta.unmapped).some((part) => part.startsWith('to[') && /^[vi]/.test(to[part.slice(3, -1)]?.label ?? ''));
			const cases = await loadBenchmark(repository);
			expect(cases.filter((c) => c.family === 'passive' && sourced(c)).map((c) => c.id)).toEqual([]);
			expect(cases.filter((c) => c.family === 'source' && !sourced(c)).map((c) => c.id)).toEqual([]);
		});

		it('has no case under tests/fixtures, src or the package', async () => {
			const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
			expect(manifest.files).not.toContain('benchmark');
			const cases = await loadBenchmark(repository);
			expect(cases.length).toBeGreaterThan(0);
		});
	});

	describe('the command', () => {
		const scratch = async () => {
			const directory = await mkdtemp(join(tmpdir(), 'benchmark-'));
			await cp(join(repository, 'benchmark'), join(directory, 'benchmark'), { recursive: true });
			return directory;
		};

		it('fails --check on a stale baseline, and writes it otherwise', async () => {
			const directory = await scratch();
			try {
				await writeFile(join(directory, 'benchmark/baseline.json'), '{}\n');
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual(['benchmark/baseline.json is stale; run bun run benchmark and commit the difference.']);
				expect(await main(directory, [], () => {})).toBe(0);
				expect(await readFile(join(directory, 'benchmark/baseline.json'), 'utf8')).toBe(await readFile(join(repository, 'benchmark/baseline.json'), 'utf8'));
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('prints each problem and writes nothing', async () => {
			const directory = await scratch();
			try {
				const [first] = await loadBenchmark(directory);
				const path = join(directory, `benchmark/${first.family}/${first.id}/meta.json`);
				await writeFile(path, JSON.stringify({ ...first.meta, split: first.meta.split === 'dev' ? 'holdout' : 'dev' }));
				const before = await readFile(join(directory, 'benchmark/baseline.json'), 'utf8');
				const lines = [];
				expect(await main(directory, [], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual([`${first.id} says split ${first.meta.split === 'dev' ? 'holdout' : 'dev'}, but its input hashes to ${first.meta.split}.`]);
				expect(await readFile(join(directory, 'benchmark/baseline.json'), 'utf8')).toBe(before);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('skips a stray file such as .DS_Store beside the families and the cases', async () => {
			const directory = await scratch();
			try {
				await writeFile(join(directory, 'benchmark/.DS_Store'), '');
				await writeFile(join(directory, 'benchmark/exe/.DS_Store'), '');
				expect(await main(directory, ['--check'], () => {})).toBe(0);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('refuses an unknown argument', async () => {
			const lines = [];
			expect(await main(repository, ['--write'], (line) => lines.push(line))).toBe(2);
			expect(lines).toEqual(['Usage: bun scripts/benchmark.mjs [--check]']);
		});
	});
});
