import { SCHEMATIC_LIMITS } from '@schemd/core';
import type { Point, Span } from './ast.js';
import type { Circuit, Connection, Junction, Measurement, Part, Segment } from './circuit.js';
import { Diagnostics, componentGeometry, interior, limit, overlap, presentation, unsupported } from './diagnostics.js';
import { GROUND, LIMITS, MARGIN, SCALE } from './limits.js';
import { canonical } from './topology.js';

/** A segment on its line, by its place in the list. */
interface Interval { readonly low: number; readonly high: number; readonly index: number; readonly span: Span }
/** The segments by primitive integer direction and offset from an origin near them, each group in the order it lies along its line. */
interface Lines { readonly origin: Point; readonly directions: Map<number, { readonly dx: number; readonly dy: number; readonly offsets: Map<number, Interval[]> }> }

const DIR_STRIDE = SCHEMATIC_LIMITS.maximumBound * 2 + 1;

function linesOf(segments: readonly Segment[], origin: Point, diagnostics: Diagnostics): Lines | undefined {
	const directions: Lines['directions'] = new Map();
	// A node with pins is in the way along the line it draws from each of them.
	for (const [index, { span, leads, ...whole }] of segments.entries()) for (const segment of leads ?? [whole]) {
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
		let line = directions.get(dirKey);
		if (line === undefined) {
			if (directions.size === LIMITS.directions) { limit(diagnostics, 'wire directions', LIMITS.directions, 'draw the wires horizontally or vertically', span); return undefined; }
			line = { dx, dy, offsets: new Map() }; directions.set(dirKey, line);
		}
		const offset = dx * (segment.from.y - origin.y) - dy * (segment.from.x - origin.x);
		const start = dx === 0 ? segment.from.y : segment.from.x;
		const end = dx === 0 ? segment.to.y : segment.to.x;
		let group = line.offsets.get(offset);
		if (group === undefined) { group = []; line.offsets.set(offset, group); }
		group.push({ low: start < end ? start : end, high: start < end ? end : start, index, span });
	}
	for (const { offsets } of directions.values()) for (const group of offsets.values()) group.sort((a, b) => a.low - b.low || a.span.start - b.span.start);
	return { origin, directions };
}

/** Report each segment that runs along another (R-5.1.7). */
function checkOverlaps({ directions }: Lines, diagnostics: Diagnostics): boolean {
	let overlapping = false;
	for (const { offsets } of directions.values()) {
		for (const group of offsets.values()) {
			let high = group[0]!.high;
			for (let i = 1; i < group.length; i += 1) {
				const item = group[i]!;
				if (item.low < high) { overlap(diagnostics, item.span); overlapping = true; }
				if (item.high > high) high = item.high;
			}
		}
	}
	return overlapping;
}

/** The segments that hold a point strictly inside, by their place in the list: at most one in each direction. */
function through({ origin, directions }: Lines, p: Point): number[] {
	const found: number[] = [];
	for (const { dx, dy, offsets } of directions.values()) {
		const group = offsets.get(dx * (p.y - origin.y) - dy * (p.x - origin.x));
		if (group === undefined) continue;
		const at = dx === 0 ? p.y : p.x;
		let low = 0, high = group.length;
		while (low < high) { const mid = (low + high) >> 1; if (group[mid]!.low < at) low = mid + 1; else high = mid; }
		if (low > 0 && at < group[low - 1]!.high) found.push(group[low - 1]!.index);
	}
	return found;
}

const isWire = ({ spec }: Segment): boolean => spec === undefined || spec.kind === 'wire';

/** Cut each wire at the dots inside it, so that a dot's point is an end of every wire through it (R-5.1.4). */
function cutWires(segments: readonly Segment[], dots: readonly Segment[], lines: Lines): Segment[] {
	const cuts = new Map<number, Segment[]>();
	for (const dot of dots) for (const index of through(lines, dot.from)) {
		const inside = cuts.get(index);
		if (inside === undefined) cuts.set(index, [dot]); else inside.push(dot);
	}
	return segments.flatMap((segment, index) => {
		const { from, to, toSpan } = segment, inside = isWire(segment) ? cuts.get(index) : undefined;
		if (inside === undefined) return [segment];
		const distance = ({ from: { x, y } }: Segment): number => Math.abs(x - from.x) + Math.abs(y - from.y);
		// Two dots at one distance along a wire are one point, and cut it once.
		const ends = [segment, ...inside.sort((a, b) => distance(a) - distance(b)).filter((dot, i, all) => i === 0 || distance(dot) !== distance(all[i - 1]!))];
		return ends.map((end, i): Segment => ({ ...segment, from: end.from, to: ends[i + 1]?.from ?? to, toSpan: ends[i + 1]?.fromSpan ?? toSpan }));
	});
}

