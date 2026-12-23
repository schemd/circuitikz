import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildReport, controlOf, loadBenchmark, main, namesOf, normalise, scoreCase, splitOf, wilson } from '../scripts/benchmark.mjs';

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

	describe('the names of a circuit', () => {
		it('lists the first key of each to[...], ignoring a label value and spaces', () => {
			expect(namesOf(wrap('\\draw (0,0) to[ V=12 V ] (0,2) to[R, l=$a,b$] (2,2) to[short] (2,0);'))).toEqual(['V', 'R', 'short']);
			expect(namesOf(wrap('\\draw (0,0) to[invert, D] (2,0) to[vR, l=x] (2,2);'))).toEqual(['D', 'vR']);
			// TikZ allows a space before the bracket, and the manual writes it.
			expect(namesOf(wrap('\\draw (0,0) to [sV] (0,2) to\t[R] (2,2);'))).toEqual(['sV', 'R']);
		});
	});

	describe('the negative control', () => {
		it('adds invert to the first polar part, leaving the parts before it alone', () => {
			expect(controlOf(wrap('\\draw (0,0) to[R] (2,0) to[battery1, l=9 V] (2,2) to[D] (0,2);')))
				.toBe(wrap('\\draw (0,0) to[R] (2,0) to[battery1, l=9 V, invert] (2,2) to[D] (0,2);'));
		});

		it('takes invert off when the part already has it', () => {
			expect(controlOf(wrap('\\draw (0,0) to[D, invert] (2,0);'))).toBe(wrap('\\draw (0,0) to[D] (2,0);'));
			expect(controlOf(wrap('\\draw (0,0) to[ invert , D] (2,0);'))).toBe(wrap('\\draw (0,0) to[D] (2,0);'));
		});

		it('turns a source, a diode or a meter, by any name', () => {
			expect(controlOf(wrap('\\draw (0,0) to[V=12 V] (0,2);'))).toBe(wrap('\\draw (0,0) to[V=12 V, invert] (0,2);'));
			expect(controlOf(wrap('\\draw (0,0) to[rmeter, t=A] (0,2);'))).toBe(wrap('\\draw (0,0) to[rmeter, t=A, invert] (0,2);'));
			expect(controlOf(wrap('\\draw (0,0) to[zD] (0,2);'))).toBe(wrap('\\draw (0,0) to[zD, invert] (0,2);'));
			expect(controlOf(wrap('\\draw (0,0) to [V=1] (0,2);'))).toBe(wrap('\\draw (0,0) to [V=1, invert] (0,2);'));
		});

		it('has nothing to turn in a circuit of symmetric parts', () => {
			expect(controlOf(wrap('\\draw (0,0) to[R] (2,0) to[lamp] (2,2) to[nos] (0,2) to[C] (0,0);'))).toBeUndefined();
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
			expect(scoreCase(benchCase('refused', wrap('\\draw (0,0) to[R, v=$v$] (2,0);'), { connectivity: [['R1.in'], ['R1.out']] }))).toEqual({
				id: 'refused', family: 'passive', split: 'dev', status: 'refused', code: 'unsupported', message: 'Option v is not supported; use the documented CircuiTikZ subset instead.'
			});
		});

		it('refuses a case without nets the moment it converts, so its nets get written', () => {
			expect(scoreCase(benchCase('loop', LOOP, { connectivity: null, unmapped: ['battery1'] }))).toEqual({ id: 'loop', family: 'passive', split: 'dev', status: 'unreviewed' });
		});

		it('reports a control that still has the case\'s nets', () => {
			const tex = wrap('\\draw (0,0) to[battery1] (0,2) -- (2,2) to[battery1] (2,0) -- (0,0);');
			const nets = [['B1.negative', 'B2.positive'], ['B2.negative', 'B1.positive']];
			const same = { convert: () => ({ ok: true, source: 'x', fence: {}, diagnostics: [] }), connectivity: () => nets };
			expect(scoreCase(benchCase('pair', tex, { connectivity: nets }), same).control).toBe('passed');
		});

		it('reports a control that the converter refuses', () => {
			const tex = wrap('\\draw (0,0) to[V=$E$] (0,2) to[R] (2,2) -- (2,0) -- (0,0);');
			expect(scoreCase(benchCase('label', tex, { connectivity: [['V1.negative', 'R1.in'], ['R1.out', 'V1.positive']] }))).toEqual({
				id: 'label', family: 'passive', split: splitOf(tex), status: 'pass', control: 'refused'
			});
		});
	});

	describe('the report', () => {
		const exe = benchCase('exe-lamp', wrap('\\draw (0,0) to[battery1, l=9 V] (0,2) to[lamp] (2,2) -- (2,0) -- (0,0);'), { family: 'exe', connectivity: [['B1.negative', 'E1.in'], ['E1.out', 'B1.positive']] });
		const refused = benchCase('refused', wrap('\\draw (0,0) to[R, v=$v$] (2,0);'), { connectivity: [['R1.in'], ['R1.out']] });
		const unmapped = benchCase('unmapped', wrap('\\draw (0,0) to[vR] (2,0);'), { family: 'source', connectivity: null, unmapped: ['vR'] });
		const excluded = benchCase('invalid', wrap('\\draw (0,0) to[lD] (2,0);'), { family: 'exe', connectivity: null, excluded: 'lD is not a CircuiTikZ 1.8.7 name; the render stops on it.' });

		it('gives the headline over the four families, and every family its own rate', () => {
			const { report, problems } = buildReport([benchCase('loop', LOOP), refused, unmapped, exe, excluded]);
			expect(problems).toEqual([]);
			expect(report.headline).toEqual({ families: ['passive', 'source', 'analog', 'digital'], dev: { passed: 1, total: 3, rate: 0.3333, wilson: [0.0615, 0.7923] }, holdout: { passed: 0, total: 0, rate: null, wilson: null } });
			expect(report.families.exe.dev).toEqual({ passed: 1, total: 1, rate: 1, wilson: [0.2065, 1] });
			expect(report.families.source.dev).toEqual({ passed: 0, total: 1, rate: 0, wilson: [0, 0.7935] });
			expect(report.families.analog.dev.total).toBe(0);
		});

		it('lists every error message as a blocker, by count and then by message, with the cases it stops', () => {
			const another = benchCase('refused-2', wrap('\\draw (0,0) to[L, v=$v$] (2,0);'), { connectivity: [['L1.in'], ['L1.out']] });
			const { report } = buildReport([refused, unmapped, another]);
			expect(report.blockers).toEqual([
				{ message: 'Option v is not supported; use the documented CircuiTikZ subset instead.', count: 2, cases: ['refused', 'refused-2'] },
				{ message: 'Expected one supported component kind in to[...]; correct the statement before converting it.', count: 1, cases: ['unmapped'] },
				{ message: 'Option vR is not supported; use the documented CircuiTikZ subset instead.', count: 1, cases: ['unmapped'] }
			]);
		});

		it('lists exclusions with their reasons, outside every denominator', () => {
			const { report } = buildReport([excluded, exe]);
			expect(report.excluded).toEqual([{ id: 'invalid', reason: 'lD is not a CircuiTikZ 1.8.7 name; the render stops on it.' }]);
			expect(report.families.exe.dev.total).toBe(1);
		});

		it('measures construct coverage over every to[...] name the cases use', () => {
			const { report } = buildReport([benchCase('loop', LOOP), unmapped, excluded]);
			// The excluded case's lD is not counted: it is no CircuiTikZ name at all.
			expect(report.coverage).toEqual({ names: { recognised: 2, total: 3, rate: 0.6667 }, unrecognised: [{ name: 'vR', count: 1 }] });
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
			const refusedHeld = held((k) => wrap(`\\draw (0,0) to[R, v=$v_{${k}}$] (2,0);`), { connectivity: [['R1.in'], ['R1.out']] });
			const wrongHeld = held((k) => wrap(`\\draw (0,0) to[battery1] (0,2) to[R=${k}] (2,2) to[lamp] (2,0) -- (0,0);`), { connectivity: [['B1.positive', 'R1.in'], ['R1.out', 'E1.in'], ['E1.out', 'B1.negative']] });
			const refusedControl = held((k) => wrap(`\\draw (0,0) to[V=$E_{${k}}$] (0,2) to[C] (2,2) -- (2,0) -- (0,0);`), { connectivity: [['V1.negative', 'C1.in'], ['C1.out', 'V1.positive']] });
			const excludedHeld = held((k) => wrap(`\\draw (0,0) to[lD=${k}] (2,0);`), { connectivity: null, excluded: 'lD' });
			const unknownHeld = held((k) => wrap(`\\draw (0,0) to[vR=${k}] (2,0) to[R] (4,0) to[R] (6,0);`), { connectivity: null, unmapped: ['vR'] });
			const { report, problems } = buildReport([refusedHeld, wrongHeld, refusedControl, excludedHeld, unknownHeld]);
			expect(problems).toEqual([]);
			expect(report.headline.holdout.total).toBe(4);
			// Its names are counted, and the one the converter does not know is not named.
			expect(report.coverage).toEqual({ names: { recognised: 8, total: 9, rate: 0.8889 }, unrecognised: [] });
			expect(report.blockers).toEqual([]);
			expect(report.mismatches).toEqual([]);
			expect(report.controls).toEqual({ caught: 0, refused: [], passed: [] });
			expect(report.excluded).toEqual([]);
		});

		it('lists the topology mismatches and the controls apart from the rate', () => {
			const wrong = benchCase('wrong', LOOP, { connectivity: [['B1.positive', 'R1.in'], ['R1.out', 'B1.negative']] });
			const { report } = buildReport([wrong, benchCase('loop', LOOP)]);
			expect(report.mismatches).toEqual([{ id: 'wrong', difference: 'B1.negative should be on the net {B1.negative, R1.out}, but is on {B1.negative, R1.in}.' }]);
			expect(report.controls).toEqual({ caught: 1, refused: [], passed: [] });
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
			});

			it('on a case without nets that says neither what has no mapping nor why it is excluded', () => {
				expect(problemsOf([benchCase('blank', wrap('\\draw (0,0) to[vR] (2,0);'), { connectivity: null })]))
					.toEqual(['blank has no connectivity, so it must list its unmapped names or say why it is excluded.']);
			});

			it('on a case with unmapped parts that converts, which until then counts as a failure', () => {
				const unmapped = benchCase('unmapped', wrap('\\draw (0,0) to[vR] (2,0);'), { connectivity: null, unmapped: ['vR'] });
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
				expect(buildReport([benchCase('loop', LOOP)], same).problems).toEqual(['loop: its negative control, with invert turned on its first polar part, still has the reviewed nets.']);
			});

			it('on a near copy: the same to[...] names and the same nets as an earlier case', () => {
				const again = benchCase('loop-again', wrap('\\draw (0,0) to[battery1, l=6 V] (0,2) to[R=1 k] (2,2) -- (2,0) -- (0,0);'));
				expect(problemsOf([benchCase('loop', LOOP), again])).toEqual(['loop-again repeats loop: the same to[...] names, wires aside, and the same nets.']);
			});

			// to[short] draws the wire -- draws, so it is no name of its own.
			it('on a near copy that only writes a wire as to[short]', () => {
				const shorted = benchCase('loop-short', wrap('\\draw (0,0) to[battery1] (0,2) to[R] (2,2) to[short] (2,0) to [short] (0,0);'));
				expect(problemsOf([benchCase('loop', LOOP), shorted])).toEqual(['loop-short repeats loop: the same to[...] names, wires aside, and the same nets.']);
			});

			// The names are CircuiTikZ's, never folded by the converter's own table: battery2 draws another symbol.
			it('not on the same nets under another CircuiTikZ name', () => {
				const twoCells = benchCase('loop-two-cells', wrap('\\draw (0,0) to[battery2] (0,2) to[R] (2,2) -- (2,0) -- (0,0);'));
				expect(problemsOf([benchCase('loop', LOOP), twoCells])).toEqual([]);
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
