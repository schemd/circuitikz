import { resolveCoordinates } from './coordinates.js';
import { Diagnostics, limit, unsupported } from './diagnostics.js';
import { emit } from './emitter.js';
import { GROUND, partOf, presentationKey } from './components.js';
import { buildCircuit } from './graph.js';
import { scan, textOf } from './lexer.js';
import { optionsOf } from './options.js';
import { parse } from './parser.js';
import { verify } from './verify.js';
import type { Key, ResolvedSegment } from './ast.js';
import type { Segment } from './circuit.js';
import type { CircuitikzConversion, ConvertCircuitikzOptions } from './types.js';

/** CircuiTikZ's choices for voltage dir, pgfcirc.defines.tex: the first two set \ifpgf@circ@fixbatteries, the others clear it.
 * The value is read as TeX reads it, so a comment inside it joins its two halves; the subset takes it as one bare word. */
const DIRECTIONS = ['RP', 'EF', 'old', 'noold'];
const direction = (key: Key): number => key.name === 'voltage dir' && key.value !== undefined ? DIRECTIONS.indexOf(textOf(key.value)) : -1;

/** Whether an environment's voltage dir turns batteries round (R-4.4.3). pgfkeys runs the keys in order, so the last one
 * wins; with none, the flag keeps CircuiTikZ's default, clear, as after old. */
export function fixesBatteries(keys: readonly Key[]): boolean {
	return (keys.map(direction).filter((choice) => choice >= 0).at(-1) ?? 2) < 2;
}

/** Only keys explicitly listed in R-4.4.2 can be ignored with a warning; voltage dir is read on the environment only (R-4.1.2). */
function keysOf(keys: readonly Key[], diagnostics: Diagnostics, environment: boolean): void {
	for (const key of keys) {
		if (environment && direction(key) >= 0) continue;
		if (!presentationKey(key, diagnostics)) unsupported(diagnostics, `Option ${key.name}`, key.span);
	}
}

/** Give each to[...] its part, and split |- and -| at their corner, which is a vertex of the graph (R-4.3.2). */
export function segmentsOf(resolved: readonly ResolvedSegment[], source: string, fixBatteries: boolean, diagnostics: Diagnostics): Segment[] {
	const segments: Segment[] = [];
	for (const segment of resolved) {
		const spec = segment.operation === 'to' ? partOf(segment.keys, source, fixBatteries, segment.span, diagnostics) : segment.operation === 'ground' ? GROUND : undefined;
		if (segment.operation === '|-' || segment.operation === '-|') {
			const corner = segment.operation === '|-' ? { x: segment.from.x, y: segment.to.y } : { x: segment.to.x, y: segment.from.y };
			segments.push({ ...segment, to: corner, toSpan: segment.span, spec });
			segments.push({ ...segment, from: corner, fromSpan: segment.span, spec });
		} else segments.push({ ...segment, spec });
	}
	return segments;
}

/**
 * Convert one circuitikz environment to schemd source. The result is `ok` only once `@schemd/core` has
 * accepted the document and built from it the nets the TeX describes (R-6.3); otherwise there is no source at all.
 * Invalid host arguments throw TypeError; every problem in the TeX is reported in diagnostics.
 */
export function convertCircuitikz(source: string, options?: ConvertCircuitikzOptions): CircuitikzConversion {
	if (typeof source !== 'string') throw new TypeError('source must be a string containing one circuitikz environment.');
	const settings = optionsOf(options);
	const diagnostics = new Diagnostics(settings.strict);
	if (source.length > settings.maxSourceLength) {
		limit(diagnostics, 'source length', settings.maxSourceLength, 'convert a shorter document', { start: 0, end: 0, line: 1, column: 1, endColumn: 1 });
	} else {
		const tokens = scan(source, diagnostics);
		if (diagnostics.items.length === 0) {
			const tree = parse(tokens, diagnostics, (keys, environment) => keysOf(keys, diagnostics, environment));
			if (tree !== undefined) {
				const segments = segmentsOf(resolveCoordinates(tree, diagnostics), source, fixesBatteries(tree.keys), diagnostics);
				const failed = (): boolean => diagnostics.items.some((item) => item.severity === 'error');
				// The graph is built only from a path that resolved and parsed cleanly, so its findings are never cascades.
				const circuit = failed() ? undefined : buildCircuit(segments, tree.span, diagnostics);
				if (circuit !== undefined && !failed()) {
					const output = emit(circuit, settings.title, settings.labels);
					verify(circuit, output, diagnostics, tree.span);
					if (!failed()) return { ok: true, ...output, diagnostics: diagnostics.sorted() };
				}
			}
		}
	}
	return { ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: diagnostics.sorted() };
}
