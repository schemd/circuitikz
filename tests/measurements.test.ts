import { compileSchematic, diagnoseSchematic } from '@schemd/core';
import { describe, expect, it } from 'vitest';
import { convertCircuitikz } from '../src/index.js';
import { graphOf, wrap } from './support.js';

const draw = (path: string) => wrap(`\\draw ${path};`);
function converted(path: string) {
	const result = convertCircuitikz(draw(path));
	expect(result.diagnostics, path).toEqual([]);
	expect(diagnoseSchematic(result.source!, result.fence!), path).toEqual([]);
	return result.source!;
}

describe('measurements on the rendered circuit (#89)', () => {
	it('lets core place a wire arrow on either leg of a routed corner', () => {
		for (const a of ['R', 'L', 'C', 'D']) for (const b of ['C', 'R', 'L']) {
			for (const i of ['i', 'i<', 'i^>', 'i<_']) for (const sign of [1, -1]) {
				const path = `(0,0) to[V] (0,3) to[${a}] (${2 * sign},3) to[short,${i}=$I$] (${3 * sign},3) to[${b}] (${3 * sign},0) -- (0,0)`;
				const start = a === 'D' ? 'D1.cathode' : `${a}1.out`, end = `${b}${a === b ? 2 : 1}.in`;
				const pair = i.includes('<') ? `${end} -> ${start}` : `${start} -> ${end}`;
				expect(converted(path)).toContain(`current "I" along ${pair} [side=auto pos=after]`);
			}
		}
	});

	it.each([
		['(0,0) to[R] (6,0) to[open,v=E] (6,1) to[C] (12,1)', 'R1.out -> C1.in [side=bottom]'],
		['(0,0) to[R,-o] (2,0) to[open,v=E] (6,1) to[C,o-] (8,1)', 'X1.node -> X2.node [side=bottom]'],
		['(0,0) to[open,v^<=E,o-o] (-4,1)', 'X2.node -> X1.node [side=bottom]'],
		['(0,0) to[R] (0,6) to[open,v^=E] (1,6) to[C] (1,12)', 'R1.out -> C1.in [side=left]'],
		['(0,0) node[ground]{} to[open,v=E] (2,1.5) node[ocirc]{}', 'G1.in -> X1.node [side=right]'],
		['(0,0) node[not port,anchor=in]{} to[open,v=E] (-2,2.25) node[ocirc]{}', 'U1.in1 -> X1.node [side=right]'],
		['(0,0) node[not port,anchor=in]{} to[open,v=E] (-2,2.19) node[ocirc]{}', 'U1.in1 -> X1.node [side=top]']
	])('chooses the longer axis of the actual terminals for %s', (path, line) => {
		expect(converted(path)).toContain(`voltage "E" across ${line}`);
	});

	const marked = '\\draw (0,0) to[R] (2,0) to[short,i=$I_1$] (4,0) to[C] (6,0);';
	const detour = '\\draw (2,0) -- (2,1) -- (4,1) -- (4,0);';
	const lower = '\\draw (2,0) -- (2,-1) -- (4,-1) -- (4,0);';
	it.each([[marked, detour], [detour, marked], [marked, detour, lower], [lower, marked, detour], [detour, lower, marked]])('rejects a current on a wire cycle starting with %s', (...paths) => {
		const result = convertCircuitikz(wrap(paths.join('\n')));
		expect(result.source).toBeUndefined();
		expect(result.diagnostics).toEqual([{
			code: 'unsupported', line: 2 + paths.indexOf(marked), column: 34, endColumn: 35, severity: 'error',
			message: 'Current without one unambiguous wire is not supported; use the documented CircuiTikZ subset instead.'
		}]);
	});

	it('keeps the measured bridge even where the same net has a cycle', () => {
		const path = '(0,0) to[R] (2,0) to[short,i=J] (4,0) to[C] (6,0) (4,0) -- (4,1) -- (5,1) -- (5,-1) -- (4,-1) -- (4,0)';
		expect(converted(path)).toContain('current "J" along R1.out -> J1.node');
		expect(graphOf(draw(path)).circuit!.expected).toEqual(graphOf(draw(path.replace(',i=J', ''))).circuit!.expected);
	});

	it.each(['both', 'value', 'id', 'none'] as const)('honours labels=%s on source values and keeps the measured quantity', (labels) => {
		for (const name of ['V', 'sV', 'vsourceAM', 'battery1', 'I', 'sI', 'isourceAM']) {
			const r = convertCircuitikz(draw(`(0,0) to[${name}=Hidden,invert] (2,0) to[R=Hidden,v=Shown] (4,0)`), { labels });
			expect(r.diagnostics).toEqual([]);
			const { svg } = compileSchematic(r.source!, r.fence!);
			expect(svg).toContain('>Shown<');
			expect(svg.match(/>Hidden</g)?.length ?? 0).toBe(labels === 'id' || labels === 'none' ? 0 : 2);
			expect(svg.match(/marker-end=/g)).toHaveLength(2);
		}
	});

	it('checks the transcribed reference length and leaves ordinary labels alone', () => {
		const full = 'a'.repeat(256);
		expect(converted(`(0,0) to[V=\\ensuremath{${full}}] (2,0)`)).toContain(`voltage "${full}"`);
		expect(converted(`(0,0) to[V,l=${full}b] (2,0)`)).toContain(`source:V1 "${full}b"`);
		expect(convertCircuitikz(draw(`(0,0) to[R,i=${full}x] (2,0)`)).diagnostics[0]!.code).toBe('limit');
	});

	it.each(['', 'old', 'noold', 'RP', 'EF'])('uses the long plate for a forward battery voltage before inversion under %s', (mode) => {
		const env = mode ? `[voltage dir=${mode}]` : '';
		for (const name of ['battery', 'battery1', 'battery2']) for (const invert of ['', ',invert']) {
			for (const arrow of ['=E', ',v<=E']) {
				const result = convertCircuitikz(wrap(`\\draw (0,0) to[${name}${arrow}${invert}] (2,0);`, env));
				const positive = (arrow === '=E') === (invert === '');
				expect(result.source).toContain(positive ? 'across B1.positive -> B1.negative' : 'across B1.negative -> B1.positive');
			}
		}
	});

	it('reads the raw battery arrow for a subsequent current in EF', () => {
		const result = convertCircuitikz(wrap('\\draw (0,0) to[battery1=E,i=J] (2,0);', '[voltage dir=EF]'));
		expect(result.source).toContain('current "J" along B1.positive -> B1.negative [side=top pos=after]');
	});
});
