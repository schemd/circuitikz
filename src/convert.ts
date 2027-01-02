import { SCHEMATIC_LIMITS } from '@schemd/core';
import { resolveCoordinates } from './coordinates.js';
import { Diagnostics, limit, unsupported } from './diagnostics.js';
import { emit } from './emitter.js';
import { NODES, isPole, partOf, poleOf, presentationKey, type Styles } from './components.js';
import { labelOf } from './labels.js';
import { buildCircuit } from './graph.js';
import { scan, textOf } from './lexer.js';
import { optionsOf } from './options.js';
import { parse } from './parser.js';
import { verify } from './verify.js';
import type { Key, ResolvedSegment, Span } from './ast.js';
import type { Segment } from './circuit.js';
import type { CircuitikzConversion, CircuitikzDiagnostic, ConvertCircuitikzOptions } from './types.js';

/** CircuiTikZ's choices for voltage dir, pgfcirc.defines.tex: the first two set \ifpgf@circ@fixbatteries, the others clear it.
 * The value is read as TeX reads it, so a comment inside it joins its two halves; the subset takes it as one bare word. */
const DIRECTIONS = ['RP', 'EF', 'old', 'noold'];
const direction = (key: Key): number => key.name === 'voltage dir' && key.value !== undefined ? DIRECTIONS.indexOf(textOf(key.value)) : -1;

/** CircuiTikZ's two resistor styles, pgfcircbipoles.tex lines 113-114; the subset takes them bare, as one key each. */
const RESISTORS = ['american resistors', 'european resistors'];
const resistors = (key: Key): number => key.value === undefined ? RESISTORS.indexOf(key.name) : -1;

/** CircuiTikZ's three inductor styles, pgfcircbipoles.tex lines 1408-1410, taken bare as the resistor styles are. */
const INDUCTORS = ['american inductors', 'cute inductors', 'european inductors'];
const inductors = (key: Key): number => key.value === undefined ? INDUCTORS.indexOf(key.name) : -1;

/** What an environment's options set. pgfkeys runs the keys in order, so the last one of each kind wins. With no voltage dir,
 * everything is drawn as after noold (R-4.4.3): RP and EF turn batteries round, old and RP turn V and sV round (#47).
 * With no resistor style, R is American; with no inductor style, L is cute, circuitikz.sty line 360 (R-4.4.1). */
export function stylesOf(keys: readonly Key[]): Styles {
	const last = (choose: (key: Key) => number, otherwise: number): number => {
		for (let i = keys.length - 1; i >= 0; i--) {
			const choice = choose(keys[i]!);
			if (choice >= 0) return choice;
		}
		return otherwise;
	};
	const voltage = last(direction, 3);
	return { fixBatteries: voltage < 2, flipVoltages: voltage % 2 === 0, european: last(resistors, 0) === 1, europeanInductors: last(inductors, 1) === 2 };
}

/** Only keys explicitly listed in R-4.4.2 can be ignored with a warning; voltage dir is read on the environment only (R-4.1.2). */
function keysOf(keys: readonly Key[], diagnostics: Diagnostics, environment: boolean): void {
	for (const key of keys) {
		if (environment && (direction(key) >= 0 || resistors(key) >= 0 || inductors(key) >= 0)) continue;
		// [european] also sets logic ports and surge arresters, so it waits until every family it sets has a mapping (R-4.1.2, #52).
		if (environment && key.name === 'european' && key.value === undefined) diagnostics.add('unsupported', 'Option european is not supported, as it also sets styles schemd has no mapping for; use [european resistors, european inductors].', key.span);
		else if (!presentationKey(key, diagnostics)) unsupported(diagnostics, `Option ${key.name}`, key.span);
	}
}

/** Give each to[...] its part and its poles, and each node its part, and split |- and -| at their corner, which is a vertex of the graph (R-4.3.2). */
export function segmentsOf(resolved: readonly ResolvedSegment[], source: string, styles: Styles, diagnostics: Diagnostics): Segment[] {
	let referenceCount = 0;
	const segments: Segment[] = [];
	for (const segment of resolved) {
		const { text, shape, from, to, fromSpan, toSpan, span, leads, circled } = segment, row = shape === undefined ? undefined : NODES[shape]!.part;
		const part = row?.kind === 'transistor' && circled ? { ...row, enclosure: undefined } : row;
		const spec = segment.operation === 'to' ? partOf(segment.keys, source, styles, span, diagnostics)
			: part && text!.length > 0 ? { ...part, label: labelOf(text!, source, diagnostics) } : part;
		if (spec?.marks) for (const mark of spec.marks) {
			if (++referenceCount > SCHEMATIC_LIMITS.maxAnnotations) { limit(diagnostics, 'reference', SCHEMATIC_LIMITS.maxAnnotations, 'split the drawing', mark.span); return []; }
		}
		if (segment.operation === '|-' || segment.operation === '-|') {
			const corner = segment.operation === '|-' ? { x: from.x, y: to.y } : { x: to.x, y: from.y };
			segments.push({ from, to: corner, fromSpan, toSpan: span, span, spec });
			segments.push({ from: corner, to, fromSpan: span, toSpan, span, spec });
		} else if (spec?.kind !== 'open' || spec.marks) segments.push({ from, to, fromSpan, toSpan, span, spec, ...(leads && { leads }) });
		// Each pole key sets both ends, so the last one wins; an invert turns the part and not its poles.
		let pole: Key | undefined;
		for (let i = segment.keys.length - 1; i >= 0; i--) if (isPole(segment.keys[i]!)) { pole = segment.keys[i]; break; }
		pole?.name.split('-').forEach((end, index) => {
			const [at, atSpan] = index === 0 ? [from, fromSpan] : [to, toSpan];
			if (end !== '') segments.push({ from: at, to: at, fromSpan: atSpan, toSpan: atSpan, span: pole.span, spec: poleOf(end === '*', pole.name) });
		});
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
				const references = new Map<string, Span>();
				const segments = segmentsOf(resolveCoordinates(tree, diagnostics, references), source, stylesOf(tree.keys), diagnostics);
				const failed = (items: readonly CircuitikzDiagnostic[] = diagnostics.items): boolean => items.some((item) => item.severity === 'error');
				// The graph is built only from a path that resolved and parsed cleanly, so its findings are never cascades.
				const circuit = failed() ? undefined : buildCircuit(segments, tree.span, diagnostics, references);
				if (circuit !== undefined && !failed()) {
					const output = emit(circuit, settings.title, settings.labels);
					verify(circuit, output, diagnostics, tree.span);
					const found = diagnostics.sorted();
					if (!failed(found)) return { ok: true, ...output, diagnostics: found };
				}
			}
		}
	}
	return { ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: diagnostics.sorted() };
}
