import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * What `convertCircuitikz` asks of core, and what it makes of an answer core does not give (R-3.3, R-6.3).
 *
 * No input is known to reach an internal diagnostic: the fuzz contract fails on the first it finds, and
 * each one found becomes a fixture before it is fixed (R-6.4). So the path from `convertCircuitikz` is
 * tested here with a core that misbehaves on purpose, and that counts every function it is asked for. This is the only
 * file that replaces a dependency; every other test runs the real `@schemd/core`, and
 * `tests/oracle.test.ts` gives the oracle real documents that are wrong.
 */
const core = vi.hoisted(() => ({ compile: undefined as (() => unknown) | undefined, netlist: undefined as (() => unknown) | undefined, asked: {} as Record<string, number>, compileOptions: [] as unknown[] }));
vi.mock('@schemd/core', async (original) => {
	const real = await original<typeof import('@schemd/core')>();
	// Every function core exports is counted by its name. Its error class stays itself: it is thrown, never called.
	return Object.fromEntries(Object.entries(real).map(([name, value]) => [name, typeof value !== 'function' || name === 'SchematicSyntaxError' ? value : (...given: unknown[]) => {
		core.asked[name] = (core.asked[name] ?? 0) + 1;
		if (name === 'compileSchematic') core.compileOptions.push(given[1]);
		const instead = name === 'compileSchematic' ? core.compile : name === 'buildNetlist' ? core.netlist : undefined;
		return instead === undefined ? (value as (...all: unknown[]) => unknown)(...given) : instead();
	}]));
});

const { SchematicSyntaxError } = await vi.importActual<typeof import('@schemd/core')>('@schemd/core');
const { convertCircuitikz } = await import('../src/index.js');

const refused = { ok: false, source: undefined, fence: undefined, sourceMap: [] };
const INPUT = '% a divider\n\n\\begin{circuitikz}\n\\draw[thick] (0,0) to[R] (2,0);\n\\end{circuitikz}\n';
const WARNING = { code: 'unsupported', severity: 'warning', message: 'Presentation option thick was ignored; schemd draws its own style.', line: 4, column: 7, endColumn: 12 };
const wrap = (body: string) => `\\begin{circuitikz}\n${body}\n\\end{circuitikz}`;
/** Two parts that meet at a corner with room to spare: the real core draws them. */
const CORNER = wrap('\\draw (0,0) to[R] (1.19,0) to[C] (1.19,1.19);');
const OVERLAP = 'C1 overlaps R1 by 10 units horizontally; move C1 to x >= 190, or use a UML container.';
const internal = (detail: string) => ({ code: 'internal', severity: 'error', line: 1, column: 1, endColumn: 7, message: `Converter bug, not a problem in the TeX: ${detail} Please report it with this input.` });

afterEach(() => {
	core.compile = undefined;
	core.netlist = undefined;
	core.asked = {};
	core.compileOptions = [];
});

