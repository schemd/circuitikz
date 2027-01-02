import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { Diagnostics } from '../src/diagnostics.js';
import { decimal, coordinate, isName, resolveCoordinates } from '../src/coordinates.js';
import { scan, textOf, through } from '../src/lexer.js';
import { optionsOf } from '../src/options.js';
import { parse } from '../src/parser.js';
import { LIMITS } from '../src/limits.js';
import type { ConvertCircuitikzOptions } from '../src/types.js';

const wrap = (text: string) => `\\begin{circuitikz}\n${text}\n\\end{circuitikz}`;
function read(text: string) {
	const diagnostics = new Diagnostics(false);
	const tokens = scan(text, diagnostics);
	const tree = parse(tokens, diagnostics);
	const segments = tree === undefined ? [] : resolveCoordinates(tree, diagnostics);
	return { diagnostics: diagnostics.sorted(), tree, segments, tokens };
}
const span = { start: 0, end: 1, line: 1, column: 1, endColumn: 2 };
const NODE = '\\node is not supported; write node[SHAPE]{} right after a point of a \\draw path, or \\node[SHAPE] at (x,y) {}, where SHAPE is ground, sground, cground, circ, ocirc, not port, american not port, and port, american and port, or port, american or port, nand port, american nand port, nor port, american nor port, xor port, american xor port, xnor port, american xnor port, npn, nmos, njfet or nigbt.';

describe('span helpers', () => {
	it('joins same-line spans and clamps multiline spans to the first token', () => {
		const tokens = scan('a b\nccc', new Diagnostics(false));
		expect(through(tokens[0]!, tokens[1]!)).toEqual({ start: 0, end: 3, line: 1, column: 1, endColumn: 4 });
		expect(through(tokens[0]!, tokens[2]!)).toEqual({ start: 0, end: 7, line: 1, column: 1, endColumn: 2 });
	});
});

describe('exact decimals and names', () => {
	it.each([['0', 0], ['-0', 0], ['+0.00', 0], ['1', 100], ['-1.2cm', -120], ['+12.34', 1234], ['1.', 100], ['90071992547409.91', Number.MAX_SAFE_INTEGER]])('parses %s exactly', (text, value) => {
		const d = new Diagnostics(false);
		expect(decimal(text, span, d)).toBe(value);
		expect(d.items).toEqual([]);
	});

	it.each(['.5', 'cm', '1mm', '1e2', '1.2.3', '1 cm'])('rejects unsupported numeric form %s', (text) => {
		const d = new Diagnostics(false);
		expect(decimal(text, span, d)).toBeUndefined();
		expect(d.items).toEqual([{ code: 'unsupported', severity: 'error', message: `Coordinate value ${text} is not supported; use the documented CircuiTikZ subset instead.`, line: 1, column: 1, endColumn: 2 }]);
	});

	it.each(['1.000', '0.001cm'])('never rounds %s', (text) => {
		const d = new Diagnostics(false);
		expect(decimal(text, span, d)).toBeUndefined();
		expect(d.items).toEqual([{ code: 'syntax', severity: 'error', message: `${text} has more than two decimal places; use at most two decimal places without rounding.`, line: 1, column: 1, endColumn: 2 }]);
	});

	it.each(['9007199254740992', '90071992547410', '90071992547409.92'])('detects overflow in %s before rounding', (text) => {
		const d = new Diagnostics(false);
		expect(decimal(text, span, d)).toBeUndefined();
		expect(d.items).toEqual([{ code: 'limit', severity: 'error', message: 'The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.', line: 1, column: 1, endColumn: 2 }]);
	});

	it.each([['A', true], ['_a01', true], ['z', true], ['', false], ['1a', true], ['A.north', false], ['α', true], ['a\u0000', false]])('checks literal coordinate name %s', (text, expected) => {
		expect(isName(text)).toBe(expected);
	});

	it('rejects empty, polar, calculated and compound scalar coordinates', () => {
		for (const text of ['', '30:2', '$A$', 'A \\|- B']) {
			const d = new Diagnostics(false);
			const tokens = scan(text, d).slice(0, -1);
			expect(coordinate(tokens, 'absolute', span, d)).toBeUndefined();
			expect(d.items).toEqual([{ code: 'unsupported', severity: 'error', message: 'This coordinate form is not supported; use the documented CircuiTikZ subset instead.', line: 1, column: 1, endColumn: 2 }]);
		}
		for (const text of [',0', '1 2,0', '0,1,2']) {
			const d = new Diagnostics(false);
			expect(coordinate(scan(text, d).slice(0, -1), '+', span, d)).toBeUndefined();
			expect(d.items).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected a decimal coordinate with optional cm units; correct the statement before converting it.', line: 1, column: 1, endColumn: 2 }]);
		}
	});
});

