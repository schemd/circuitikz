/** Internal syntax and resolved geometry, independent of Schemd text. All offsets count UTF-16 units. */
export interface Span {
	readonly start: number;
	readonly end: number;
	readonly line: number;
	readonly column: number;
	readonly endColumn: number;
}

export interface Token extends Span {
	readonly value: string;
	readonly kind: 'command' | 'atom' | 'symbol' | 'eof';
	/** Set when the gap before this token holds no TeX space: only comments, with the line ends
	 * and leading blanks they swallow. */
	readonly joined?: true;
}

export interface Key {
	readonly name: string;
	readonly value: readonly Token[] | undefined;
	readonly span: Span;
}

export type Coordinate =
	{ readonly kind: 'point'; readonly x: number; readonly y: number; readonly mode: 'absolute' | '+' | '++'; readonly span: Span }
	/** `(name)` or `(name.anchor)`, whose `name` is all that is between the parentheses; `anchor` is where the anchor is written. */
	| { readonly kind: 'reference'; readonly name: string; readonly anchor: Span | undefined; readonly span: Span }
	| { readonly kind: 'cycle'; readonly span: Span };

export type PathElement =
	{ readonly kind: 'move'; readonly at: Coordinate; readonly span: Span }
	| { readonly kind: 'segment'; readonly operation: '--' | '|-' | '-|' | 'to'; readonly at: Coordinate; readonly keys: readonly Key[]; readonly span: Span }
	| { readonly kind: 'name'; readonly name: string; readonly span: Span }
	| NodeElement;

/** `node[SHAPE] (name) {text}` at the current point, which stays where it was, or `\\node[SHAPE] (name) at (x,y) {text};`.
 * The span is the `node` token. */
export interface NodeElement {
	readonly kind: 'node';
	/** A row of NODES. */
	readonly shape: string;
	readonly name: { readonly name: string; readonly span: Span } | undefined;
	/** The pin that is put at the point, and the centre without one. */
	readonly anchor: string | undefined;
	/** Quarter turns, counter-clockwise. */
	readonly turns: number;
	/** Whether a transistor has `tr circle`. */
	readonly circled: boolean;
	readonly text: readonly Token[];
	readonly span: Span;
}

export type Statement =
	{ readonly kind: 'draw'; readonly elements: readonly PathElement[]; readonly keys: readonly Key[]; readonly span: Span }
	| { readonly kind: 'coordinate'; readonly name: string; readonly at: Coordinate; readonly span: Span }
	| { readonly kind: 'node'; readonly node: NodeElement; readonly at: Coordinate; readonly span: Span };

export interface SyntaxTree {
	readonly span: Span;
	readonly keys: readonly Key[];
	readonly statements: readonly Statement[];
}

export interface Point {
	readonly x: number;
	readonly y: number;
}

/** What a node draws from one of its pins, at `from`, across to its body, and where core draws that pin. */
export interface Lead { readonly port: string; readonly from: Point; readonly to: Point; readonly drawn: Point }

export interface ResolvedSegment {
	readonly fromSpan: Span;
	readonly toSpan: Span;
	readonly from: Point;
	readonly to: Point;
	/** A node with pins goes from the side of its inputs to its output, and any other starts and ends at its point. */
	readonly operation: '--' | '|-' | '-|' | 'to' | 'node';
	readonly keys: readonly Key[];
	readonly span: Span;
	/** The node's shape and text, on a node. */
	readonly shape?: string;
	readonly text?: readonly Token[];
	readonly circled?: boolean;
	/** One for each terminal, on a node with pins. */
	readonly leads?: readonly Lead[];
}