describe('what convertCircuitikz asks of core (R-6.3)', () => {
	it.each([
		['a circuit that converts', INPUT, undefined, { compileSchematic: 1, buildNetlist: 1 }, { ok: true, codes: ['unsupported'] }],
		['a circuit that converts, with strict', CORNER, { strict: true }, { compileSchematic: 1, buildNetlist: 1 }, { ok: true, codes: [] }],
		['a circuit core has no room for', wrap('\\draw (0,0) to[R] (1,0) to[C] (1,1);'), undefined, { compileSchematic: 1 }, { ok: false, codes: ['geometry'] }],
		['a circuit as wide as a sheet may be', wrap(`\\draw (0,0) to[C=${'a'.repeat(16)}] (0,2) -- (10484.16,2) to[C=${'a'.repeat(16)}] (10484.16,0);`), undefined, { compileSchematic: 1 }, { ok: false, codes: ['limit'] }],
		['a circuit the graph refuses', wrap('\\draw (0,0) to[R] (1,1);'), undefined, {}, { ok: false, codes: ['geometry'] }],
		['a document that is not a circuit', 'no circuit here', undefined, {}, { ok: false, codes: ['unsupported'] }],
		['a presentation key that strict makes an error', INPUT, { strict: true }, { compileSchematic: 1, buildNetlist: 1 }, { ok: false, codes: ['unsupported'] }]
	] as const)('is to compile the document once, to read its netlist if there is one, and nothing else: %s', (_, input, options, asked, answer) => {
		// The answer is pinned beside the count: a row counts the path its name says, and no other that asks as often.
		const result = convertCircuitikz(input, options);
		expect(core.asked).toEqual(asked);
		if ('compileSchematic' in asked) expect(core.compileOptions).toEqual([expect.objectContaining({ render: false })]);
		expect({ ok: result.ok, codes: result.diagnostics.map(({ code }) => code) }).toEqual(answer);
	});

	it('is asked again, and answers the same, each time the same input is converted', () => {
		const first = convertCircuitikz(CORNER), second = convertCircuitikz(CORNER);
		expect(second).toEqual(first);
		expect(core.asked).toEqual({ compileSchematic: 2, buildNetlist: 2 });
	});

	it('would show any other question: the stand-in counts every function core exports', async () => {
		const standIn = await import('@schemd/core');
		const source = 'resistor:R1 at (180, 80) #amber\n', fence = { bounds: 'auto', title: 'T' } as const;
		expect(standIn.diagnoseSchematic(source, fence)).toEqual([]);
		standIn.buildNetlist(standIn.parseSchematic(source, fence));
		expect(core.asked).toEqual({ diagnoseSchematic: 1, parseSchematic: 1, buildNetlist: 1 });
		expect(new standIn.SchematicSyntaxError('x')).toBeInstanceOf(SchematicSyntaxError);
	});
});

