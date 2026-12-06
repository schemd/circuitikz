import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * What `convertCircuitikz` asks of core, and what it makes of an answer core does not give (R-3.3, R-6.3).
 *
 * No input is known to reach an internal diagnostic: the fuzz contract fails on the first it finds, and
 * each one found becomes a fixture before it is fixed (R-6.4). So the path from `convertCircuitikz` is
 * tested here with a core that misbehaves on purpose, and that counts what it is asked. This is the only
 * file that replaces a dependency; every other test runs the real `@schemd/core`, and
 * `tests/oracle.test.ts` gives the oracle real documents that are wrong.
 */
const core = vi.hoisted(() => ({ compile: undefined as (() => unknown) | undefined, asked: { diagnose: 0, compile: 0 } }));
vi.mock('@schemd/core', async (original) => {
	const real = await original<typeof import('@schemd/core')>();
	return {
		...real,
		diagnoseSchematic: (...given: Parameters<typeof real.diagnoseSchematic>) => {
			core.asked.diagnose += 1;
			return real.diagnoseSchematic(...given);
		},
		compileSchematic: (...given: Parameters<typeof real.compileSchematic>) => {
			core.asked.compile += 1;
			return core.compile === undefined ? real.compileSchematic(...given) : core.compile();
		}
	};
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
	core.asked = { diagnose: 0, compile: 0 };
});

describe('what convertCircuitikz asks of core (R-6.3)', () => {
	it.each([
		['a circuit that converts', INPUT, undefined, { diagnose: 0, compile: 1 }],
		['a circuit that converts, with strict', CORNER, { strict: true }, { diagnose: 0, compile: 1 }],
		['a circuit core has no room for', wrap('\\draw (0,0) to[R] (1,0) to[C] (1,1);'), undefined, { diagnose: 0, compile: 1 }],
		['a circuit as wide as a sheet may be', wrap(`\\draw (0,0) to[C=${'a'.repeat(16)}] (0,2) -- (10484.16,2) to[C=${'a'.repeat(16)}] (10484.16,0);`), undefined, { diagnose: 0, compile: 1 }],
		['a circuit the graph refuses', wrap('\\draw (0,0) to[R] (1,1);'), undefined, { diagnose: 0, compile: 0 }],
		['a document that is not a circuit', 'no circuit here', undefined, { diagnose: 0, compile: 0 }],
		['a presentation key that strict makes an error', INPUT, { strict: true }, { diagnose: 0, compile: 0 }]
	] as const)('is to compile the document once and nothing else: %s', (_, input, options, asked) => {
		convertCircuitikz(input, options);
		expect(core.asked).toEqual(asked);
	});

	it('is the same question each time the same input is converted', () => {
		const first = convertCircuitikz(CORNER), second = convertCircuitikz(CORNER);
		expect(second).toEqual(first);
		expect(core.asked).toEqual({ diagnose: 0, compile: 2 });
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
		['under another code', () => new SchematicSyntaxError(OVERLAP, 2, undefined, 'routing')]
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
});

describe('an internal diagnostic from convertCircuitikz', () => {
	const AT_BEGIN = { line: 3 };

	it('is not what this input gets from the real core', () => {
		expect(convertCircuitikz(INPUT)).toMatchObject({ ok: true, source: 'resistor:R1 at (180, 80) #amber\n', diagnostics: [WARNING] });
	});

	it('replaces the document when core refuses it in words the converter has no answer for, and points at \\begin{circuitikz}', () => {
		core.compile = () => { throw new SchematicSyntaxError('Wire crossings are too close to render distinct bridge arcs.', 3, undefined, 'routing'); };
		expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
			{ ...internal('SchematicSyntaxError: Line 3: Wire crossings are too close to render distinct bridge arcs.'), ...AT_BEGIN },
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
