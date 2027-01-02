import type { Coordinate, Lead, NodeElement, Point, ResolvedSegment, Span, SyntaxTree, Token } from './ast.js';
import { NODES, isNameKey } from './components.js';
import { Diagnostics, choice, cycleAfterTo, overflow, precision, reference, syntax, unsupported } from './diagnostics.js';
import { textOf, through } from './lexer.js';
import { SCALE } from './limits.js';

/** Exact decimal parsing; multiplication is guarded before it can lose precision. */
export function decimal(text: string, span: Span, diagnostics: Diagnostics): number | undefined {
	let cursor = text[0] === '-' || text[0] === '+' ? 1 : 0;
	const negative = text[0] === '-';
	let digits = 0;
	let value = 0;
	while (cursor < text.length && text[cursor]! >= '0' && text[cursor]! <= '9') {
		const digit = text.charCodeAt(cursor) - 48;
		if (value > Math.floor((Number.MAX_SAFE_INTEGER - digit) / 10)) { overflow(diagnostics, span); return undefined; }
		value = value * 10 + digit;
		cursor += 1;
		digits += 1;
	}
	let fraction = 0;
	let places = 0;
	if (text[cursor] === '.') {
		cursor += 1;
		while (cursor < text.length && text[cursor]! >= '0' && text[cursor]! <= '9') {
			if (places === 2) { precision(diagnostics, text, span); return undefined; }
			fraction = fraction * 10 + text.charCodeAt(cursor) - 48;
			places += 1;
			cursor += 1;
		}
	}
	if (digits === 0 || text.slice(cursor) !== '' && text.slice(cursor) !== 'cm') {
		unsupported(diagnostics, `Coordinate value ${text}`, span); return undefined;
	}
	if (value > Math.floor((Number.MAX_SAFE_INTEGER - fraction * (places === 1 ? 10 : 1)) / SCALE)) {
		overflow(diagnostics, span); return undefined;
	}
	const magnitude = value * SCALE + fraction * (places === 1 ? 10 : 1);
	return negative && magnitude !== 0 ? -magnitude : magnitude;
}

/** TikZ names may contain spaces, numbers and Unicode (manual §17.2.1).
 * Coordinate-system punctuation, macros and grouping are never literal names. */
export function isName(value: string): boolean {
	if (value.length === 0) return false;
	for (let i = 0; i < value.length; i += 1) {
		const c = value[i]!;
		if (c < ' ' || '.,:()$\\{}[]|;='.includes(c)) return false;
	}
	return true;
}

/** The name a `(name)` or a `name=` gives, which is never empty. */
export function nameOf(tokens: readonly Token[], span: Span, diagnostics: Diagnostics): string | undefined {
	const name = textOf(tokens);
	if (isName(name)) return name;
	if (name.length === 0) syntax(diagnostics, 'a literal coordinate name', span);
	else unsupported(diagnostics, `Coordinate name ${name}`, span);
	return undefined;
}

/** Parse the bounded token list inside a coordinate's parentheses. A name holds no dot, so the first one starts an anchor. */
export function coordinate(tokens: readonly Token[], mode: 'absolute' | '+' | '++', span: Span, diagnostics: Diagnostics): Coordinate | undefined {
	const name = textOf(tokens), parts = name.split('.');
	if (mode === 'absolute' && parts.length < 3 && parts.every(isName)) {
		const dot = tokens.findIndex((t) => t.value.includes('.')), at = tokens[dot], skip = at ? at.value.indexOf('.') + 1 : 0;
		// After a blank or a commented line break the anchor is the next token, which the names above make sure of.
		const first = at && (skip === at.value.length ? tokens[dot + 1]! : { ...at, start: at.start + skip, column: at.column + skip });
		return { kind: 'reference', name, anchor: first && through(first, tokens.at(-1)!), span };
	}
	const comma = tokens.findIndex((t) => t.value === ',');
	if (comma < 0) { unsupported(diagnostics, 'This coordinate form', span); return undefined; }
	const scalar = (parts: readonly Token[]): number | undefined => {
		const signed = parts.length === 2 && (parts[0]!.value === '+' || parts[0]!.value === '-');
		if (parts.length !== 1 && !signed) {
			syntax(diagnostics, 'a decimal coordinate with optional cm units', span); return undefined;
		}
		return decimal(parts.map((p) => p.value).join(''), through(parts[0]!, parts.at(-1)!), diagnostics);
	};
	const x = scalar(tokens.slice(0, comma));
	const y = scalar(tokens.slice(comma + 1));
	return x === undefined || y === undefined ? undefined : { kind: 'point', x, y, mode, span };
}

/** Resolve names and relative reference points in source order, without recursion.
 * A name defined from a point that already failed is kept with no position: it is defined, so
 * a second definition is still reported, and using it adds no second error for the same cause.
 * A part's name has no position either, and is kept in `parts` with the points to use instead, as the author would write them.
 * A pin is kept as `name.anchor`, which is no name, since a name holds no dot. The first reference to each one goes to
 * `references` by its point, as `(x,y)`, whether it draws anything or not (R-5.1.8). */
