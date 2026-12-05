import type { SchematicFence } from '@schemd/core';
import type { Span } from './ast.js';
import type { Circuit, Part } from './circuit.js';
import { MARGIN } from './limits.js';
import type { CircuitikzMapping } from './types.js';

/** What the emitter writes: the document, its fence, and one mapping for each non-blank line (R-3.5).
 * The bounds are always two numbers. Core's own fence type stops promising that in 1.4.0, where they may be `'auto'` or absent. */
export interface Emission {
	readonly source: string;
	readonly fence: SchematicFence & { readonly bounds: { readonly width: number; readonly height: number } };
	readonly sourceMap: readonly CircuitikzMapping[];
}

/** Where a part sits and which way it points (R-5.3.2). Its midpoint is floored after the y flip (R-5.3.4).
 * Core draws a part from its canonical port to its other one, so a part that starts at the other is turned round. */
function placement(circuit: Circuit, part: Part): { x: number; y: number; orientation: 'right' | 'left' | 'down' | 'up' } {
	const { minX, maxY } = circuit.bounds;
	const a = circuit.vertices[part.from]!, b = circuit.vertices[part.to]!;
	const turn = part.first === part.spec.canonical ? 1 : -1;
	const dx = (b.x - a.x) * turn, dy = (b.y - a.y) * turn;
	return {
		x: Math.floor((a.x - minX + b.x - minX) / 2) + MARGIN,
		y: Math.floor((maxY - a.y + maxY - b.y) / 2) + MARGIN,
		// TikZ's y grows upward and schemd's downward: a part drawn toward smaller y points down the page.
		// A part has a length along one axis only (R-4.4.4), so the last branch is one drawn toward larger y.
		orientation: dx > 0 ? 'right' : dx < 0 ? 'left' : dy < 0 ? 'down' : 'up'
	};
}

/** Write the schemd document of a circuit the graph accepted (R-5.3): parts in order of first appearance,
 * junctions by ID, one blank line, then the connections in the graph's order. Every number is an integer. */
export function emit(circuit: Circuit, title: string): Emission {
	const lines: string[] = [];
	const sourceMap: CircuitikzMapping[] = [];
	const add = (line: string, span: Span): void => {
		lines.push(line);
		sourceMap.push({ schemdLine: lines.length, line: span.line, column: span.column, endColumn: span.endColumn });
	};
	for (const part of circuit.parts) {
		const { x, y, orientation } = placement(circuit, part);
		const { kind, label, color, variant } = part.spec;
		// A part with no label is declared with none, so core draws only its designator (R-4.5.4).
		const options = [variant === '' ? '' : `type=${variant}`, orientation === 'right' ? '' : `orientation=${orientation}`].filter((option) => option !== '');
		add(`${kind}:${part.id}${label === undefined ? '' : ` "${label}"`} at (${x}, ${y}) #${color}${options.length === 0 ? '' : ` [${options.join(' ')}]`}`, part.span);
	}
	for (const junction of circuit.junctions) {
		const vertex = circuit.vertices[junction.vertex]!;
		add(`junction:${junction.id} at (${vertex.x - circuit.bounds.minX + MARGIN}, ${circuit.bounds.maxY - vertex.y + MARGIN}) #slate`, junction.span);
	}
	if (circuit.connections.length > 0) lines.push('');
	for (const connection of circuit.connections) add(`${connection.from} -> ${connection.to} #${connection.color} [ortho]`, connection.span);
	return { source: `${lines.join('\n')}\n`, fence: { bounds: { width: circuit.bounds.width, height: circuit.bounds.height }, title }, sourceMap };
}
