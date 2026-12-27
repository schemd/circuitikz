/// <reference types="vite/client" />
import { buildNetlist, compileSchematic, diagnoseSchematic, parseSchematicFence } from '@schemd/core';
import { describe, expect, it } from 'vitest';

import { connectivityDifference, connectivityOf, convertCircuitikz } from '../src/index';
import { DEFINITIONS } from '../src/components';
import { graphOf } from './support.js';

/**
 * The conformance corpus: one directory per case under
 * `tests/fixtures/conformance/`, each holding
 *
 * - `input.tex`: the CircuiTikZ, exactly as an author would write it;
 * - `expected.schemd`: the byte-exact document the converter must emit;
 * - `meta.json`: the fence, where the case came from, a note on anything
 *   non-obvious it pins, and the connectivity the TeX describes.
 *
 * The suite checks the corpus itself: every expected document must be one
 * `@schemd/core` accepts, routes on its first pass, and wires as the TeX does.
 * It also checks the converter against it (R-7.2.2): `convertCircuitikz(input.tex)`
 * must be `ok` and equal `expected.schemd` byte for byte, with the fence in
 * `meta.json`. The connectivity in `meta.json` is written by hand, and must be
 * the one the graph computes from the TeX before any schemd text exists (R-6.1).
 */

interface Meta {
	readonly origin: string;
	readonly fence: string;
	readonly note: string;
	readonly connectivity: readonly (readonly string[])[];
}

const read = (pattern: Record<string, unknown>) =>
	new Map(Object.entries(pattern).map(([path, value]) => [path.split('/').at(-2)!, value]));

const inputs = read(import.meta.glob('./fixtures/conformance/*/input.tex', { query: '?raw', import: 'default', eager: true }));
const outputs = read(import.meta.glob('./fixtures/conformance/*/expected.schemd', { query: '?raw', import: 'default', eager: true }));
const metas = read(import.meta.glob('./fixtures/conformance/*/meta.json', { import: 'default', eager: true }));

const cases = [...inputs.keys()].sort();

describe('conformance corpus', () => {
	it('finds the cases it is meant to check', () => {
		/* A glob that matched nothing would make every other case vacuous. */
		expect(cases).toContain('series-battery');
		expect(cases.length).toBeGreaterThanOrEqual(6);
	});

	it('inverts every name of every polar kind in at least one case (R-4.4.2)', () => {
		// Resistors, capacitors and inductors draw both ends alike, and a short or an open has no part.
		const polar = DEFINITIONS.filter(([, definition]) => definition.variant === 'polarized' || !['resistor', 'capacitor', 'inductor', 'wire', 'open'].includes(definition.kind)).flatMap(([names]) => names);
		const inverted = new Set([...inputs.values()].flatMap((input) => [...String(input).matchAll(/to\[([^\]]*)\]/g)]
			.map((match) => match[1]!.split(',').map((key) => key.trim())).filter((keys) => keys.includes('invert')).flat()));
		expect(polar.length).toBeGreaterThan(0);
		expect(polar.filter((name) => !inverted.has(name))).toEqual([]);
	});

	it('gives every case all three files', () => {
		expect([...outputs.keys()].sort()).toEqual(cases);
		expect([...metas.keys()].sort()).toEqual(cases);
	});

	describe.each(cases)('%s', (name) => {
		const input = inputs.get(name) as string;
		const expected = outputs.get(name) as string;
		const meta = metas.get(name) as Meta;
		const fence = parseSchematicFence(meta.fence)!;

		it('records where it came from and what it pins', () => {
			expect(meta.origin.length).toBeGreaterThan(0);
			// CircuiTikZ mirrors an inverted symbol; it is core that turns it round (R-4.4.2).
			expect(meta.origin).not.toMatch(/round \(xscale -1\)/);
			expect(meta.note.length).toBeGreaterThan(0);
			expect(input).toMatch(/^\\begin\{circuitikz\}/);
		});

		it('ends every file with exactly one newline', () => {
			for (const text of [input, expected]) expect(text).toMatch(/[^\n]\n$/);
		});

		it('expects a document schemd accepts without a single diagnostic', () => {
			expect(diagnoseSchematic(expected, fence)).toEqual([]);
		});

		it('expects a document that routes on its first pass', () => {
			expect(compileSchematic(expected, fence).routing.attempts).toBe(0);
		});

		it('expects the connectivity the TeX describes', () => {
			const actual = connectivityOf(buildNetlist(compileSchematic(expected, fence).document));
			expect(connectivityDifference(meta.connectivity, actual)).toBeUndefined();
		});

		it('is what convertCircuitikz returns for its input, byte for byte, in the same fence (R-7.2.2)', () => {
			const result = convertCircuitikz(input, { title: fence.title! });
			expect(result.diagnostics).toEqual([]);
			expect(result.ok).toBe(true);
			expect(result.source).toBe(expected);
			expect(result.fence).toEqual(fence);
			// One mapping for each line that is not blank (R-3.5).
			expect(result.sourceMap.map((mapping) => mapping.schemdLine)).toEqual(expected.split('\n').flatMap((line, index) => line === '' ? [] : [index + 1]));
		});

		it('declares the connectivity the graph computes from the TeX alone (R-6.1)', () => {
			expect(connectivityDifference(meta.connectivity, graphOf(input).circuit!.expected)).toBeUndefined();
		});
	});
});
