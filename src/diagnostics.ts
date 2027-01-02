import type { Span } from './ast.js';
import { SCALE } from './limits.js';
import type { CircuitikzDiagnostic, CircuitikzDiagnosticCode } from './types.js';

/** Central diagnostic sink; stable sorting preserves phase order at ties. `strict` makes a warning an error only in the
 * sorted list, so that it hides nothing a later phase finds (R-3.4, R-5.4.2). */
export class Diagnostics {
	readonly items: CircuitikzDiagnostic[] = [];

	constructor(readonly strict = false) {}

	add(code: CircuitikzDiagnosticCode, message: string, span: Span, warning = false): void {
		this.items.push({ code, message, line: span.line, column: span.column, endColumn: span.endColumn,
			severity: warning ? 'warning' : 'error' });
	}

	sorted(): CircuitikzDiagnostic[] {
		return this.items.map((item) => this.strict ? { ...item, severity: 'error' as const } : item).sort((a, b) => a.line - b.line || a.column - b.column);
	}
}

/** `advice` says what to write instead, since splitting helps one ceiling and not another. */
export function limit(d: Diagnostics, resource: string, maximum: number, advice: string, span: Span): void {
	d.add('limit', `The ${resource} limit is ${maximum}; ${advice}.`, span);
}

export function syntax(d: Diagnostics, expected: string, span: Span): void {
	d.add('syntax', `Expected ${expected}; correct the statement before converting it.`, span);
}

export function unsupported(d: Diagnostics, construct: string, span: Span): void {
	d.add('unsupported', `${construct} is not supported; use the documented CircuiTikZ subset instead.`, span);
}

/** `a, b or c`. */
const oneOf = (items: readonly string[]): string => `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;

/** A node, or something in one, that is not in the subset (R-4.3.2), whose `shapes` are the ones there are. */
export function node(d: Diagnostics, construct: string, shapes: readonly string[], span: Span): undefined {
	d.add('unsupported', `${construct} is not supported; write node[SHAPE]{} right after a point of a \\draw path, or \\node[SHAPE] at (x,y) {}, where SHAPE is ${oneOf(shapes)}.`, span);
}

export function environment(d: Diagnostics, span: Span): void {
	d.add('unsupported', 'Pass a single \\begin{circuitikz} … \\end{circuitikz} environment, with only whitespace or comments outside it.', span);
}

export function precision(d: Diagnostics, value: string, span: Span): void {
	d.add('syntax', `${value} has more than two decimal places; use at most two decimal places without rounding.`, span);
}

export function cycleAfterTo(d: Diagnostics, span: Span): void {
	d.add('unsupported', 'cycle after to[...] closes inside that component\'s drawing in CircuiTikZ; end the path at an explicit coordinate instead.', span);
}

export function overflow(d: Diagnostics, span: Span): void {
	d.add('limit', 'The coordinate exceeds the exact integer range; use smaller coordinates or relative offsets.', span);
}

export function reference(d: Diagnostics, name: string, duplicate: boolean, span: Span): void {
	d.add('reference', duplicate
		? `Coordinate ${name} is already defined; give the second definition a different name.`
		: `Coordinate ${name} is not defined; define it before using it.`, span);
}

/** A name, an anchor or a turn outside a list short enough to give, each as the author would write it. */
export function choice(d: Diagnostics, written: string, choices: readonly string[], span: Span): void {
	d.add('unsupported', `${written} is not supported; use ${choices.length === 1 ? choices[0] : oneOf(choices)} instead.`, span);
}

/** `written` is the `tr circle` of a transistor with a value, which it does not take. */
export function circle(d: Diagnostics, written: string, span: Span): void {
	d.add('unsupported', `${written} is not supported; write tr circle for the circle, or omit it for none.`, span);
}

export function presentation(d: Diagnostics, key: string, span: Span): void {
	d.add('unsupported', `Presentation option ${key} was ignored; schemd draws its own style.`, span, true);
}

function geometry(d: Diagnostics, message: string, span: Span): void {
	d.add('geometry', message, span);
}

export function componentGeometry(d: Diagnostics, from: string, to: string, reason: string, span: Span): void {
	geometry(d, `Component segment ${from} to ${to} ${reason} (endpoints in hundredths of a TikZ unit); use an axis-aligned segment at least 0.84 TikZ units long.`, span);
}

export function overlap(d: Diagnostics, span: Span): void {
	geometry(d, 'Segments overlap along their length; separate them or join them at explicit endpoints.', span);
}

export function interior(d: Diagnostics, point: string, span: Span): void {
	geometry(d, `Endpoint ${point} lies inside another segment (hundredths of a TikZ unit), which makes no connection; split that segment at the point or move the endpoint.`, span);
}

/** Where the other thing a message is about was drawn. The diagnostic's own span is the first. */
const where = (span: Span): string => `line ${span.line}, column ${span.column}`;

/** `amount` is in hundredths of a TikZ unit, as core gives it. */
export function overlapping(d: Diagnostics, other: Span, amount: number, axis: string, span: Span): void {
	geometry(d, `schemd draws this over what is at ${where(other)}: they overlap by ${amount / SCALE} TikZ units ${axis}; move the two at least that much further apart.`, span);
}

export function crowded(d: Diagnostics, other: Span, span: Span): void {
	geometry(d, `schemd has no room to route the wires around this and what is at ${where(other)}; move the two further apart, lengthen the segments next to them, or shorten a long label beside them.`, span);
}

/** `detail` is what core said or threw, or the difference between the nets (R-6.3). */
export function internal(d: Diagnostics, detail: string, span: Span): void {
	d.add('internal', `Converter bug, not a problem in the TeX: ${detail} Please report it with this input.`, span);
}