describe('a refusal core throws (R-6.5)', () => {
	const AT_THE_CAPACITOR = { code: 'geometry', severity: 'error', line: 2, column: 28, endColumn: 33,
		message: 'schemd draws this over what is at line 2, column 13: they overlap by 0.1 TikZ units horizontally; move the two at least that much further apart.' };

	it('is not what this input gets from the real core', () => {
		expect(convertCircuitikz(CORNER)).toMatchObject({ ok: true, diagnostics: [] });
	});

	it.each([
		['with the line of the document it is about', () => new SchematicSyntaxError(OVERLAP, 2, undefined, 'geometry')],
		['with the line and the columns', () => new SchematicSyntaxError(OVERLAP, 2, { column: 1, endColumn: 12 }, 'geometry')],
		['with no line', () => new SchematicSyntaxError(OVERLAP)],
		['with a line of several digits', () => new SchematicSyntaxError(OVERLAP, 1024, undefined, 'geometry')],
		// Core gives an overlap the code of its family, geometry. The code is not read: the wording is finer (R-6.5).
		['under a code core does not give it', () => new SchematicSyntaxError(OVERLAP, 2, undefined, 'routing')]
	])('is read from the error core throws for a document, %s', (_, thrown) => {
		core.compile = () => { throw thrown(); };
		expect(convertCircuitikz(CORNER)).toEqual({ ...refused, diagnostics: [AT_THE_CAPACITOR] });
	});

	it.each([
		['an error of another kind with the same words', () => new Error(`Line 2: ${OVERLAP}`), `Error: Line 2: ${OVERLAP}`],
		['a range error with the same words', () => new RangeError(OVERLAP), `RangeError: ${OVERLAP}`],
		['core\'s error inside another', () => new Error(`SchematicSyntaxError: Line 2: ${OVERLAP}`), `Error: SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['the words alone, thrown as text', () => OVERLAP, OVERLAP],
		['the words after a line, thrown as text', () => `Line 2: ${OVERLAP}`, `Line 2: ${OVERLAP}`],
		['the name of core\'s error, a line and the words, thrown as text', () => `SchematicSyntaxError: Line 2: ${OVERLAP}`, `SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['an error of another kind that takes the name of core\'s', () => Object.assign(new Error(`Line 2: ${OVERLAP}`), { name: 'SchematicSyntaxError' }), `SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['an error of another kind with the name, the line, the code and the words of core\'s', () => Object.assign(new Error(`Line 2: ${OVERLAP}`), { name: 'SchematicSyntaxError', line: 2, code: 'geometry' }), `SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['an object that prints as core\'s error does', () => ({ toString: () => `SchematicSyntaxError: Line 2: ${OVERLAP}` }), `SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['core\'s error with no line, and a line written in its words', () => new SchematicSyntaxError(`Line 2: ${OVERLAP}`), `SchematicSyntaxError: Line 2: ${OVERLAP}`],
		['core\'s error with a line, and a second line written in its words', () => new SchematicSyntaxError(`Line 2: ${OVERLAP}`, 2), `SchematicSyntaxError: Line 2: Line 2: ${OVERLAP}`],
		['the words inside a longer sentence', () => new SchematicSyntaxError(`Refused: ${OVERLAP}`, 2), `SchematicSyntaxError: Line 2: Refused: ${OVERLAP}`],
		['the words about a part the circuit does not have', () => new SchematicSyntaxError(OVERLAP.replaceAll('C1', 'C9'), 2), `SchematicSyntaxError: Line 2: ${OVERLAP.replaceAll('C1', 'C9')}`],
		['nothing', () => undefined, 'undefined'],
		['null', () => null, 'null'],
		['a number', () => 42, '42'],
		['an object that is no error', () => ({ message: OVERLAP }), '[object Object]']
	])('is not read from %s, which is a bug', (_, thrown, detail) => {
		core.compile = () => { throw thrown(); };
		expect(convertCircuitikz(CORNER)).toEqual({ ...refused, diagnostics: [internal(detail)] });
	});

	it('is not read from what is thrown once the document has compiled, which is a bug', () => {
		core.netlist = () => { throw new SchematicSyntaxError(OVERLAP, 2, undefined, 'geometry'); };
		expect(convertCircuitikz(CORNER)).toEqual({ ...refused, diagnostics: [internal(`SchematicSyntaxError: Line 2: ${OVERLAP}`)] });
		expect(core.asked).toEqual({ compileSchematic: 1, buildNetlist: 1 });
	});
});

describe('an internal diagnostic from convertCircuitikz', () => {
	const AT_BEGIN = { line: 3 };

	it('is not what this input gets from the real core', () => {
		expect(convertCircuitikz(INPUT)).toMatchObject({ ok: true, source: 'resistor:R1 at (180, 80) #amber\n', diagnostics: [WARNING] });
	});

	it('replaces the document when core refuses it in words the converter has no answer for, and points at \\begin{circuitikz}', () => {
		// The line core gives counts the schemd document, and is quoted as given. The diagnostic is at the TeX.
		core.compile = () => { throw new SchematicSyntaxError('Wire crossings are too close to render distinct bridge arcs.', 7, undefined, 'routing'); };
		expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
			{ ...internal('SchematicSyntaxError: Line 7: Wire crossings are too close to render distinct bridge arcs.'), ...AT_BEGIN },
			WARNING
		] });
	});

	it('replaces the document when core throws while compiling it', () => {
		core.compile = () => { throw new RangeError('The SVG is too large.'); };
		expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [{ ...internal('RangeError: The SVG is too large.'), ...AT_BEGIN }, WARNING] });
	});

	it('replaces the document when core builds other nets than the TeX describes', () => {
		// A document that compiles, with a connection the TeX never made.
		const wrong = 'resistor:R1 at (180, 80) #amber\ncapacitor:C1 at (380, 80) #cyan\n\nR1.out -> C1.in #amber [ortho]\n';
		const real = vi.importActual<typeof import('@schemd/core')>('@schemd/core');
		return real.then(({ compileSchematic }) => {
			core.compile = () => compileSchematic(wrong, { bounds: { width: 560, height: 160 }, title: 'T' });
			expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
				{ ...internal('R1.out should be on the net {R1.out}, but is on {C1.in, R1.out}.'), ...AT_BEGIN },
				WARNING
			] });
		});
	});
});
