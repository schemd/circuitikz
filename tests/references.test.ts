import { compileSchematic } from '@schemd/core';
import { describe, expect, it } from 'vitest';
import { convertCircuitikz } from '../src/index.js';
import { graphOf, wrap } from './support.js';

function drawing(keys: string, env = '', reverse = false) {
	const tex = wrap(reverse ? `\\draw (2,0) to[${keys}] (0,0);` : `\\draw (0,0) to[${keys}] (2,0);`, env);
	const result = convertCircuitikz(tex);
	expect(result.diagnostics, tex).toEqual([]);
	return { ...compileSchematic(result.source!, result.fence!), source: result.source! };
}

// Read the actual stroke with the arrowhead, independently of port names and the graph.
function pointsRight(svg: string) {
	const [, tail, head] = /schematic-annotation--\w+" d="M ([\d.-]+) [\d.-]+ L ([\d.-]+) [\d.-]+" marker-end=/.exec(svg)!;
	return Number(head) > Number(tail);
}

describe('source and reference directions on the pinned render (#54, #59)', () => {
	for (const [mode, plusAtStart] of [['', true], ['old', false], ['noold', true], ['RP', false], ['EF', true]] as const) {
		const env = mode ? `[voltage dir=${mode}]` : '';
		for (const reverse of [false, true]) for (const invert of [false, true]) {
			const suffix = invert ? ',invert' : '';
			it(`${mode || 'default'}, reverse=${reverse}, invert=${invert} keeps the marks independent of the DC glyphs`, () => {
				const i = drawing(`isourceAM=J${suffix}`, env, reverse);
				// The open and filled heads both point from positive (right) to negative.
				const glyph = /-symbol-source-current-dc">(.+?)<\/g>/.exec(i.svg)?.[1];
				expect(glyph).toMatch(/M\s*12 0\s*H\s*-12/);
				expect(glyph).toMatch(/M -5 -6 L -12 0 -5 6|M-12 0l10-5v10Z/);
				expect(i.svg.includes('current-dc" transform="rotate(180)"')).toBe(reverse === invert);
				expect(pointsRight(i.svg)).toBe(!reverse);
				expect(i.source).toContain(invert ? 'along I1.negative -> I1.positive' : 'along I1.positive -> I1.negative');
				const v = drawing(`american voltage source=E${suffix}`, env, reverse);
				expect(v.svg).toContain((reverse === invert) === plusAtStart ? 'M -11 -7 V 7' : 'M 11 -7 V 7');
				expect(pointsRight(v.svg)).toBe(reverse === plusAtStart);
				expect(v.source).toContain(invert ? 'across V1.negative -> V1.positive' : 'across V1.positive -> V1.negative');
				const r = drawing(`R,v=U${suffix}`, env, reverse);
				expect(pointsRight(r.svg)).toBe(reverse);
				expect(r.source).toContain(invert ? 'across R1.out -> R1.in' : 'across R1.in -> R1.out');
			});
		}
	}

	it.each([
		['V,i=J', '', 'along V1.negative -> V1.positive [side=top pos=after]'],
		['V,v<=U,i=J', '', 'along V1.positive -> V1.negative [side=bottom pos=after]'],
		['V,i=J,v<=U', '', 'along V1.negative -> V1.positive [side=top pos=after]'],
		['V,i=J', 'old', 'along V1.negative -> V1.positive [side=top pos=after]'],
		['V,i>=J', 'EF', 'along V1.positive -> V1.negative [side=top pos=before]'],
		['I,v=U', '', 'across I1.negative -> I1.positive'],
		['I,v=U', 'old', 'across I1.positive -> I1.negative'],
		['I,v=U', 'RP', 'across I1.negative -> I1.positive'],
		['I,i<=J,v=U', 'EF', 'across I1.positive -> I1.negative'],
		['R,v>=U', 'old', 'across R1.out -> R1.in'],
		['R,v_<=U', 'RP', 'across R1.in -> R1.out [side=bottom]'],
		['R,i<=J', '', 'along R1.out -> R1.in [side=top pos=after]'],
		['R,i^<=J', '', 'along R1.out -> R1.in [side=top pos=before]'],
		['R,i<^=J', '', 'along R1.out -> R1.in [side=top pos=after]'],
		['R,i>_=J', '', 'along R1.in -> R1.out [side=bottom pos=before]'],
		['R,i_>=J', '', 'along R1.in -> R1.out [side=bottom pos=after]']
	])('reads %s under %s in path order', (keys, mode, line) => {
		expect(drawing(keys, mode ? `[voltage dir=${mode}]` : '').source).toContain(line);
	});

	it('adds only the references, in key order, each mapped to the corresponding TeX key', () => {
		const body = '\\draw (0,0) to[R=10,i_=$I_1$,v^<=$V_1$,invert] (0,2) to[C] (2,2);';
		const marked = wrap(body), bare = wrap(body.replace(',i_=$I_1$,v^<=$V_1$', ''));
		const result = convertCircuitikz(marked);
		const base = convertCircuitikz(bare);
		expect(graphOf(marked).circuit!.expected).toEqual(graphOf(bare).circuit!.expected);
		expect(result.source).toBe(`${base.source}\ncurrent "I_1" along R1.out -> R1.in [side=right pos=after]\nvoltage "V_1" across R1.in -> R1.out [side=left]\n`);
		expect(result.sourceMap.slice(-2).map((m) => [m.schemdLine, m.line, body.slice(m.column - 1, m.endColumn - 1)])).toEqual([[6, 2, 'i_'], [7, 2, 'v^<']]);
	});

	it('resolves a gap between isolated terminals and a short drawn against anchor order', () => {
		const result = convertCircuitikz(wrap('\\draw (0,0) to[R] (2,0) (4,0) to[C] (6,0);\n\\draw (4,0) to[short,i=J] (2,0);'));
		expect(result.source).toContain('current "J" along C1.in -> R1.out [side=auto pos=after]');
		const isolated = convertCircuitikz(wrap('\\draw (0,0) to[R] (2,0) to[open,v=E] (4,0) to[C] (6,0);'));
		expect(isolated.source).toContain('voltage "E" across R1.out -> C1.in');
	});

	it.each(['R,i=J,i^=K', 'R,v=V,i=I,v>=U', 'I=J,i<=K', 'R,v=', 'R,i=$$', 'R,i^^=J', 'R,v<>_ =U', 'R,v^', 'R,v=\\bad'])('rejects %s without partial output', (keys) => {
		const result = convertCircuitikz(wrap(`\\draw (0,0) to[${keys}] (2,0);`));
		expect(result.ok).toBe(false);
		expect(result.source).toBeUndefined();
		expect(result.diagnostics[0]!.code).not.toBe('internal');
	});

	it.each([
		'(0,0) to[R] (2,0) to[open,v=E] (2,0)',
		'(0,0) to[R] (2,0) to[open,v=E] (4,0)',
		'(0,0) to[open,v=E] (2,0) to[C] (4,0)',
		'(0,0) to[R] (2,0) to[short,i=J] (6,0) to[C] (8,0) (4,0) node[circ]{} to[L] (4,2)',
		'(0,0) to[R] (2,0) to[short,i=J] (2,0)',
		'(0,0) to[R] (2,0) -- (4,0) to[open,v=E] (6,0) to[C] (8,0)'
	])('refuses an ambiguous measurement at the option in %s', (path) => {
		const { diagnostics } = convertCircuitikz(wrap(`\\draw ${path};`));
		expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'unsupported', message: expect.stringContaining('unambiguous') }));
	});

	it('rejects a third mark at its own key even when core could place it on the other side', () => {
		const result = convertCircuitikz(wrap('\\draw (0,0) to[R,v=V,i=I,i_>=K] (2,0);'));
		expect(result.diagnostics).toEqual([{
			code: 'syntax', severity: 'error', line: 2, column: 26, endColumn: 29,
			message: 'Expected one reference per quantity; correct the statement before converting it.'
		}]);
		expect(result.source).toBeUndefined();
	});

	it('bounds reference count before emission', () => {
		const path = `\\draw (0,0)${' to[R,v=U,i=I] ++(2,0)'.repeat(256)}`;
		const full = convertCircuitikz(wrap(`${path};`));
		expect(full.diagnostics).toEqual([]);
		expect(full.source!.match(/^(?:voltage|current) /gm)).toHaveLength(512);
		const { diagnostics } = convertCircuitikz(wrap(`${path} to[R,i=J] ++(2,0);`));
		expect(diagnostics).toEqual([{ code: 'limit', severity: 'error', message: 'The reference limit is 512; split the drawing.', line: 2, column: 5650, endColumn: 5651 }]);
	});
});
