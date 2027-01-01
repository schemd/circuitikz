import type { SchematicFence, SchematicLabelMode, SchematicLabelPosition } from '@schemd/core';
import type { Span } from './ast.js';
import type { Circuit } from './circuit.js';
import { GROUND, MARGIN } from './limits.js';
import type { CircuitikzMapping } from './types.js';

/** What the emitter writes: the document, its fence, and one mapping for each non-blank line (R-3.5).
 * The fence states no size: its bounds are `'auto'`, and core measures the sheet from the drawing (R-5.3.1). */
export interface Emission {
	readonly source: string;
	readonly fence: SchematicFence;
	readonly sourceMap: readonly CircuitikzMapping[];
}

const DIRS = ['right', 'down', 'left', 'up'] as const;
const SIDES: readonly SchematicLabelPosition[] = ['top', 'right', 'bottom', 'left'];

const direction = (dx: number, dy: number): number => dx < 0 ? 2 : dy < 0 ? 1 : dy > 0 ? 3 : 0;

/** Write the schemd document of a circuit the graph accepted (R-5.3): parts in order of first appearance,
 * junctions by ID, one blank line, then the connections in the graph's order. Every number is an integer. */
export function emit(circuit: Circuit, title: string, labels: SchematicLabelMode = 'both'): Emission {
	const lines: string[] = [];
	const sourceMap: CircuitikzMapping[] = [];
	const { minX, maxY } = circuit.bounds;
	const add = (line: string, span: Span): void => {
		lines.push(line);
		sourceMap.push({ schemdLine: lines.length, line: span.line, column: span.column, endColumn: span.endColumn });
	};
	for (const part of circuit.parts) {
		const { from: a, to: b } = part;
		// Translate each endpoint before adding. Only their local offsets fit safely in the sum.
		const x = Math.floor(((a.x - minX) + (b.x - minX)) / 2) + MARGIN;
		const y = Math.floor(((maxY - a.y) + (maxY - b.y)) / 2) + MARGIN;
		const { kind, label, labelSide, color, variant, standard, enclosure, canonical } = part.spec;
		if (kind === 'ground') { add(`ground:${part.id} at (${x}, ${y + GROUND}) #${color} [style=${variant} label-pos=right]`, part.span); continue; }
		// TikZ's y grows upward and schemd's downward: a part drawn toward smaller y points down the page.
		// Core draws a part from its canonical port to its other one, so a part that starts at the other is turned round.
		const dx = b.x - a.x, dy = b.y - a.y;
		const dir = direction(dx, dy);
		const orientation = DIRS[part.first === canonical ? dir : dir ^ 2]!;
		// A part with no label is declared with none, so core draws only its designator (R-4.5.4).
		const opts: string[] = [];
		if (variant !== '') opts.push(`type=${variant}`);
		if (standard !== undefined) opts.push(`standard=${standard}`);
		if (enclosure !== undefined) opts.push(`enclosure=${enclosure}`);
		if (orientation !== 'right') opts.push(`orientation=${orientation}`);
		if (labelSide !== undefined) opts.push(`label-pos=${SIDES[labelSide === 'ccw' ? dir : dir ^ 2]!}`);
		add(`${kind}:${part.id}${label === undefined ? '' : ` "${label}"`} at (${x}, ${y}) #${color}${opts.length === 0 ? '' : ` [${opts.join(' ')}]`}`, part.span);
	}
	for (const junction of circuit.junctions) {
		const vertex = circuit.vertices[junction.vertex]!;
		add(`junction:${junction.id} at (${vertex.x - minX + MARGIN}, ${maxY - vertex.y + MARGIN}) #slate`, junction.span);
	}
	if (circuit.connections.length > 0) lines.push('');
	for (const connection of circuit.connections) add(`${connection.from} -> ${connection.to} #${connection.color} [ortho]`, connection.span);
	if (circuit.measurements) {
		lines.push('');
		for (const { from, to, wire, mark, start, end } of circuit.measurements) {
			const { current, label, reverse, below, before } = mark;
			const dx = to.x - from.x, dy = to.y - from.y;
			const dir = Math.abs(dx) >= Math.abs(dy) ? direction(dx, 0) : direction(0, dy);
			// A routed short can turn before its arrow. Only core knows that tangent.
			const side = wire ? 'auto' : SIDES[below ? dir ^ 2 : dir];
			const text = mark.shorthand && (labels === 'none' || labels === 'id') ? '' : ` "${label}"`;
			// Core measures before/after along the arrow. TeX uses the original path.
			const position = current ? before !== reverse ? ' pos=before' : ' pos=after' : '';
			add(`${current ? 'current' : 'voltage'}${text} ${current ? 'along' : 'across'} ${reverse ? end : start} -> ${reverse ? start : end} [side=${side}${position}]`, mark.span);
		}
	}
	return { source: `${lines.join('\n')}\n`, fence: labels === 'both' ? { bounds: 'auto', title } : { bounds: 'auto', title, labels }, sourceMap };
}
