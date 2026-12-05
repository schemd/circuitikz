import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * An internal diagnostic from the public entry (R-3.3, R-6.3).
 *
 * No input is known to reach one: the fuzz contract fails on the first it finds, and each one found
 * becomes a fixture before it is fixed (R-6.4). So the path from `convertCircuitikz` is tested here
 * with a core that misbehaves on purpose. This is the only file that replaces a dependency; every
 * other test runs the real `@schemd/core`, and `tests/oracle.test.ts` gives the oracle real
 * documents that are wrong.
 */
const core = vi.hoisted(() => ({ diagnose: undefined as (() => unknown) | undefined, compile: undefined as (() => unknown) | undefined }));
vi.mock('@schemd/core', async (original) => {
	const real = await original<typeof import('@schemd/core')>();
	return {
		...real,
		diagnoseSchematic: (...given: Parameters<typeof real.diagnoseSchematic>) => core.diagnose === undefined ? real.diagnoseSchematic(...given) : core.diagnose(),
		compileSchematic: (...given: Parameters<typeof real.compileSchematic>) => core.compile === undefined ? real.compileSchematic(...given) : core.compile()
	};
});

const { convertCircuitikz } = await import('../src/index.js');

const refused = { ok: false, source: undefined, fence: undefined, sourceMap: [] };
const INPUT = '% a divider\n\n\\begin{circuitikz}\n\\draw[thick] (0,0) to[R] (2,0);\n\\end{circuitikz}\n';
const WARNING = { code: 'unsupported', severity: 'warning', message: 'Presentation option thick was ignored; schemd draws its own style.', line: 4, column: 7, endColumn: 12 };

afterEach(() => {
	core.diagnose = undefined;
	core.compile = undefined;
});

describe('an internal diagnostic from convertCircuitikz', () => {
	it('is not what this input gets from the real core', () => {
		expect(convertCircuitikz(INPUT)).toMatchObject({ ok: true, source: 'resistor:R1 at (180, 80) #amber\n', diagnostics: [WARNING] });
	});

	it('replaces the document when core says something the converter has no answer for, and points at \\begin{circuitikz}', () => {
		core.diagnose = () => [{ code: 'routing', message: 'Wire crossings are too close to render distinct bridge arcs.', line: 3, severity: 'error' }];
		expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
			{ code: 'internal', severity: 'error', line: 3, column: 1, endColumn: 7,
				message: 'Converter bug, not a problem in the TeX: Wire crossings are too close to render distinct bridge arcs. Please report it with this input.' },
			WARNING
		] });
	});

	it('replaces the document when core throws while compiling it', () => {
		core.compile = () => { throw new RangeError('The SVG is too large.'); };
		expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
			{ code: 'internal', severity: 'error', line: 3, column: 1, endColumn: 7,
				message: 'Converter bug, not a problem in the TeX: RangeError: The SVG is too large. Please report it with this input.' },
			WARNING
		] });
	});

	it('replaces the document when core builds other nets than the TeX describes', () => {
		// A document that compiles, with a connection the TeX never made.
		const wrong = 'resistor:R1 at (180, 80) #amber\ncapacitor:C1 at (380, 80) #cyan\n\nR1.out -> C1.in #amber [ortho]\n';
		const real = vi.importActual<typeof import('@schemd/core')>('@schemd/core');
		return real.then(({ compileSchematic }) => {
			core.compile = () => compileSchematic(wrong, { bounds: { width: 560, height: 160 }, title: 'T' });
			expect(convertCircuitikz(INPUT)).toEqual({ ...refused, diagnostics: [
				{ code: 'internal', severity: 'error', line: 3, column: 1, endColumn: 7,
					message: 'Converter bug, not a problem in the TeX: R1.out should be on the net {R1.out}, but is on {C1.in, R1.out}. Please report it with this input.' },
				WARNING
			] });
		});
	});
});