export function resolveCoordinates(tree: SyntaxTree, diagnostics: Diagnostics, references = new Map<string, Span>()): ResolvedSegment[] {
	const names = new Map<string, Point | undefined>(), parts = new Map<string, readonly string[]>();
	const segments: ResolvedSegment[] = [];
	const define = (name: string, point: Point | undefined, span: Span): boolean => {
		if (names.has(name)) { reference(diagnostics, name, true, span); return false; }
		names.set(name, point); return true;
	};
	/** Name a part, and each of its points by what the author writes for it. */
	const definePart = (name: string, points: readonly (readonly [string, Point | undefined])[], span: Span): void => {
		if (!define(name, undefined, span)) return;
		parts.set(name, points.map(([written]) => `(${written})`));
		for (const [written, point] of points) define(written, point, span);
	};
	const shift = (from: Point, by: Point, span: Span): Point | undefined => {
		const x = from.x + by.x, y = from.y + by.y;
		if (Number.isSafeInteger(x) && Number.isSafeInteger(y)) return { x, y };
		overflow(diagnostics, span); return undefined;
	};
	const resolve = (at: Coordinate, base: Point | undefined, first: Point | undefined): Point | undefined => {
		if (at.kind === 'reference') {
			const name = at.name.split('.', 1)[0]!, points = parts.get(name);
			if (!names.has(name)) reference(diagnostics, name, false, at.span);
			else if (!names.has(at.name) || points !== undefined && at.anchor === undefined) choice(diagnostics, `(${at.name})`, points ?? [`(${name})`], at.anchor ?? at.span);
			const point = names.get(at.name), key = point && at.anchor && `(${point.x},${point.y})`;
			if (key !== undefined && !references.has(key)) references.set(key, at.span);
			return point;
		}
		if (at.kind === 'cycle') return first;
		if (at.mode === 'absolute') return { x: at.x, y: at.y };
		return base && shift(base, at, at.span);
	};
	/** Put a node at a point: its centre there, or the pin its anchor names, about which TikZ turns it. */
	const place = ({ shape, name, anchor, turns, circled, text, span }: NodeElement, at: Point | undefined, atSpan: Span): void => {
		const pins = NODES[shape]!.pins;
		if (pins === undefined) {
			if (name !== undefined) define(name.name, at, name.span);
			if (at !== undefined) segments.push({ fromSpan: atSpan, toSpan: atSpan, from: at, to: at, operation: 'node', keys: [], span, shape, text });
			return;
		}
		const held = anchor === undefined ? { x: 0, y: 0 } : pins[anchor]!, rows = Object.entries(pins);
		let centre = at;
		const put = (x: number, y: number): Point | undefined => {
			x -= held.x; y -= held.y;
			for (let turn = turns & 3; turn > 0; turn -= 1) [x, y] = [-y, x];
			const point = centre && shift(centre, { x, y }, atSpan);
			// One pin out of range says so for the whole node.
			if (point === undefined) centre = undefined;
			return point;
		};
		// Two names of one pin are one terminal.
		const leads = new Map<string, Lead>();
		const points = rows.map(([pin, { x, y, port, inner, drawn: core }]) => {
			const from = put(x, y), to = put(inner.x, inner.y), drawn = put(core.x, core.y);
			if (from && to && drawn) leads.set(port, { port, from, to, drawn });
			return [`${name?.name}.${pin}`, from] as const;
		});
		if (name !== undefined) definePart(name.name, points, name.span);
		const from = put(rows[0]![1].drawn.x, 0), to = put(rows.at(-1)![1].drawn.x, 0);
		if (from && to) segments.push({ fromSpan: atSpan, toSpan: atSpan, from, to, operation: 'node', keys: [], span, shape, text, circled, leads: [...leads.values()] });
	};
	for (const statement of tree.statements) {
		let current: Point | undefined = { x: 0, y: 0 };
		let base: Point | undefined = current;
		let first: Point | undefined = current;
		if (statement.kind === 'coordinate') {
			define(statement.name, resolve(statement.at, base, first), statement.span);
			continue;
		}
		if (statement.kind === 'node') {
			place(statement.node, resolve(statement.at, base, first), statement.at.span);
			continue;
		}
		let currentSpan = statement.span;
		let afterTo = false;
		for (const element of statement.elements) {
			if (element.kind === 'name') {
				define(element.name, current, element.span);
				continue;
			}
			if (element.kind === 'node') {
				place(element, current, currentSpan);
				continue;
			}
			// TikZ closes `cycle` to the start of the current subpath, i.e. the last move-to.
			// Each to[...] restarts the subpath inside its own drawing, so cycle after one
			// has no circuit vertex to close to.
			let point: Point | undefined;
			if (element.at.kind === 'cycle' && afterTo) cycleAfterTo(diagnostics, element.at.span);
			else point = resolve(element.at, base, first);
			if (element.kind === 'move') { first = point; afterTo = false; }
			else if (element.operation === 'to') afterTo = true;
			if (element.kind === 'segment' && current !== undefined && point !== undefined) {
				segments.push({ fromSpan: currentSpan, toSpan: element.at.span, from: current, to: point, operation: element.operation, keys: element.keys, span: element.span });
			}
			// CircuiTikZ reads the target first, then names the part and the two points of its path (pgfcircpath.tex, lines 200-215).
			const key = element.kind === 'segment' ? element.keys.find(isNameKey) : undefined, name = key && nameOf(key.value!, key.span, diagnostics);
			if (name !== undefined) definePart(name, [[`${name}start`, current], [`${name}end`, point]], key!.span);
			current = point;
			currentSpan = element.at.span;
			if (element.at.kind !== 'point' || element.at.mode !== '+') base = point;
		}
	}
	return segments;
}
