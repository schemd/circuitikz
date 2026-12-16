import { SCHEMATIC_LIMITS } from '@schemd/core';
import type { Point, Span } from './ast.js';
import type { Circuit, Connection, Junction, Part, Segment, Vertex } from './circuit.js';
import { Diagnostics, componentGeometry, interior, limit, overlap, unsupported } from './diagnostics.js';
import { LIMITS, MARGIN, SCALE } from './limits.js';
import { canonical } from './topology.js';

interface Interval { readonly low: number; readonly high: number; readonly span: Span }

const DIR_STRIDE = SCHEMATIC_LIMITS.maximumBound * 2 + 1;

/** Group collinear segments by primitive integer direction and offset, then sweep intervals. */
function checkOverlaps(segments: readonly Segment[], vertices: readonly Vertex[], minX: number, minY: number, diagnostics: Diagnostics): boolean | undefined {
	const lines = new Map<number, { dx: number; dy: number; offsets: Map<number, Interval[]> }>();
	for (const segment of segments) {
		let dx = segment.to.x - segment.from.x, dy = segment.to.y - segment.from.y;
		if (dx === 0 && dy === 0) continue;
		if (dy === 0) dx = 1;
		else if (dx === 0) dy = 1;
		else {
			let a = Math.abs(dx), b = Math.abs(dy);
			while (b !== 0) { const next = a % b; a = b; b = next; }
			dx /= a; dy /= a;
			if (dx < 0) { dx = -dx; dy = -dy; }
		}
		const dirKey = dx * DIR_STRIDE + dy;
		let line = lines.get(dirKey);
		if (line === undefined) {
			if (lines.size === LIMITS.directions) { limit(diagnostics, 'wire directions', LIMITS.directions, 'draw the wires horizontally or vertically', segment.span); return undefined; }
			line = { dx, dy, offsets: new Map() }; lines.set(dirKey, line);
		}
		const offset = dx * (segment.from.y - minY) - dy * (segment.from.x - minX);
		const start = dx === 0 ? segment.from.y : segment.from.x;
		const end = dx === 0 ? segment.to.y : segment.to.x;
		let group = line.offsets.get(offset);
		if (group === undefined) { group = []; line.offsets.set(offset, group); }
		group.push({ low: start < end ? start : end, high: start < end ? end : start, span: segment.span });
	}
	let overlapping = false, inside = false;
	for (const { offsets } of lines.values()) {
		for (const group of offsets.values()) {
			if (group.length < 2) continue;
			group.sort((a, b) => a.low - b.low || a.span.start - b.span.start);
			let high = group[0]!.high;
			for (let i = 1; i < group.length; i += 1) {
				const item = group[i]!;
				if (item.low < high) { overlap(diagnostics, item.span); overlapping = true; }
				if (item.high > high) high = item.high;
			}
		}
	}
	if (overlapping) return true;
	for (const v of vertices) {
		for (const { dx, dy, offsets } of lines.values()) {
			const group = offsets.get(dx * (v.y - minY) - dy * (v.x - minX));
			if (group === undefined) continue;
			const at = dx === 0 ? v.y : v.x;
			let low = 0, high = group.length;
			while (low < high) { const mid = (low + high) >> 1; if (group[mid]!.low < at) low = mid + 1; else high = mid; }
			if (low > 0 && at < group[low - 1]!.high) { interior(diagnostics, `(${v.x},${v.y})`, v.span); inside = true; break; }
		}
	}
	return inside;
}

interface Anchor { readonly terminal: string; readonly color: string; readonly order: number; readonly start: boolean; readonly span: Span; readonly ground: boolean }
interface Link { readonly from: number; readonly to: number; readonly order: number; readonly wire: boolean; readonly span: Span }

/** Build expected nets before emission and independently contract a source-ordered
 * wire forest into terminal/junction connections. No emitted text is read here. */