interface Anchor { readonly terminal: string; readonly color: string; readonly order: number; readonly start: boolean; readonly span: Span; readonly ground: boolean }
interface Link { readonly from: number; readonly to: number; readonly order: number; readonly wire: boolean; readonly span: Span }

/** Build expected nets before emission and independently contract a source-ordered
 * wire forest into terminal/junction connections. No emitted text is read here.
 * `references` has the first reference to each pin, by its point as `(x,y)`. */
export function buildCircuit(drawn: readonly Segment[], span: Span, diagnostics: Diagnostics, references: ReadonlyMap<string, Span> = new Map()): Circuit | undefined {
	const dots = drawn.filter(({ spec }) => spec?.kind === 'dot');
	// Keep only annotated paths, in input order. Reuse the terminal names
	// when they are known, including for a measurement drawn before its parts.
	let measureWire = false;
	let targets: Map<Segment, [string, string] | undefined> | undefined;
	// Neither an open nor a zero-length wire contributes to the graph.
	const placed = drawn.filter((segment) => {
		const spec = segment.spec;
		if (spec?.marks) {
			(targets ??= new Map()).set(segment, undefined);
			if (spec.kind === 'wire') measureWire = true;
		}
		return spec?.kind !== 'dot' && spec?.kind !== 'open' && !(isWire(segment) && segment.from.x === segment.to.x && segment.from.y === segment.to.y);
	});

	const origin = placed[0]?.from ?? { x: 0, y: 0 };
	let { x: minX, y: minY } = origin, { x: maxX, y: maxY } = origin;
	for (const { from, to, spec, span: at, leads } of placed) {
		const dx = to.x - from.x, dy = to.y - from.y;
		for (const { x, y } of leads?.map((lead) => lead.from) ?? [from, to]) {
			minX = Math.min(minX, x); maxX = Math.max(maxX, x);
			minY = Math.min(minY, y); maxY = Math.max(maxY, y);
		}
		if (spec !== undefined && !['wire', 'ground', 'testpoint'].includes(spec.kind) && (dx !== 0 && dy !== 0 || Math.abs(dx) + Math.abs(dy) < 84)) {
			componentGeometry(diagnostics, `(${from.x},${from.y})`, `(${to.x},${to.y})`,
				dx !== 0 && dy !== 0 ? 'is diagonal' : dx === 0 && dy === 0 ? 'has zero length' : 'is too short', at);
		}
	}
	if (maxX - minX + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound || maxY - minY + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound) {
		limit(diagnostics, 'canvas extent', (SCHEMATIC_LIMITS.maximumBound - 2 * MARGIN) / SCALE, 'draw the circuit within that many TikZ units across and down', span); return undefined;
	}
	const lines = linesOf(placed, origin, diagnostics);
	if (lines === undefined) return undefined;
	let ambiguous = checkOverlaps(lines, diagnostics);
	const segments = dots.length === 0 ? placed : cutWires(placed, dots, lines);
	const vertices: { x: number; y: number; span: Span; degree: number }[] = [];
	const byX = new Map<number, Map<number, number>>();
	const parents: number[] = [];
	let chords: [number, number][] | undefined;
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
	/** The pins that only their gate has drawn: the path that ends at one next gives the point its span (#53). */
	const pins = new Set<number>();
	const vertex = (p: Point, source: Span, pin: boolean): number => {
		let col = byX.get(p.x), id = col?.get(p.y);
		if (id === undefined) {
			id = parents.length; parents.push(id);
			if (col === undefined) { col = new Map(); byX.set(p.x, col); }
			col.set(p.y, id); vertices.push({ x: p.x, y: p.y, span: pin && references.get(`(${p.x},${p.y})`) || source, degree: 0 });
			if (pin) pins.add(id);
		} else if (!pin && pins.delete(id)) vertices[id]!.span = source;
		return id;
	};
	const parts: Part[] = [], partAt = new Map<number, readonly (readonly [Part, string, number])[]>(), terminals = new Map<number, Part>(), counts = new Map<string, number>(), links: Link[] = [];
	for (let index = 0; index < segments.length; index += 1) {
		const segment = segments[index]!, { spec, leads } = segment;
		const ends = leads?.map((lead) => vertex(lead.from, segment.span, true)) ?? [vertex(segment.from, segment.fromSpan, false), vertex(segment.to, segment.toSpan, false)];
		const from = ends[0]!, to = ends[1]!;
		// Two poles at one point are one terminal, or core would refuse the second as drawn over the first (#53).
		if (terminals.has(from) && spec?.kind === 'testpoint') continue;
		// A ground and a test point have one end, at their point.
		if (spec?.kind === 'ground' || spec?.kind === 'testpoint') ends.pop();
		for (const end of ends) vertices[end]!.degree += 1;
		if (spec === undefined || spec.kind === 'wire') {
			if (join(from, to)) links.push({ from, to, order: index * 2, wire: true, span: segment.span });
			else if (measureWire) (chords ??= []).push([from, to]);
			continue;
		}
		const count = (counts.get(spec.prefix) ?? 0) + 1; counts.set(spec.prefix, count);
		const part: Part = { id: `${spec.prefix}${count}`, spec, from: segment.from, to: segment.to, first: spec.inverted ? spec.last : spec.first,
			last: spec.inverted ? spec.first : spec.last, span: segment.span };
		parts.push(part);
		if (spec.kind === 'testpoint') terminals.set(from, part); else partAt.set(index, ends.map((end, i) => [part, leads?.[i]!.port ?? (i === 0 ? part.first : part.last), end]));
	}
	// The parser counts the parts it reads, and a pole is known to be a part only here.
	const over = parts[LIMITS.components];
	if (over !== undefined) { limit(diagnostics, 'components', LIMITS.components, 'split the circuit across several documents', over.span); return undefined; }
	const dotted = new Set(dots.map(({ from }) => byX.get(from.x)?.get(from.y)));
	if (!ambiguous) for (const [id, v] of vertices.entries()) {
		if (through(lines, v).some((index) => !dotted.has(id) || !isWire(placed[index]!))) {
			const point = `(${v.x},${v.y})`, first = references.get(point);
			interior(diagnostics, point, first !== undefined && first.start < v.span.start ? first : v.span); ambiguous = true;
		}
	}
	const junctions: Junction[] = [], anchors = new Map<number, Anchor>();
	const expected = new Map<number, string[]>();
	const reach = (at: number, terminal: string): void => {
		const root = find(at), terminals = expected.get(root);
		if (terminals === undefined) expected.set(root, [terminal]); else terminals.push(terminal);
	};
	for (let id = 0; id < vertices.length; id += 1) {
		const v = vertices[id]!, pole = terminals.get(id);
		// Core draws one thing at a point, and joins to a test point whatever a junction would join.
		if (pole !== undefined) {
			const terminal = `${pole.id}.node`;
			reach(id, terminal);
			anchors.set(id, { terminal, color: pole.spec.color, order: -1, start: false, span: pole.span, ground: false });
			continue;
		}
		if (v.degree < 3) continue;
		if (junctions.length === LIMITS.junctions) { limit(diagnostics, 'junctions', LIMITS.junctions, 'split the circuit across several documents', v.span); return undefined; }
		const name = `J${junctions.length + 1}`;
		junctions.push({ id: name, vertex: id, span: v.span });
		anchors.set(id, { terminal: `${name}.node`, color: 'slate', order: -1, start: false, span: v.span, ground: false });
	}
	if (parts.length === 0) unsupported(diagnostics, 'A circuit without components', span);
	// A dot that is no junction joins nothing, and schemd draws none there; a key with two of them says so once.
	for (const [at, key] of new Map(dots.filter(({ from }) => (vertices[byX.get(from.x)?.get(from.y) ?? -1]?.degree ?? 0) < 3).map(({ span: at, spec }) => [at, spec!.label!]))) presentation(diagnostics, key, at);
	let extra = vertices.length;
	const addTerminal = (part: Part, index: number, at: number, port: string, start: boolean, ground: boolean): string => {
		const terminal = `${part.id}.${port}`, order = index * 2 + (start ? 0 : 1);
		reach(at, terminal);
		const id = extra++;
		anchors.set(id, { terminal, color: part.spec.color, order, start, span: part.span, ground });
		links.push({ from: start ? at : id, to: start ? id : at, wire: false, order, span: part.span });
		return terminal;
	};
	for (const [index, ends] of partAt) {
		// The last terminal of a part is its end.
		const [start, end] = ends.map(([part, port, at], i) => addTerminal(part, index, at, port, i < ends.length - 1, part.spec.kind === 'ground'));
		if (segments[index]!.spec!.marks) targets!.set(segments[index]!, [start!, end!]);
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
			let at = origin, next = first, earliestWire: Link | undefined, earliestForward = false, multiple = false, lastWire: Link | undefined;
			for (;;) {
				const edge = links[next]!; visited[next] = 1;
				const stepForward = edge.from === at;
				if (edge.wire) {
					multiple = lastWire !== undefined;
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
			if (targets && earliestWire && !multiple) {
				const wire = segments[earliestWire.order / 2]!;
				// A loop back to the same component would measure through the part in core.
				// A split wire loses the identity of the original segment.
				if (targets.has(wire) && anchor.terminal.split('.')[0] !== other.terminal.split('.')[0]) {
					targets.set(wire, earliestForward ? [anchor.terminal, other.terminal] : [other.terminal, anchor.terminal]);
				}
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
	// A discarded wire closes a cycle through the retained wire forest. Each
	// edge on that tree path has an alternative route, regardless of input order.
	// Net construction is complete, so reuse its disjoint sets to skip paths
	// already processed. Root each affected tree once and climb each edge once.
	if (chords) {
		const depth = new Uint32Array(vertices.length), up = new Int32Array(vertices.length);
		for (const [a, b] of chords) {
			if (!depth[a]) {
				const queue = [a];
				depth[a] = 1; parents[a] = a;
				for (const at of queue) for (const i of adjacency[at]!) {
					const edge = links[i]!;
					const next = edge.from === at ? edge.to : edge.from;
					if (!edge.wire || depth[next]) continue;
					depth[next] = depth[at]! + 1; up[next] = i; parents[next] = next;
					queue.push(next);
				}
			}
			let x = find(a), y = find(b);
			while (x !== y) {
				if (depth[x]! < depth[y]!) [x, y] = [y, x];
				const edge = links[up[x]!]!, wire = segments[edge.order / 2]!;
				if (targets!.has(wire)) targets!.set(wire, undefined);
				parents[x] = find(edge.from === x ? edge.to : edge.from);
				x = parents[x]!;
			}
		}
	}
	let measurements: Measurement[] | undefined;
	if (targets) {
		// An open must already have a pole, junction or a single incident part
		// at either end. Do not choose between terminals on the same net.
		const terminal = (p: Point): [string | undefined, Point] => {
			const id = byX.get(p.x)?.get(p.y);
			if (id === undefined) return [undefined, p];
			const pole = anchors.get(id);
			if (pole) return [pole.terminal, p];
			const edges = adjacency[id]!;
			const link = edges.length === 1 ? links[edges[0]!] : undefined;
			if (!link || link.wire) return [undefined, p];
			const pin = anchors.get(link.from === id ? link.to : link.from)!;
			if (pin.ground) return [pin.terminal, { x: p.x, y: p.y - GROUND + 42 }];
			// R-5.3.2 puts the part at the midpoint rounded down after
			// the y flip. Its terminal is inset from the end of the part it is nearer to.
			const { from, to, spec } = partAt.get(link.order >> 1)![0]![0], away = ({ x, y }: Point): number => Math.abs(p.x - x) + Math.abs(p.y - y);
			const [near, far] = away(from) < away(to) ? [from, to] : [to, from];
			const dx = far.x - near.x, dy = far.y - near.y, half = spec.prefix === 'U' ? 48 : 42;
			return [pin.terminal, { x: near.x + Math.floor(dx / 2) - Math.sign(dx) * half,
				y: near.y + Math.ceil(dy / 2) - Math.sign(dy) * half }];
		};
		measurements = [];
		for (const [path, target] of targets) {
			const open = path.spec!.kind === 'open';
			let { from, to } = path, [start, end] = target ?? [];
			if (open) {
				[start, from] = terminal(from);
				[end, to] = terminal(to);
			}
			if (!start || !end || start === end) {
				unsupported(diagnostics, open ? 'Voltage without two distinct, unambiguous terminals' : 'Current without one unambiguous wire', path.spec!.marks![0]!.span);
				continue;
			}
			for (const mark of path.spec!.marks!) measurements.push({ from, to, wire: path.spec!.kind === 'wire', mark, start, end });
		}
	}
	return { vertices, parts, junctions, connections, measurements, expected: canonical([...expected.values()]), bounds: { minX, maxY } };
}