describe('span-aware parser and resolver', () => {
	it('resolves literal numeric, hyphenated, spaced and Unicode TikZ names', () => {
		for (const name of ['1', 'top-A', 'start of chart', 'α😀']) {
			const result = read(wrap(`\\coordinate (${name}) at (1,2);\n\\draw (${name}) -- ++(1,0);`));
			expect(result.diagnostics).toEqual([]);
			expect(result.segments.map(({ from, to }) => [from, to])).toEqual([[{ x: 100, y: 200 }, { x: 200, y: 200 }]]);
		}
	});
	it('keeps AST operations, names, options and exact coordinates', () => {
		const result = read(wrap('\\coordinate (A) at (1cm,-2.50cm);\n\\draw[thick] (A) coordinate (B) to[R=$R_{1}$,l={a,b}] ++(2,0) |- +(0,1) -| (A);'));
		expect(result.diagnostics).toEqual([]);
		expect(result.tree?.statements.map((s) => s.kind)).toEqual(['coordinate', 'draw']);
		expect(result.tree?.statements[1]).toMatchObject({ keys: [{ name: 'thick', value: undefined }], elements: [
			{ kind: 'move', at: { kind: 'reference', name: 'A' } }, { kind: 'name', name: 'B' },
			{ kind: 'segment', operation: 'to', keys: [{ name: 'R' }, { name: 'l' }], at: { x: 200, y: 0, mode: '++' } },
			{ kind: 'segment', operation: '|-' }, { kind: 'segment', operation: '-|' }
		] });
		expect(result.segments.map(({ from, to }) => [from, to])).toEqual([
			[{ x: 100, y: -250 }, { x: 300, y: -250 }],
			[{ x: 300, y: -250 }, { x: 300, y: -150 }],
			[{ x: 300, y: -150 }, { x: 100, y: -250 }]
		]);
	});

	it('rejects cycle after to[...], which CircuiTikZ closes inside the component drawing', () => {
		const message = 'cycle after to[...] closes inside that component\'s drawing in CircuiTikZ; end the path at an explicit coordinate instead.';
		for (const operation of ['to[R]', 'to[short]']) {
			const result = read(wrap(`\\draw (0,0) ${operation} (2,0) -- (2,2) -- cycle;`));
			expect(result.tree?.statements[0]).toMatchObject({ elements: [{}, {}, {}, { kind: 'segment', operation: '--', at: { kind: 'cycle' } }] });
			expect(result.diagnostics).toEqual([{ code: 'unsupported', severity: 'error', message, line: 2, column: 32 + operation.length, endColumn: 37 + operation.length }]);
			expect(result.segments).toHaveLength(2);
		}
		// A move-to starts a fresh subpath of wires, which cycle closes exactly.
		const fresh = read(wrap('\\draw (0,0) to[R] (2,0) (2,1) -- (2,2) -- (0,2) -- cycle;'));
		expect(fresh.diagnostics).toEqual([]);
		expect(fresh.segments.at(-1)).toMatchObject({ from: { x: 0, y: 200 }, to: { x: 200, y: 100 } });
	});

	it('distinguishes + from ++ and moves the pen to both', () => {
		const plus = read(wrap('\\draw (0,0) -- +(1,0) -- +(0,1);'));
		const increment = read(wrap('\\draw (0,0) -- ++(1,0) -- ++(0,1);'));
		expect(plus.segments.map(({ to }) => to)).toEqual([{ x: 100, y: 0 }, { x: 0, y: 100 }]);
		expect(increment.segments.map(({ to }) => to)).toEqual([{ x: 100, y: 0 }, { x: 100, y: 100 }]);
		expect(plus.segments[1]?.from).toEqual({ x: 100, y: 0 });
	});

	it('resolves inline names, moves and cycles without edges for moves', () => {
		expect(read(wrap('\\draw (0,0) -- (2,0) -- cycle;')).segments.at(-1)?.to).toEqual({ x: 0, y: 0 });
		const result = read(wrap('\\draw (1,1) coordinate (A) -- ++(1,0) (0,0) -- (A) -- cycle;'));
		expect(result.diagnostics).toEqual([]);
		// `cycle` closes the current subpath, which the move to (0,0) started.
		expect(result.segments.map(({ from, to }) => [from, to])).toEqual([
			[{ x: 100, y: 100 }, { x: 200, y: 100 }],
			[{ x: 0, y: 0 }, { x: 100, y: 100 }],
			[{ x: 100, y: 100 }, { x: 0, y: 0 }]
		]);
	});

	it('detects relative arithmetic overflow on either axis', () => {
		for (const [point, offset] of [['90071992547409.91,0', '0.01,0'], ['0,-90071992547409.91', '0,-0.01']]) {
			const result = read(wrap(`\\draw (${point}) -- ++(${offset});`));
			expect(result.segments).toEqual([]);
			expect(result.diagnostics).toMatchObject([{ code: 'limit', message: 'The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.' }]);
		}
	});

	it('reports independent missing names within one path and resumes at an absolute point', () => {
		const result = read(wrap('\\draw (missing) coordinate (A) -- +(1,0) -- (other) -- (0,0) -- ++(2,0);'));
		expect(result.diagnostics).toEqual([
			{ code: 'reference', severity: 'error', message: 'Coordinate missing is not defined; define it before using it.', line: 2, column: 7, endColumn: 16 },
			{ code: 'reference', severity: 'error', message: 'Coordinate other is not defined; define it before using it.', line: 2, column: 45, endColumn: 52 }
		]);
		expect(result.segments.map(({ from, to }) => [from, to])).toEqual([[{ x: 0, y: 0 }, { x: 200, y: 0 }]]);
	});

	it('reports undefined and duplicate names at their definitions and uses', () => {
		const result = read(wrap('\\coordinate (A) at (0,0);\n\\coordinate (A) at (1,1);\n\\coordinate (B) at (missing);\n\\draw (other) -- (0,0);\n\\draw (0,0) coordinate (A);'));
		expect(result.diagnostics).toEqual([
			{ code: 'reference', severity: 'error', message: 'Coordinate A is already defined; give the second definition a different name.', line: 3, column: 14, endColumn: 15 },
			{ code: 'reference', severity: 'error', message: 'Coordinate missing is not defined; define it before using it.', line: 4, column: 20, endColumn: 29 },
			{ code: 'reference', severity: 'error', message: 'Coordinate other is not defined; define it before using it.', line: 5, column: 7, endColumn: 14 },
			{ code: 'reference', severity: 'error', message: 'Coordinate A is already defined; give the second definition a different name.', line: 6, column: 25, endColumn: 26 }
		]);
	});

	it('keeps a move in the middle of a path as a move, and cycle as a destination', () => {
		const result = read(wrap('\\draw (0,0) -- (1,0) (2,0) -- +(0,1) -- cycle;'));
		expect(result.diagnostics).toEqual([]);
		expect(result.tree?.statements[0]).toMatchObject({ elements: [
			{ kind: 'move', at: { x: 0, y: 0 } }, { kind: 'segment', operation: '--' },
			{ kind: 'move', at: { x: 200, y: 0, mode: 'absolute' } }, { kind: 'segment', at: { x: 0, y: 100, mode: '+' } },
			{ kind: 'segment', operation: '--', at: { kind: 'cycle' } }
		] });
	});

	it('reports an unresolved point once, not again at each name built on it', () => {
		const missing = { code: 'reference', severity: 'error', message: 'Coordinate missing is not defined; define it before using it.', line: 2, column: 20, endColumn: 29 };
		expect(read(wrap('\\coordinate (A) at (missing);\n\\draw (A) -- +(1,0) coordinate (B);\n\\draw (B) -- (2,0);')).diagnostics).toEqual([missing]);
		// A name defined from an unresolved point is still defined, so a second definition is reported.
		expect(read(wrap('\\coordinate (A) at (missing);\n\\coordinate (A) at (0,0);')).diagnostics).toEqual([
			missing,
			{ code: 'reference', severity: 'error', message: 'Coordinate A is already defined; give the second definition a different name.', line: 3, column: 14, endColumn: 15 }
		]);
		const overflow = read(wrap('\\draw (90071992547409.91,0) -- ++(0.01,0) coordinate (O);\n\\draw (O) -- (0,0);'));
		expect(overflow.diagnostics).toEqual([{ code: 'limit', severity: 'error', message: 'The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.', line: 2, column: 32, endColumn: 42 }]);
	});

	// Each expectation was read back from TikZ (tectonic, \pgfgetlastxy after each point).
	it.each([
		{ name: 'a relative \\coordinate starts from the origin', tex: '\\coordinate (P) at +(1,0);\n\\draw (P) -- (0,0);', from: { x: 100, y: 0 } },
		{ name: 'a statement does not inherit the previous one', tex: '\\draw (3,3) -- (4,4);\n\\coordinate (P) at ++(1,2);\n\\draw (P) -- (0,0);', from: { x: 100, y: 200 } },
		{ name: 'a path may start with a relative point', tex: '\\draw +(2,0) -- (5,5);', from: { x: 200, y: 0 } },
		{ name: '++ after cycle starts from the subpath start', tex: '\\draw (0,0) -- (1,0) -- (1,1) -- cycle -- ++(0,2);', to: { x: 0, y: 200 } },
		{ name: '+ after cycle keeps the subpath start as reference', tex: '\\draw (0,0) -- (1,0) -- (1,1) -- cycle -- +(0,2) -- +(1,0);', to: { x: 100, y: 0 } },
		{ name: 'coordinate (name) does not move the reference', tex: '\\draw (2,2) coordinate (N) -- +(1,0) -- +(0,1);', to: { x: 200, y: 300 } },
		{ name: 'a move resets the reference', tex: '\\draw (0,0) -- ++(1,0) (5,5) -- +(1,1);', to: { x: 600, y: 600 } },
		{ name: 'runs of spaces and a line break in a name are one space', tex: '\\coordinate (start of chart) at (7,7);\n\\draw (start   of chart) -- (start\nof chart);', from: { x: 700, y: 700 }, to: { x: 700, y: 700 } }
	])('resolves as TikZ does: $name', ({ tex, from, to }) => {
		const result = read(wrap(tex));
		expect(result.diagnostics).toEqual([]);
		if (from !== undefined) expect(result.segments.at(-1)?.from).toEqual(from);
		if (to !== undefined) expect(result.segments.at(-1)?.to).toEqual(to);
	});

	const notDefined = (name: string, line: number, column: number) => ({ code: 'reference', severity: 'error', message: `Coordinate ${name} is not defined; define it before using it.`, line, column, endColumn: column + name.length + 2 });
	it.each([
		{ name: 'a use before a later definition in the same path', tex: '\\draw (A) -- (0,0) coordinate (A) -- (1,0);', diagnostics: [notDefined('A', 2, 7)], segments: [[{ x: 0, y: 0 }, { x: 100, y: 0 }]] },
		{ name: 'a use before a later \\coordinate', tex: '\\draw (B) -- (0,0);\n\\coordinate (B) at (1,1);\n\\draw (B) -- (0,0);', diagnostics: [notDefined('B', 2, 7)], segments: [[{ x: 100, y: 100 }, { x: 0, y: 0 }]] },
		{ name: 'relative points after an unresolved start, until an absolute one', tex: '\\draw (missing) -- +(1,0) -- ++(1,0) -- (2,2) -- +(1,0);', diagnostics: [notDefined('missing', 2, 7)], segments: [[{ x: 200, y: 200 }, { x: 300, y: 200 }]] },
		{ name: 'cycle back to an unresolved subpath start', tex: '\\draw (missing) -- (1,0) -- (1,1) -- cycle;', diagnostics: [notDefined('missing', 2, 7)], segments: [[{ x: 100, y: 0 }, { x: 100, y: 100 }]] },
		{ name: 'cycle straight after the move-to', tex: '\\draw (1,1) -- cycle;', diagnostics: [], segments: [[{ x: 100, y: 100 }, { x: 100, y: 100 }]] },
		{ name: 'a corner operation to a relative point', tex: '\\draw (1,0) |- ++(1,1) -| +(-1,1);', diagnostics: [], segments: [[{ x: 100, y: 0 }, { x: 200, y: 100 }], [{ x: 200, y: 100 }, { x: 100, y: 200 }]] },
		{ name: 'a Unicode name, defined inline and reused', tex: '\\draw (1,2) coordinate (α😀) -- (0,0);\n\\draw (α😀) -- ++(1,0);', diagnostics: [], segments: [[{ x: 100, y: 200 }, { x: 0, y: 0 }], [{ x: 100, y: 200 }, { x: 200, y: 200 }]] }
	])('resolution edge case: $name', ({ tex, diagnostics, segments }) => {
		const result = read(wrap(tex));
		expect(result.diagnostics).toEqual(diagnostics);
		expect(result.segments.map(({ from, to }) => [from, to])).toEqual(segments);
	});

	// Read back from TikZ (tectonic) with both (AB) at (1,2) and (A B) at (3,4) defined.
	it.each([
		{ name: 'a comment joins the two lines', tex: '(A% comment\nB)', at: { x: 100, y: 200 } },
		{ name: 'leading blanks after a comment are dropped', tex: '(A% comment\n   \tB)', at: { x: 100, y: 200 } },
		{ name: 'two comment lines still join', tex: '(A%\n%\nB)', at: { x: 100, y: 200 } },
		{ name: 'a space before the comment is kept', tex: '(A % comment\nB)', at: { x: 300, y: 400 } },
		{ name: 'a plain line break is a space', tex: '(A\nB)', at: { x: 300, y: 400 } }
	])('reads a name across lines as TeX does: $name', ({ tex, at }) => {
		const result = read(wrap(`\\coordinate (AB) at (1,2);\n\\coordinate (A B) at (3,4);\n\\draw ${tex} -- (0,0);`));
		expect(result.diagnostics).toEqual([]);
		expect(result.segments.at(-1)?.from).toEqual(at);
	});

	it('joins a commented line break in inline names and option keys too', () => {
		const result = read(wrap('\\draw (1,1) coordinate (A%\nB) -- (0,0);\n\\draw (AB) -- (2,2);\n\\draw (0,0) to[american%\n resistor] (1,0);'));
		expect(result.diagnostics).toEqual([]);
		expect(result.segments[1]?.from).toEqual({ x: 100, y: 100 });
		expect(result.tree?.statements[2]).toMatchObject({ elements: [{}, { keys: [{ name: 'americanresistor' }] }] });
	});

	it.each([
		{ name: 'a duplicate name', tex: '\\coordinate (A) at (0,0);\n\\coordinate (A) at (1,1);', messages: ['Coordinate A is already defined; give the second definition a different name.'] },
		{ name: 'cycle after to[...]', tex: '\\draw (0,0) to[R] (1,0) -- cycle;', messages: ['cycle after to[...] closes inside that component\'s drawing in CircuiTikZ; end the path at an explicit coordinate instead.'] },
		{ name: 'a relative overflow', tex: '\\draw (90071992547409.91,0) -- ++(0.01,0);', messages: ['The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.'] },
		// An unfinished last statement is dropped, so its names are not resolved and add nothing.
		{ name: 'an unfinished last statement', tex: '\\draw (missing) -- (0,0', messages: ['Expected ); correct the statement before converting it.'] }
	])('keeps coordinate diagnostics when the environment end is missing: $name', ({ tex, messages }) => {
		const result = read(`\\begin{circuitikz}\n${tex}\n`);
		expect(result.diagnostics.map((d) => d.message)).toEqual([...messages, 'Expected \\end{circuitikz}; correct the statement before converting it.']);
	});

	// Read back from tectonic: TeX reads a blank line as \par, which ends the paragraph. TikZ skips it
	// between statements and between the parts of a path, and stops with “Paragraph ended before …
	// was complete” inside an option list or a coordinate (R-4.1.3).
	const series = '\\draw (0,0) to[R] (2,0) -- (2,2);';
	it.each([
		{ name: 'before the environment', text: '\n\n' + wrap(series) },
		{ name: 'between statements', text: wrap('\\coordinate (A) at (0,0)\n\n;\n\n\n\\draw (A) to[R] (2,0) -- (2,2);') },
		{ name: 'before the environment end and after it', text: wrap(series + '\n') + '\n\n' },
		{ name: 'after \\draw and after its options', text: wrap('\\draw\n\n[thick]\n\n(0,0) to[R] (2,0) -- (2,2);') },
		{ name: 'between the parts of a path', text: wrap('\\draw (0,0)\n\nto[R] (2,0)\n  \n-- (2,2)\n\n;') },
		{ name: 'a comment line between them', text: wrap('\\draw (0,0) to[R] (2,0)%\n\n-- (2,2);') },
		{ name: 'written as \\par', text: wrap('\\draw (0,0) \\par to[R] (2,0) -- (2,2);') }
	])('skips a paragraph break $name, as TikZ does', ({ text }) => {
		const result = read(text);
		expect(result.diagnostics).toEqual([]);
		expect(result.segments.map(({ from, to }) => [from, to])).toEqual([[{ x: 0, y: 0 }, { x: 200, y: 0 }], [{ x: 200, y: 0 }, { x: 200, y: 200 }]]);
	});

	const unclosedOptions = 'Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.';
	it.each([
		{ name: 'in an environment option value', text: '\\begin{circuitikz}[voltage dir=\n\nRP]', expected: unclosedOptions },
		{ name: 'in an environment option name', text: '\\begin{circuitikz}[voltage\n\ndir=RP]', expected: unclosedOptions },
		{ name: 'after a comment in an option', text: '\\begin{circuitikz}[voltage dir=%\n\nRP]', expected: unclosedOptions },
		{ name: 'after the last environment option', text: '\\begin{circuitikz}[voltage dir=RP,\n  \t\n]', expected: unclosedOptions },
		{ name: 'in \\draw options', text: '\\begin{circuitikz}\\draw[\n\nthick] (0,0) to[R] (2,0);', expected: unclosedOptions },
		{ name: 'in to[...]', text: '\\begin{circuitikz}\\draw (0,0) to[R,\n\nl=x] (2,0);', expected: unclosedOptions },
		{ name: 'in a braced label', text: '\\begin{circuitikz}\\draw (0,0) to[R,l={a\n\nb}] (2,0);', expected: unclosedOptions },
		{ name: 'in a coordinate', text: '\\begin{circuitikz}\\draw (0,\n\n0) to[R] (2,0);', expected: 'Expected ); correct the statement before converting it.' },
		{ name: 'in a coordinate name', text: '\\begin{circuitikz}\\coordinate (a\n\nb) at (0,0);', expected: 'Expected ); correct the statement before converting it.' },
		{ name: 'in an inline name', text: '\\begin{circuitikz}\\draw (0,0) coordinate (a\n\nb) to[R] (2,0);', expected: 'Expected ); correct the statement before converting it.' },
		{ name: 'before a segment\'s coordinate', text: '\\begin{circuitikz}\\draw (0,0) --\n\n(2,0);', expected: 'Expected (; correct the statement before converting it.' },
		{ name: 'before at', text: '\\begin{circuitikz}\\coordinate (a)\n\nat (0,0);', expected: 'Expected at; correct the statement before converting it.' },
		{ name: 'before the options of to[...]', text: '\\begin{circuitikz}\\draw (0,0) to\n\n[R] (2,0);', expected: 'Expected [; correct the statement before converting it.' },
		{ name: 'before the options of a node', text: '\\begin{circuitikz}\\draw (0,0) node\n\n[ground]{};', expected: 'Expected [; correct the statement before converting it.' },
		{ name: 'before the options of \\node', text: '\\begin{circuitikz}\\node\n\n[not port] at (0,0) {};', expected: 'Expected [; correct the statement before converting it.' }
	])('stops at a paragraph break $name, as TeX does', ({ text, expected }) => {
		const result = convertCircuitikz(text + '\n\\draw (0,0) to[R] (0,2);\n\\end{circuitikz}');
		expect(result.ok).toBe(false);
		expect(result.source).toBeUndefined();
		expect(result.diagnostics[0]).toEqual({ code: 'syntax', severity: 'error', message: expected, line: 2, column: 1, endColumn: text.includes(' \t\n') ? 4 : 1 });
	});

	it('keeps names case-sensitive', () => {
		expect(read(wrap('\\coordinate (a) at (1,1);\n\\draw (A) -- (0,0);')).diagnostics).toEqual([
			{ code: 'reference', severity: 'error', message: 'Coordinate A is not defined; define it before using it.', line: 3, column: 7, endColumn: 10 }
		]);
	});

	it('does not let errors in one statement hide the next statement', () => {
		const result = read(wrap('\\draw (0,0) to[R] (1,;\n\\node {a;b};\n\\draw (0,0) arc (1,1);\n\\coordinate (A) at (missing);'));
		expect(result.diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected ); correct the statement before converting it.', line: 2, column: 22, endColumn: 23 },
			{ code: 'unsupported', severity: 'error', message: NODE, line: 3, column: 1, endColumn: 6 },
			{ code: 'unsupported', severity: 'error', message: 'arc is not supported; use the documented CircuiTikZ subset instead.', line: 4, column: 13, endColumn: 16 },
			{ code: 'reference', severity: 'error', message: 'Coordinate missing is not defined; define it before using it.', line: 5, column: 20, endColumn: 29 }
		]);
	});

	it.each(['', '\\begin{tikzpicture}\\end{tikzpicture}', 'text ' + wrap('')])('requires exactly one environment: %s', (text) => {
		expect(read(text).diagnostics).toEqual([{ code: 'unsupported', severity: 'error', message: 'Pass a single \\begin{circuitikz} … \\end{circuitikz} environment, with only whitespace or comments outside it.', line: 1, column: 1, endColumn: text === '' ? 1 : text.startsWith('text') ? 5 : 7 }]);
	});

	it('accepts surrounding comments and reports trailing environments', () => {
		expect(read('% before\r' + wrap('') + '% after').diagnostics).toEqual([]);
		expect(read(wrap('') + '\n' + wrap('')).diagnostics).toEqual([{ code: 'unsupported', severity: 'error', message: 'Pass a single \\begin{circuitikz} … \\end{circuitikz} environment, with only whitespace or comments outside it.', line: 4, column: 1, endColumn: 7 }]);
	});

	it('reports unterminated input and missing semicolons at the last token end', () => {
		expect(read('\\begin{circuitikz}\\coordinate (').diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected a literal coordinate name; correct the statement before converting it.', line: 1, column: 32, endColumn: 32 },
			{ code: 'syntax', severity: 'error', message: 'Expected \\end{circuitikz}; correct the statement before converting it.', line: 1, column: 32, endColumn: 32 }
		]);
		expect(read('\\begin{circuitikz}').diagnostics).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected \\end{circuitikz}; correct the statement before converting it.', line: 1, column: 19, endColumn: 19 }]);
		expect(read(wrap('\\draw (0,0) -- (1,0)')).diagnostics).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected ; at the end of the statement; correct the statement before converting it.', line: 2, column: 21, endColumn: 21 }]);
	});

	it.each([
		'\\draw[=red] (0,0);',
		'\\draw[color={red] (0,0);', '\\draw[color=$red] (0,0);', '\\draw[color=red}];',
		'\\draw[color=[red]] (0,0);', '\\draw (0,0) to (1,0);',
		'\\draw (0,0) to[=R] (1,0);', '\\coordinate A at (0,0);', '\\coordinate (A.north) at (0,0);',
		'\\coordinate (A at (0,0);', '\\coordinate (A) (0,0);', '\\coordinate (A) at foo;',
		'\\draw (0,0) coordinate (A.north);', '\\draw (0,0) coordinate A;', '\\draw (0,0) -- ((0,0));',
		'\\draw (0,0) -- (0.001,0);', '\\draw (0,0) to[R] (x);', '\\draw (0,0) -- (x);',
		'\\draw (0,0) \\fill {};', '\\draw (0,0) -- (1,0) \\draw (0,0);', '\\node }{a;b};'
		, '\\draw ;', '\\draw (0,0) (bad.anchor);', '\\coordinate ('
		, '\\draw cycle;', '\\coordinate (A) at cycle;'
	])('rejects malformed or unsupported input with no exception: %s', (statement) => {
		const result = read(wrap(statement));
		expect(result.diagnostics.length).toBeGreaterThan(0);
		for (const d of result.diagnostics) expect(d.severity).toBe('error');
	});

	it('rejects malformed environment options before parsing statements', () => {
		expect(read('\\begin{circuitikz}[=x]\\end{circuitikz}').diagnostics).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected an option name before =; correct the statement before converting it.', line: 1, column: 20, endColumn: 21 }]);
	});

	it('ignores empty option entries as pgfkeys does', () => {
		expect(read('\\begin{circuitikz}[]\\end{circuitikz}')).toMatchObject({ diagnostics: [], tree: { keys: [] } });
		expect(read(wrap('\\draw[,thick,] (0,0) to[R,] (1,0) to[] (2,0);'))).toMatchObject({ diagnostics: [], tree: { statements: [{
			keys: [{ name: 'thick' }], elements: [{ kind: 'move' }, { keys: [{ name: 'R' }] }, { keys: [] }] }] } });
	});

	it('skips a statement command inside braces while recovering', () => {
		expect(read(wrap('\\draw (0,0) foo {\\draw (1,1)};\n\\draw (0,0) arc (1,1);')).diagnostics).toEqual([
			{ code: 'unsupported', severity: 'error', message: 'foo is not supported; use the documented CircuiTikZ subset instead.', line: 2, column: 13, endColumn: 16 },
			{ code: 'unsupported', severity: 'error', message: 'arc is not supported; use the documented CircuiTikZ subset instead.', line: 3, column: 13, endColumn: 16 }
		]);
	});

	it('reads a statement command inside option braces as option text', () => {
		expect(read(wrap('\\draw[l={\\draw}] (0,0);')).diagnostics).toEqual([]);
		expect(read(wrap('\\draw[l={\\draw}] (0,0);')).tree?.statements[0]).toMatchObject({ keys: [{ name: 'l' }] });
	});

	describe('a statement left open never swallows the next one', () => {
		const open = [
			'\\draw (0,0) -- (1,0', '\\draw (0,0) -- +(1', '\\draw (0,0', '\\draw (0,0) coordinate (B',
			'\\coordinate (A', '\\coordinate (A) at (0,0', '\\draw[color=red', '\\draw (0,0) to[R'
		];
		const next = [
			{ text: '\\draw (0,0) arc (1,1);', message: 'arc is not supported; use the documented CircuiTikZ subset instead.', column: 13, endColumn: 16 },
			{ text: '\\coordinate (B.north) at (0,0);', message: 'Coordinate name B.north is not supported; use the documented CircuiTikZ subset instead.', column: 14, endColumn: 21 }
		];
		const separators = [{ name: 'LF', text: '\n', line: 3 }, { name: 'CRLF', text: '\r\n', line: 3 }, { name: 'a comment line', text: '\n% between\n', line: 4 }, { name: 'a blank line', text: '\n\n', line: 4 }];
		const cases = open.flatMap((broken) => next.flatMap((following) => separators.map((separator) => ({ broken, following, separator }))));
		it.each(cases)('$broken, then $following.text after $separator.name', ({ broken, following, separator }) => {
			const result = read(`\\begin{circuitikz}\n${broken}${separator.text}${following.text}\n\\end{circuitikz}`);
			// The open statement gives exactly one error, on its own line or where the next command starts.
			expect(result.diagnostics).toHaveLength(2);
			expect(result.diagnostics[0]?.code).toBe('syntax');
			expect(result.diagnostics[1]).toEqual({ code: 'unsupported', severity: 'error', message: following.message, line: separator.line, column: following.column, endColumn: following.endColumn });
		});
	});

	it('keeps an unclosed brace group open to the environment end, as TeX groups it', () => {
		// The second \\draw is inside the group, so it is option text, not a statement.
		expect(read(wrap('\\draw[l={x] (0,0);\n\\draw (0,0) arc (1,1);')).diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', line: 4, column: 1, endColumn: 5 }
		]);
	});

	it('resynchronises at the next statement after a missing semicolon', () => {
		expect(read(wrap('\\draw (0,0) -- (1,0)\n\\draw (0,0) -- (x);')).diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected ; at the end of the statement; correct the statement before converting it.', line: 2, column: 21, endColumn: 21 },
			{ code: 'reference', severity: 'error', message: expect.stringContaining('x'), line: 3, column: 16, endColumn: 19 }
		]);
		expect(read(wrap('\\draw (0,0) -- (1,0)\n\\node {x};')).diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected ; at the end of the statement; correct the statement before converting it.', line: 2, column: 21, endColumn: 21 },
			{ code: 'unsupported', severity: 'error', message: NODE, line: 3, column: 1, endColumn: 6 }
		]);
		// A command that starts no statement here is the next statement too, not part of the broken one.
		expect(read(wrap('\\draw (0,0) -- (1,0)\n\\path (0,0);')).diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: 'Expected ; at the end of the statement; correct the statement before converting it.', line: 2, column: 21, endColumn: 21 },
			{ code: 'unsupported', severity: 'error', message: '\\path is not supported; use the documented CircuiTikZ subset instead.', line: 3, column: 1, endColumn: 6 }
		]);
	});

	it('leaves a statement at a broken point in the middle of its path', () => {
		const { diagnostics, tree } = read(wrap('\\draw (0,0) (3;\n\\draw (0,0) -- (1,0);'));
		expect(diagnostics).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected ); correct the statement before converting it.', line: 2, column: 15, endColumn: 16 }]);
		expect(tree?.statements).toHaveLength(1);
	});

	it('preserves word boundaries in option keys and values', () => {
		const d = new Diagnostics(false);
		expect(textOf(scan('american resistor=l^', d).slice(0, -1))).toBe('american resistor=l^');
		expect(read(wrap('\\draw (0,0) to[american resistor=100,l^=x] (2,0);')).tree).toMatchObject({ statements: [{ elements: [
			{ kind: 'move' }, { keys: [{ name: 'american resistor' }, { name: 'l^' }] }
		] }] });
	});

	it('enforces statement, path element and component budgets at the boundary', () => {
		const statements = (n: number) => '\\draw (0,0);'.repeat(n);
		expect(read(wrap(statements(LIMITS.statements))).diagnostics).toEqual([]);
		expect(read(wrap(statements(LIMITS.statements + 1))).diagnostics.at(-1)?.message).toBe('The statements limit is 1024; split the circuit across several documents.');
		const paths = (n: number) => '\\draw (0,0)' + ' -- (0,0)'.repeat(n - 1) + ';';
		expect(read(wrap(paths(LIMITS.pathElements))).diagnostics).toEqual([]);
		expect(read(wrap(paths(LIMITS.pathElements + 1))).diagnostics.at(-1)?.message).toBe('The path elements per statement limit is 4096; split the path into several \\draw statements.');
		const components = (n: number) => '\\draw (0,0)' + ' to[R] (1,0)'.repeat(n) + ';';
		expect(read(wrap(components(LIMITS.components))).diagnostics).toEqual([]);
		expect(read(wrap(components(LIMITS.components + 1))).diagnostics.at(-1)?.message).toBe('The components limit is 512; split the circuit across several documents.');
		expect(read(wrap('\\draw (0,0)' + ' to[short] (1,0)'.repeat(LIMITS.components + 1) + ';')).diagnostics).toEqual([]);
		expect(read(wrap('\\draw (0,0)' + ' to[open] (1,0)'.repeat(LIMITS.components + 1) + ';')).diagnostics).toEqual([]);
	});
});

