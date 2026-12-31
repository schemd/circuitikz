import { expect } from 'vitest';

import { stylesOf, segmentsOf } from '../src/convert.js';
import { resolveCoordinates } from '../src/coordinates.js';
import { Diagnostics } from '../src/diagnostics.js';
import { buildCircuit } from '../src/graph.js';
import { scan } from '../src/lexer.js';
import { parse } from '../src/parser.js';
import type { Span } from '../src/ast.js';
import type { Circuit } from '../src/circuit.js';
import type { CircuitikzDiagnostic } from '../src/types.js';

export const wrap = (body: string, env = ''): string => `\\begin{circuitikz}${env}\n${body}\n\\end{circuitikz}`;

/** The same front end convert runs, stopping at the graph. */
export function graphOf(source: string): { circuit: Circuit | undefined; diagnostics: CircuitikzDiagnostic[] } {
	const d = new Diagnostics(false);
	const tree = parse(scan(source, d), d);
	expect(tree, source).toBeDefined();
	const references = new Map<string, Span>(), segments = segmentsOf(resolveCoordinates(tree!, d, references), source, stylesOf(tree!.keys), d);
	expect(d.sorted(), source).toEqual([]);
	return { circuit: buildCircuit(segments, tree!.span, d, references), diagnostics: d.sorted() };
}

/** The graph of a circuit the graph accepts. */
export function accepted(body: string, env = ''): Circuit {
	const { circuit, diagnostics } = graphOf(wrap(body, env));
	expect(diagnostics, body).toEqual([]);
	return circuit!;
}

/** mulberry32: a small seeded generator, so a failure names its case. */
export const random = (seed: number) => () => {
	seed = seed + 0x6d2b79f5 | 0;
	let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
	t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
	return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

/** One segment of a random circuit: its ends in TikZ units, and its kind, with `!` when inverted. */
export interface Step { readonly from: [number, number]; readonly to: [number, number]; readonly kind: string }

/** A seeded circuit of axis-aligned wires and parts on a 2-unit grid, as TeX and as its steps. */
export function randomCircuit(seed: number): { body: string; steps: Step[] } {
	const next = random(seed), pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
	const steps: Step[] = [], statements: string[] = [];
	for (let s = 0, n = 1 + Math.floor(next() * 4); s < n; s += 1) {
		let at: [number, number] = [pick([0, 2, 4]), pick([0, 2, 4])];
		let text = `\\draw (${at[0]},${at[1]})`;
		for (let e = 0, m = 1 + Math.floor(next() * 4); e < m; e += 1) {
			const kind = pick(['--', '--', 'R', 'C', 'L', 'battery1', 'short']);
			const axis = next() < 0.5 ? 0 : 1, length = pick([-4, -2, 2, 4, ...(kind === '--' ? [0] : [])]);
			const to: [number, number] = axis === 0 ? [at[0] + length, at[1]] : [at[0], at[1] + length];
			text += `${kind === '--' ? ' --' : ` to[${kind}${next() < 0.2 && kind !== 'short' ? ',invert' : ''}]`} (${to[0]},${to[1]})`;
			steps.push({ from: at, to, kind: text.endsWith(`invert] (${to[0]},${to[1]})`) ? `${kind}!` : kind });
			at = to;
		}
		statements.push(`${text};`);
	}
	return { body: statements.join('\n'), steps };
}