export function buildCircuit(segments: readonly Segment[], span: Span, diagnostics: Diagnostics): Circuit | undefined {
	const vertices: { x: number; y: number; span: Span; degree: number }[] = [];
	const byX = new Map<number, Map<number, number>>();
	const parents: number[] = [];
	const find = (id: number): number => {
		let root = id;
		while (parents[root] !== root) root = parents[root]!;
		while (id !== root) { const next = parents[id]!; parents[id] = root; id = next; }
		return root;
	};
	const join = (a: number, b: number): boolean => {
		const left = find(a), right = find(b);
		if (left === right) return false;
		if (left < right) parents[right] = left; else parents[left] = right;
		return true;
	};
	const vertex = (p: Point, source: Span): number => {
		let col = byX.get(p.x), id = col?.get(p.y);
		if (id === undefined) {
			id = parents.length; parents.push(id);
			if (col === undefined) { col = new Map(); byX.set(p.x, col); }
			col.set(p.y, id); vertices.push({ x: p.x, y: p.y, span: source, degree: 0 });
		}
		return id;
	};
	const parts: Part[] = [], partAt = new Map<number, Part>(), counts = new Map<string, number>(), links: Link[] = [];
	for (let index = 0; index < segments.length; index += 1) {
		const segment = segments[index]!, spec = segment.spec;
		if ((spec === undefined || spec.kind === 'wire') && segment.from.x === segment.to.x && segment.from.y === segment.to.y) continue;
		const from = vertex(segment.from, segment.fromSpan), to = vertex(segment.to, segment.toSpan);
		const ground = spec?.kind === 'ground';
		vertices[from]!.degree += 1; if (!ground) vertices[to]!.degree += 1;
		if (spec === undefined || spec.kind === 'wire') {
			if (join(from, to)) links.push({ from, to, order: index * 2, wire: true, span: segment.span });
			continue;
		}
		const dx = segment.to.x - segment.from.x, dy = segment.to.y - segment.from.y;
		if (!ground && (dx !== 0 && dy !== 0 || Math.abs(dx) + Math.abs(dy) < 84)) {
			componentGeometry(diagnostics, `(${segment.from.x},${segment.from.y})`, `(${segment.to.x},${segment.to.y})`,
				dx !== 0 && dy !== 0 ? 'is diagonal' : dx === 0 && dy === 0 ? 'has zero length' : 'is too short', segment.span);
		}
		const count = (counts.get(spec.prefix) ?? 0) + 1; counts.set(spec.prefix, count);
		const part: Part = { id: `${spec.prefix}${count}`, spec, from, to, first: spec.inverted ? spec.last : spec.first,
			last: spec.inverted ? spec.first : spec.last, span: segment.span };
		parts.push(part); partAt.set(index, part);
	}
	let minX = 0, maxX = 0, minY = 0, maxY = 0;
	if (vertices.length > 0) {
		minX = maxX = vertices[0]!.x; minY = maxY = vertices[0]!.y;
		for (const v of vertices) {
			if (v.x < minX) minX = v.x; else if (v.x > maxX) maxX = v.x;
			if (v.y < minY) minY = v.y; else if (v.y > maxY) maxY = v.y;
		}
	}
	if (maxX - minX + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound || maxY - minY + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound) {
		limit(diagnostics, 'canvas extent', (SCHEMATIC_LIMITS.maximumBound - 2 * MARGIN) / SCALE, 'draw the circuit within that many TikZ units across and down', span); return undefined;
	}
	const ambiguous = checkOverlaps(segments, vertices, minX, minY, diagnostics);
	if (ambiguous === undefined) return undefined;
	const junctions: Junction[] = [], anchors = new Map<number, Anchor>();
	for (let id = 0; id < vertices.length; id += 1) {
		const v = vertices[id]!;
		if (v.degree < 3) continue;
		if (junctions.length === LIMITS.junctions) { limit(diagnostics, 'junctions', LIMITS.junctions, 'split the circuit across several documents', v.span); return undefined; }
		const name = `J${junctions.length + 1}`;
		junctions.push({ id: name, vertex: id, span: v.span });
		anchors.set(id, { terminal: `${name}.node`, color: 'slate', order: -1, start: false, span: v.span, ground: false });
	}
	if (parts.length === 0) unsupported(diagnostics, 'A circuit without components', span);
	const expected = new Map<number, string[]>();
	let extra = vertices.length;
	const addTerminal = (part: Part, index: number, at: number, port: string, start: boolean, ground: boolean): void => {
		const terminal = `${part.id}.${port}`, root = find(at), order = index * 2 + (start ? 0 : 1);
		let terminals = expected.get(root);
		if (terminals === undefined) { terminals = []; expected.set(root, terminals); }
		terminals.push(terminal);
		const id = extra++;
		anchors.set(id, { terminal, color: part.spec.color, order, start, span: part.span, ground });
		links.push({ from: start ? at : id, to: start ? id : at, wire: false, order, span: part.span });
	};
	for (const [index, part] of partAt) {
		const ground = part.spec.kind === 'ground';
		addTerminal(part, index, part.from, part.first, true, ground);
		if (!ground) addTerminal(part, index, part.to, part.last, false, false);
	}
	const adjacency: number[][] = Array.from({ length: extra }, () => []);
	for (let i = 0; i < links.length; i += 1) { const e = links[i]!; adjacency[e.from]!.push(i); adjacency[e.to]!.push(i); }
	const orphans = new Set<number>();
	if (!ambiguous) for (const edge of links) {
		if (!edge.wire) continue;
		const net = find(edge.from);
		if (!expected.has(net) && !orphans.has(net)) { orphans.add(net); unsupported(diagnostics, 'A wire connected to nothing', edge.span); }
	}
	const connections: Connection[] = [], visited = new Uint8Array(links.length);
	for (const [origin, anchor] of anchors) {
		for (const first of adjacency[origin]!) {
			if (visited[first] !== 0) continue;
			let at = origin, next = first, earliestWire: Link | undefined, earliestForward = false, lastWire: Link | undefined;
			for (;;) {
				const edge = links[next]!; visited[next] = 1;
				const stepForward = edge.from === at;
				if (edge.wire) {
					lastWire = edge;
					if (earliestWire === undefined || edge.order < earliestWire.order) { earliestWire = edge; earliestForward = stepForward; }
				}
				at = stepForward ? edge.to : edge.from;
				const adj = adjacency[at]!;
				if (anchors.has(at) || adj.length !== 2) break;
				next = adj[0] === next ? adj[1]! : adj[0]!;
			}
			const other = anchors.get(at);
			if (other === undefined) {
				if (lastWire !== undefined && vertices[at]!.degree === 1 && !ambiguous && expected.has(find(at))) unsupported(diagnostics, 'A wire with an unconnected end', lastWire.span);
				continue;
			}
			let forward = earliestWire !== undefined ? earliestForward : anchor.order < 0 ? other.start : true;
			const order = earliestWire !== undefined ? earliestWire.order : anchor.order < 0 ? other.order : anchor.order;
			const source = earliestWire !== undefined ? earliestWire.span : other.span;
			if (anchor.ground !== other.ground) forward = other.ground;
			connections.push({ from: forward ? anchor.terminal : other.terminal, to: forward ? other.terminal : anchor.terminal,
				color: forward ? anchor.color : other.color, span: source, order });
		}
	}
	connections.sort((a, b) => a.order - b.order);
	return { vertices, parts, junctions, connections, expected: canonical([...expected.values()]), bounds: { minX, maxY } };
}