describe('node[ground]{} at a point of a path (R-4.3.2)', () => {
	const grounds = (body: string) => {
		const result = read(wrap(body));
		expect(result.diagnostics, body).toEqual([]);
		return result.segments.filter((s) => s.operation === 'node').map(({ from, to, span }) => [from, to, `${span.column}-${span.endColumn}`]);
	};
	const NOT = (construct: string) => `${construct} is not supported; write node[SHAPE]{} right after a point of a \\draw path, or \\node[SHAPE] at (x,y) {}, where SHAPE is ground, sground, cground, circ, ocirc, not port, american not port, and port, american and port, or port, american or port, nand port, american nand port, nor port, american nor port, xor port, american xor port, xnor port, american xnor port, npn, nmos, njfet or nigbt.`;

	it('keeps the ground at the node token and leaves the current point where it was', () => {
		const result = read(wrap('\\draw (0,0) to[R] (2,0) node[ground]{} to[C] (4,0);'));
		expect(result.diagnostics).toEqual([]);
		expect(result.tree?.statements[0]).toMatchObject({ elements: [
			{ kind: 'move' }, { kind: 'segment', operation: 'to' }, { kind: 'node', shape: 'ground', span: { line: 2, column: 25, endColumn: 29 } }, { kind: 'segment', operation: 'to' }
		] });
		expect(result.segments.map(({ operation, from, to }) => [operation, from, to])).toEqual([
			['to', { x: 0, y: 0 }, { x: 200, y: 0 }],
			['node', { x: 200, y: 0 }, { x: 200, y: 0 }],
			['to', { x: 200, y: 0 }, { x: 400, y: 0 }]
		]);
		// The vertex a ground makes is named by its point, as any other vertex is.
		expect(result.segments[1]).toMatchObject({ fromSpan: { column: 19, endColumn: 24 }, toSpan: { column: 19, endColumn: 24 } });
	});

	it.each([
		['after the first point', '\\draw (1,1) node[ground]{} -- (2,1);', { x: 100, y: 100 }, '13-17'],
		['after ++', '\\draw (0,0) -- ++(1,0) node[ground]{};', { x: 100, y: 0 }, '24-28'],
		['after +, at the point it drew to', '\\draw (1,0) -- +(1,0) node[ground]{} -- +(0,1);', { x: 200, y: 0 }, '23-27'],
		['after a named coordinate', '\\coordinate (a) at (3,0);\n\\draw (a) node[ground]{} -- (3,1);', { x: 300, y: 0 }, '11-15'],
		['after cycle', '\\draw (0,0) -- (1,0) -- (1,1) -- cycle node[ground]{};', { x: 0, y: 0 }, '40-44'],
		['after coordinate (name)', '\\draw (0,0) -- (1,0) coordinate (b) node[ground]{};', { x: 100, y: 0 }, '37-41'],
		['with spaces between its parts', '\\draw (0,0) -- (1,0) node [ ground ] { };', { x: 100, y: 0 }, '22-26'],
		['with an empty option entry', '\\draw (0,0) -- (1,0) node[ground,]{};', { x: 100, y: 0 }, '22-26'],
		['before a paragraph break', '\\draw (0,0) -- (1,0) node[ground]{}\n\n-- (1,1);', { x: 100, y: 0 }, '22-26']
	])('reads a ground %s', (_, body, at, columns) => {
		expect(grounds(body)).toEqual([[at, at, columns]]);
	});

	it.each(['ground', 'sground', 'cground'])('reads node[%s]{} as a ground of that shape', (shape) => {
		const result = read(wrap(`\\draw (0,0) -- (1,0) node[${shape}]{};`));
		expect(result.diagnostics).toEqual([]);
		expect(result.tree?.statements[0]).toMatchObject({ elements: [{ kind: 'move' }, { kind: 'segment' }, { kind: 'node', shape }] });
	});

	it('reads two grounds at one point, which the graph then joins with a junction', () => {
		expect(grounds('\\draw (0,0) -- (1,0) node[ground]{} node[ground]{};')).toEqual([
			[{ x: 100, y: 0 }, { x: 100, y: 0 }, '22-26'], [{ x: 100, y: 0 }, { x: 100, y: 0 }, '37-41']
		]);
	});

	it.each([
		['a node with no options', '\\draw (0,0) node{};', 'unsupported', NOT('node'), 13, 17],
		['a node with empty options', '\\draw (0,0) node[]{};', 'unsupported', NOT('node'), 13, 17],
		['a node placed with at', '\\draw (0,0) node at (1,0) [ground] {};', 'unsupported', NOT('node'), 13, 17],
		['a node placed with at after its options', '\\draw (0,0) node[ground] at (1,0) {};', 'unsupported', NOT('node'), 13, 17],
		['a paragraph break after node', '\\draw (0,0) node\n\n[ground]{};', 'syntax', 'Expected [; correct the statement before converting it.', 1, 1, 3],
		['a node name before the options', '\\draw (0,0) node (g) [ground] {};', 'unsupported', NOT('Node name'), 18, 19],
		['a node name after the options', '\\draw (0,0) node[ground] (g) {};', 'unsupported', NOT('Node name'), 26, 27],
		['another ground shape', '\\draw (0,0) node[rground]{};', 'unsupported', NOT('Node option rground'), 18, 25],
		['a ground shape core cannot draw', '\\draw (0,0) node[tground]{};', 'unsupported', NOT('Node option tground'), 18, 25],
		['a name every object inherits', '\\draw (0,0) node[constructor]{};', 'unsupported', NOT('Node option constructor'), 18, 29],
		['two ground shapes', '\\draw (0,0) node[sground, cground]{};', 'unsupported', NOT('Node option cground'), 27, 34],
		['a key beside ground', '\\draw (0,0) node[ground, red]{};', 'unsupported', NOT('Node option red'), 26, 29],
		['a key before ground', '\\draw (0,0) node[scale=2, ground]{};', 'unsupported', NOT('Node option scale'), 18, 23],
		['ground written twice', '\\draw (0,0) node[ground, ground]{};', 'unsupported', NOT('Node option ground'), 26, 32],
		['ground given a value', '\\draw (0,0) node[ground=1]{};', 'unsupported', NOT('Node option ground'), 18, 24],
		['text in the braces', '\\draw (0,0) node[ground]{GND};', 'unsupported', NOT('Node text'), 26, 29],
		['math in the braces', '\\draw (0,0) node[ground]{$V$};', 'unsupported', NOT('Node text'), 26, 27],
		['a semicolon in the braces', '\\draw (0,0) node[ground]{;};', 'unsupported', NOT('Node text'), 26, 27],
		['an option list left open', '\\draw (0,0) node[ground;', 'syntax', 'Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', 24, 25],
		['no braces', '\\draw (0,0) node[ground];', 'syntax', 'Expected {; correct the statement before converting it.', 25, 26],
		['a paragraph break before the braces', '\\draw (0,0) node[ground]\n\n{};', 'syntax', 'Expected {; correct the statement before converting it.', 1, 1, 3],
		['a paragraph break in the braces', '\\draw (0,0) node[ground]{\n\n};', 'syntax', 'Expected }; correct the statement before converting it.', 1, 1, 3],
		['a semicolon and more text in the braces', '\\draw (0,0) node[ground]{a;b} -- (1,0);', 'unsupported', NOT('Node text'), 26, 27],
		['nested braces in the braces', '\\draw (0,0) node[ground]{{;}};', 'unsupported', NOT('Node text'), 26, 27],
		['a node between an operation and its point', '\\draw (0,0) -- node[ground]{} (1,0);', 'syntax', 'Expected (; correct the statement before converting it.', 16, 20],
		['a node before the first point', '\\draw node[ground]{} (0,0);', 'syntax', 'Expected (; correct the statement before converting it.', 7, 11],
		['the \\node statement with no shape', '\\node at (0,0) {};', 'unsupported', NOT('\\node'), 1, 6]
	] as [string, string, string, string, number, number, number?][])('refuses %s, at the token that makes it one', (_, body, code, message, column, endColumn, line = 2) => {
		const result = read(wrap(`${body}\n\\draw (5,5) -- (6,5) node[ground]{};`));
		expect(result.diagnostics).toEqual([{ code, severity: 'error', message, line, column, endColumn }]);
		// The next statement still parses, with its ground (R-4.2.3).
		expect(result.tree?.statements.at(-1)).toMatchObject({ elements: [{ kind: 'move' }, { kind: 'segment' }, { kind: 'node' }] });
	});

	it.each(['\\draw', '\\coordinate (a) at'])('ends braces left open at the %s that starts the next statement, which still parses', (next) => {
		const result = read(wrap(`\\draw (0,0) to[R] (2,0) node[ground]{\n${next} (2,0) to[C] (4,0);`.replace('(a) at (2,0) to[C] (4,0)', '(a) at (2,0)')));
		expect(result.diagnostics).toEqual([{ code: 'syntax', severity: 'error', message: 'Expected }; correct the statement before converting it.', line: 3, column: 1, endColumn: next === '\\draw' ? 6 : 12 }]);
		expect(result.tree?.statements.map((s) => s.kind)).toEqual([next === '\\draw' ? 'draw' : 'coordinate']);
	});

	// #38: node text whose braces never close ends at the next statement's command, which is still reported.
	it.each([
		['\\draw', '\\draw (1,0) circle (1);', 'unsupported', 'circle is not supported; use the documented CircuiTikZ subset instead.', 13, 19],
		['\\coordinate', '\\coordinate (q) at ;', 'syntax', 'Expected (; correct the statement before converting it.', 20, 21]
	])('ends node text left open at the %s after it, whose own error is still reported', (_, next, code, message, column, endColumn) => {
		const result = convertCircuitikz(wrap(`\\draw (0,0) node[ground]{X\n${next}`));
		expect(result.diagnostics).toEqual([
			{ code: 'unsupported', severity: 'error', message: NOT('Node text'), line: 2, column: 26, endColumn: 27 },
			{ code, severity: 'error', message, line: 3, column, endColumn }
		]);
		expect(result.source).toBeUndefined();
		expect(result.sourceMap).toEqual([]);
	});

	it('skips closed node text, nested braces and semicolons included, to its own closing brace', () => {
		// Stopping at the inner } would read W as a statement; never stopping would hide \fill.
		const result = convertCircuitikz(wrap('\\draw (0,0) node[ground]{X{Y;}Z;W}; \\fill (0,0);\n\\draw (1,0) circle (1);'));
		expect(result.diagnostics.map((d) => `${d.line}:${d.column}`)).toEqual(['2:26', '2:37', '3:13']);
		expect(result.source).toBeUndefined();
		expect(result.sourceMap).toEqual([]);
	});

	// #38: a command inside closed node text is text; it neither defines nor ends anything outside.
	it.each([
		['a command inside nested text, then a use of its name', '\\draw (0,0) node[ground]{X{\\coordinate (a) at (0,0);}Z};\n\\draw (a) to[R] (2,0);', ['2:26 Node text', '3:7 Coordinate a']],
		['a command inside nested text, then a definition of its name', '\\draw (0,0) node[ground]{X{\\coordinate (a) at (0,0);}Z};\n\\coordinate (a) at (1,0);', ['2:26 Node text']],
		['a command first in the text, then a use of its name', '\\draw (0,0) node[ground]{\\coordinate (a) at (0,0);};\n\\draw (a) to[R] (2,0);', ['2:26 Node text', '3:7 Coordinate a']],
		['a command first in the text, then a definition of its name', '\\draw (0,0) node[ground]{\\coordinate (a) at (0,0);};\n\\coordinate (a) at (1,0);', ['2:26 Node text']],
		['another option, then text left open', '\\draw (0,0) node[ground,red]{X\n\\draw (1,0) circle (1);', ['2:25 Node option red', '3:13 circle']],
		['a name, then text left open', '\\draw (0,0) node(n)[ground]{X\n\\draw (1,0) circle (1);', ['2:17 Node name', '3:13 circle']],
		['a closed group inside text left open', '\\draw (0,0) node[ground]{X{Y}\n\\draw (1,0) circle (1);', ['2:26 Node text', '3:13 circle']],
		['a blank line first in the text, then a use of its name', '\\draw (0,0) node[ground]{\n\n\\coordinate (a) at (0,0);};\n\\draw (a) to[R] (2,0);', ['3:1 Expected }; correct the statement before converting it.', '5:7 Coordinate a']],
		['a blank line first in the text, then a definition of its name', '\\draw (0,0) node[ground]{\n\n\\coordinate (a) at (0,0);};\n\\coordinate (a) at (1,0);', ['3:1 Expected }; correct the statement before converting it.']],
		['\\par first in the text, then a use of its name', '\\draw (0,0) node[ground]{\\par \\coordinate (a) at (0,0);};\n\\draw (a) to[R] (2,0);', ['2:26 Expected }; correct the statement before converting it.', '3:7 Coordinate a']],
		['\\par first in the text, then a definition of its name', '\\draw (0,0) node[ground]{\\par \\coordinate (a) at (0,0);};\n\\coordinate (a) at (1,0);', ['2:26 Expected }; correct the statement before converting it.']],
		['a closed group holding a command inside text left open, then a use of its name', '\\draw (0,0) node[ground]{X{\\coordinate (a) at (0,0);}\n\\draw (a) to[R] (2,0);', ['2:26 Node text', '3:7 Coordinate a']],
		['a closed group holding an inline name inside text left open, then a definition of it', '\\draw (0,0) node[ground]{X{\\draw (0,0) coordinate (a);}\n\\coordinate (a) at (1,0);', ['2:26 Node text']],
		['a blank line in a braced option value, then a use of a name defined inside it', '\\draw (0,0) node[ground={x\n\n\\coordinate (a) at (0,0);}]{};\n\\draw (a) to[R] (3,0);', ['3:1 Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', '5:7 Coordinate a']],
		['semicolons in text left open, then a statement with its own error', '\\draw (0,0) node[ground]{a; b; to[R] (1,1); c\n\\draw (1,0) circle (1);', ['2:26 Node text', '3:13 circle']],
		['semicolons in a path argument left open, then a statement with its own error', '\\draw (0,0) circle {r; s, t; u\n\\draw (1,0) circle (1);', ['2:13 circle', '3:13 circle']],
		['two label braces left open at a [, the inner closed around a command', '\\draw (0,0) to[R, l={a{b[ \\coordinate (zz) at (0,0); c}] (2,0);\n\\draw (zz) to[R] (2,0);', ['2:25 Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', '3:7 Coordinate zz']],
		['a [ in a label, then a use of a name defined inside it', '\\draw (0,0) to[R, l={x[ \\coordinate (a) at (0,0);}] (2,0);\n\\draw (a) to[C] (2,2);', ['2:23 Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', '3:7 Coordinate a']]
	])('keeps the outer circuit apart from refused node text: %s', (_, body, expected) => {
		const result = convertCircuitikz(wrap(body));
		expect(result.diagnostics.map((d) => `${d.line}:${d.column} ${d.message.split(' is')[0]}`)).toEqual(expected);
		expect(result.source).toBeUndefined();
		expect(result.sourceMap).toEqual([]);
	});

	// #38: a brace a reader already took, or one an earlier statement left open, never changes how a
	// later statement recovers; each statement here is reported, as on main.
	it.each([
		['a brace left open in a coordinate, then a \\node', '\\draw (0,{1) -- (1,0);\n\\node at (0,0) {};\n\\draw (a) to[R] (1,0);', ['2:7 Expected a decimal coordinate with optional cm units', '3:1 \\node', '4:7 Coordinate a']],
		['a brace left open in a coordinate, then unknown commands', '\\draw (0,0) circle (1);\n\\draw (0,{1) -- (1,0);\n\\foo;\n\\bar;', ['2:13 circle', '3:7 Expected a decimal coordinate with optional cm units', '4:1 \\foo', '5:1 \\bar']],
		['a label brace left open at a [, then more statements', '\\draw (0,0) to[R, l={x[y] (1,0);\n\\draw (1,0) -- (2,0);\n\\node {};\n\\foo;', ['2:23 Expected a closing ] with balanced braces and math delimiters', '4:1 \\node', '5:1 \\foo']],
		['a brace left open in a coordinate, closed by a stray } later', '\\draw (0,{1) -- (1,0);\n\\draw (a) to[R] (1,0);\n\\draw (0,0) to[R, l=x}] (2,0);', ['2:7 Expected a decimal coordinate with optional cm units', '3:7 Coordinate a', '4:22 Expected a matching { before }']],
		['a brace in a coordinate, a stray } in a later one', '\\draw (0,0) -- (1,{0);\n\\draw (q) -- (1,1);\n\\draw (2,0) -- (3,}0);', ['2:16 Expected a decimal coordinate with optional cm units', '3:7 Coordinate q', '4:16 Expected a decimal coordinate with optional cm units']]
	])('recovers each statement on its own: %s', (_, body, expected) => {
		expect(convertCircuitikz(wrap(body)).diagnostics.map((d) => `${d.line}:${d.column} ${d.message.split(' is')[0]!.split(';')[0]}`)).toEqual(expected);
	});

	it('recovers the most broken statements the limits allow, before braces up to the source limit, in linear time (R-8.3.4)', () => {
		// Each recovery looks up whether its braces close; a scan to the environment end per recovery took 0.6 s here.
		const body = `${'\\foo;'.repeat(LIMITS.statements - 1)}${' {}'.repeat(Math.floor((LIMITS.sourceLength - 6 * LIMITS.statements - 40) / 3))}`;
		const result = convertCircuitikz(wrap(body));
		expect(result.diagnostics).toHaveLength(LIMITS.statements - 1 + 1);
	}, 300);

	it('never lets a } after the environment close node text left open inside it', () => {
		const result = convertCircuitikz('\\begin{circuitikz}\n\\draw (0,0) node[ground]{X\n\\draw (1,0) circle (1);\n\\end{circuitikz}\n}');
		expect(result.diagnostics.map((d) => `${d.line}:${d.column}`)).toEqual(['2:26', '3:13', '5:1']);
	});

	it('never lets a name defined inside a closed, refused group reach the statements after it (R-4.2.3)', () => {
		// Seeded bodies of text, semicolons, paragraph breaks, brackets and commands that define zz, in
		// nested groups, behind every refused form; each body's braces close, so all of it is text.
		let seed = 7;
		const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
		const atoms = ['X', ';', '\\par', '\n\n', '[', ']', ',', '=', '(', ')', ' ', '\\coordinate (zz) at (0,0);', '\\draw (0,0) coordinate (zz);', '\\draw (zz) -- (1,1);'];
		const body = (depth: number): string => Array.from({ length: 1 + next(5) }, () => depth < 3 && next(4) === 0 ? `{${body(depth + 1)}}` : atoms[next(atoms.length)]!).join('');
		const forms = [['node[ground]{', '} -- (1,0)'], ['node(n)[ground]{', '}'], ['node[ground,red]{', '}'], ['node[ground={', '}]{}'], ['to[R, l={', '}] (2,0)']];
		for (let index = 0; index < 3000; index += 1) {
			const [open, close] = forms[next(forms.length)]!, text = body(0);
			const result = convertCircuitikz(wrap(`\\draw (0,0) ${open}${text}${close};\n\\draw (zz) to[R] (2,0);`));
			expect(result.diagnostics.map((d) => d.message), text).toContain('Coordinate zz is not defined; define it before using it.');
			expect(result.sourceMap).toEqual([]);
		}
	});

	it('puts no ground at a point that did not resolve, and reports only the point', () => {
		const result = read(wrap('\\draw (missing) node[ground]{} -- (1,0) node[ground]{};'));
		expect(result.diagnostics.map((d) => d.message)).toEqual(['Coordinate missing is not defined; define it before using it.']);
		expect(result.segments.filter((s) => s.operation === 'node').map((s) => s.from)).toEqual([{ x: 100, y: 0 }]);
	});

	it('counts a ground against the components budget', () => {
		const ground = (n: number) => '\\draw (0,0)' + ' node[ground]{}'.repeat(n) + ';';
		expect(read(wrap(ground(LIMITS.components))).diagnostics).toEqual([]);
		expect(read(wrap(ground(LIMITS.components + 1))).diagnostics).toEqual([
			{ code: 'limit', severity: 'error', message: 'The components limit is 512; split the circuit across several documents.', line: 2, column: 13 + 15 * LIMITS.components, endColumn: 17 + 15 * LIMITS.components }
		]);
		expect(read(wrap('\\draw (0,0)' + ' to[R] (1,0)'.repeat(LIMITS.components - 1) + ' node[ground]{} node[ground]{};')).diagnostics.at(-1)?.message)
			.toBe('The components limit is 512; split the circuit across several documents.');
	});
});

describe('public M1 API', () => {
	it('sorts diagnostics by position and preserves phase order at identical spans', () => {
		const d = new Diagnostics(false);
		d.add('reference', 'later line', { ...span, line: 2 });
		d.add('unsupported', 'later column', { ...span, column: 2, endColumn: 3 });
		d.add('syntax', 'first phase', span);
		d.add('reference', 'second phase', span);
		expect(d.sorted().map((item) => item.message)).toEqual(['first phase', 'second phase', 'later column', 'later line']);
		expect(d.items[0]?.message).toBe('later line');
	});
	it('returns the whole document or none of it (R-3.2)', () => {
		expect(convertCircuitikz(wrap('\\draw (0,0) to[R] (2,0);'))).toEqual({
			ok: true, source: 'resistor:R1 at (180, 80) #amber\n', fence: { bounds: 'auto', title: 'Converted CircuiTikZ circuit' },
			sourceMap: [{ schemdLine: 1, line: 2, column: 13, endColumn: 18 }], diagnostics: []
		});
		// The first part is fine, and nothing of it is returned.
		expect(convertCircuitikz(wrap('\\draw (0,0) to[R] (2,0) to[C] (3,1);'))).toEqual({ ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: [
			{ code: 'geometry', severity: 'error', line: 2, column: 25, endColumn: 30,
				message: 'Component segment (200,0) to (300,100) is diagonal (endpoints in hundredths of a TikZ unit); use an axis-aligned segment at least 0.84 TikZ units long.' }
		] });
	});

	it('warns only about explicitly documented presentation keys and escalates in strict mode', () => {
		const source = '\\begin{circuitikz}[voltage dir=RP,color=red]\n\\draw[thick,thin,dashed,mirror,line width=1] (0,0);\n\\end{circuitikz}';
		const result = convertCircuitikz(source);
		expect(result.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message)).toEqual([
			'Presentation option color was ignored; schemd draws its own style.',
			...['thick', 'thin', 'dashed', 'mirror', 'line width'].map((k) => `Presentation option ${k} was ignored; schemd draws its own style.`)
		]);
		const strict = convertCircuitikz(source, { strict: true });
		// The same list, with the circuit that has no parts, and only the severity changes (R-5.4.2).
		expect(strict.diagnostics).toEqual(result.diagnostics.map((d) => ({ ...d, severity: 'error' })));
		expect(strict.diagnostics).toHaveLength(7);
	});

	// "Package pgf Error: Unknown arrow tip kind '*'": CircuiTikZ reads them as poles inside to[...] alone.
	it.each(['-*', '*-', '*-*', '-o', 'o-', 'o-o'])('refuses %s as an option of the environment and of \\draw, where CircuiTikZ stops', (key) => {
		const message = `Option ${key} is not supported; use the documented CircuiTikZ subset instead.`;
		expect(convertCircuitikz(`\\begin{circuitikz}[${key}]\n\\draw[${key}] (0,0) to[R] (2,0);\n\\end{circuitikz}`).diagnostics).toMatchObject([{ message, line: 1, column: 20 }, { message, line: 2, column: 7 }]);
	});

	it('rejects unknown and malformed options instead of dropping them', () => {
		expect(convertCircuitikz('\\begin{circuitikz}[scale=2,fixbatteries=false,thick=yes,color]\n\\draw[fixbatteries,unknown] (0,0);\n\\end{circuitikz}').diagnostics).toEqual([
			{ code: 'unsupported', severity: 'error', message: 'Option scale is not supported; use the documented CircuiTikZ subset instead.', line: 1, column: 20, endColumn: 25 },
			{ code: 'unsupported', severity: 'error', message: 'Option fixbatteries is not supported; use the documented CircuiTikZ subset instead.', line: 1, column: 28, endColumn: 40 },
			{ code: 'unsupported', severity: 'error', message: 'Option thick is not supported; use the documented CircuiTikZ subset instead.', line: 1, column: 47, endColumn: 52 },
			{ code: 'unsupported', severity: 'error', message: 'Option color is not supported; use the documented CircuiTikZ subset instead.', line: 1, column: 57, endColumn: 62 },
			{ code: 'unsupported', severity: 'error', message: 'Option fixbatteries is not supported; use the documented CircuiTikZ subset instead.', line: 2, column: 7, endColumn: 19 },
			{ code: 'unsupported', severity: 'error', message: 'Option unknown is not supported; use the documented CircuiTikZ subset instead.', line: 2, column: 20, endColumn: 27 }
		]);
	});

	it('is repeatable and keeps conversions independent', () => {
		const input = wrap('\\coordinate (A) at (0,0);');
		const first = convertCircuitikz(input);
		convertCircuitikz(wrap('\\draw (A);'));
		expect(convertCircuitikz(input)).toEqual(first);
		expect(convertCircuitikz(wrap('\\draw (A);')).diagnostics[0]?.code).toBe('reference');
	});

	it('validates options, including symbols and non-enumerable unknown keys', () => {
		expect(optionsOf(undefined)).toEqual({ title: 'Converted CircuiTikZ circuit', strict: false, maxSourceLength: 100_000, labels: 'both' });
		expect(optionsOf({ title: 'x'.repeat(120) }).title).toBe('x'.repeat(120));
		expect(optionsOf({ title: 'Exact title', strict: true, maxSourceLength: 1, labels: 'value' })).toEqual({ title: 'Exact title', strict: true, maxSourceLength: 1, labels: 'value' });
		for (const labels of ['both', 'value', 'id', 'none'] as const) expect(optionsOf({ labels }).labels).toBe(labels);
		expect(optionsOf({ maxSourceLength: 1_000_000 }).maxSourceLength).toBe(1_000_000);
		for (const value of [null, [], 'x', 1, true]) expect(() => convertCircuitikz('', value as unknown as ConvertCircuitikzOptions)).toThrow(TypeError);
		for (const title of ['', ' ', 'x'.repeat(121), 1, undefined]) expect(() => convertCircuitikz('', { title } as ConvertCircuitikzOptions)).toThrow('title must be a non-empty string of at most 120 UTF-16 code units.');
		for (const strict of [1, 'true', undefined]) expect(() => convertCircuitikz('', { strict } as unknown as ConvertCircuitikzOptions)).toThrow('strict must be true or false.');
		for (const maxSourceLength of [0, 1_000_001, 1.1, NaN, Infinity, '1', undefined]) expect(() => convertCircuitikz('', { maxSourceLength } as ConvertCircuitikzOptions)).toThrow('maxSourceLength must be an integer from 1 through 1000000.');
		for (const labels of ['', 'all', 'designator', 1, true, undefined]) expect(() => convertCircuitikz('', { labels } as unknown as ConvertCircuitikzOptions)).toThrow("labels must be 'both', 'value', 'id', or 'none'.");
		for (const options of [{ other: true }, { [Symbol('x')]: true }, Object.defineProperty({}, 'secret', { value: 1 })]) expect(() => convertCircuitikz('', options)).toThrow('accepted keys are title, strict, maxSourceLength, labels.');
		expect(() => convertCircuitikz(1 as unknown as string)).toThrow('source must be a string containing one circuitikz environment.');
	});

	it('enforces the configured source limit before lexing', () => {
		expect(convertCircuitikz('a', { maxSourceLength: 1 }).diagnostics[0]?.code).toBe('unsupported');
		expect(convertCircuitikz('aa', { maxSourceLength: 1 })).toEqual({ ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: [{ code: 'limit', severity: 'error', message: 'The source length limit is 1; convert a shorter document.', line: 1, column: 1, endColumn: 1 }] });
		expect(convertCircuitikz('x'.repeat(LIMITS.sourceLength)).diagnostics[0]?.code).toBe('unsupported');
		expect(convertCircuitikz('x'.repeat(LIMITS.sourceLength + 1)).diagnostics[0]?.code).toBe('limit');
	});

	it('bounds pathological inputs', () => {
		for (const input of ['('.repeat(100_000), '{'.repeat(100_000), '%' + 'x'.repeat(1_000_000), wrap('\\draw (0,0) to[R=' + 'a'.repeat(1_000_000)), wrap('\\draw (0,0);'.repeat(10_000)), '\\begin{circuitikz}']) {
			const result = convertCircuitikz(input);
			expect(result.ok).toBe(false);
			expect(result.sourceMap).toEqual([]);
			expect(result.diagnostics.length).toBeGreaterThan(0);
		}
	}, 2000);
});
