import type { Coordinate, Key, PathElement, Span, Statement, SyntaxTree, Token } from './ast.js';
import { coordinate, isName } from './coordinates.js';
import { Diagnostics, environment, limit, node as refuseNode, syntax, unsupported } from './diagnostics.js';
import { textOf, through } from './lexer.js';
import { LIMITS } from './limits.js';
import { GROUNDS } from './components.js';

/** Receives each environment or draw option list as soon as it is read, so a statement or document
 * that fails later still has its options checked (R-3.4). */
export type OptionCheck = (keys: readonly Key[], environment: boolean) => void;

/** Parse one environment; all errors are values and recovery always advances. */
export function parse(tokens: readonly Token[], diagnostics: Diagnostics, checkOptions: OptionCheck = () => {}): SyntaxTree | undefined {
	let cursor = 0, components = 0, synced = false, carried = 0;
	let level: Int32Array | undefined, lowest: Int32Array | undefined;

	const tok = (): Token => tokens[cursor]!;
	const take = (): Token => tokens[cursor++]!;
	const at = (value: string): boolean => tok().value === value;
	const accept = (value: string): boolean => at(value) ? (cursor += 1, true) : false;
	const expect = (value: string): boolean => accept(value) ? true : (syntax(diagnostics, value, tok()), false);
	const delimiter = (command: string, index = cursor): boolean =>
		tokens[index]!.value === command && tokens[index + 1]?.value === '{'
		&& tokens[index + 2]?.value === 'circuitikz' && tokens[index + 3]?.value === '}';
	const boundary = (index = cursor): boolean => tokens[index]!.kind === 'eof' || delimiter('\\end', index);
	const statementStart = (): boolean => at('\\draw') || at('\\coordinate');
	const paragraphs = (): void => { while (accept('\\par')); };

	/** Whether a } before the environment end closes the brace that leaves `depth` braces open at a
	 * token, counting from that token; a { no } closes is no group (#38). Built lazily on first recovery. */
	const closes = (index: number, depth = 1): boolean => {
		if (level === undefined) {
			const n = tokens.length;
			level = new Int32Array(n); lowest = new Int32Array(n);
			let cur = 0, end = n - 1;
			for (let i = 0; i < n; i += 1) {
				level[i] = lowest[i] = cur;
				if (end === n - 1 && boundary(i)) end = i;
				const v = tokens[i]!.value;
				if (v === '{') cur += 1; else if (v === '}') cur -= 1;
			}
			for (let i = end - 1; i >= 0; i -= 1) if (lowest[i + 1]! < lowest[i]!) lowest[i] = lowest[i + 1]!;
		}
		return lowest![index]! <= level[index]! - depth;
	};

	/** Skip exactly one broken statement, respecting braces and environment end (R-4.2.3, #38). */
	const recover = (): void => {
		const open = carried; carried = 0;
		if (synced) { synced = false; return; }
		const groups: boolean[] = [];
		for (let i = 0; i < open; i += 1) groups.push(closes(cursor, open - i));
		while (!boundary()) {
			if (statementStart() && !groups[groups.length - 1]) return;
			const v = take().value;
			if (v === '{') groups.push(closes(cursor));
			else if (v === '}') groups.pop();
			else if (v === ';' && groups.length === 0) return;
		}
	};

	const options = (): readonly Key[] | undefined => {
		if (!accept('[')) return [];
		const keys: Key[] = [];
		let parts: Token[] = [], depth = 0, math = false;
		while (!boundary()) {
			const token = tok(), v = token.value;
			if (depth === 0 && !math && (v === ',' || v === ']')) {
				if (parts.length === 0) { take(); if (v === ']') return keys; continue; }
				let equal = -1;
				for (let i = 0; i < parts.length; i += 1) if (parts[i]!.value === '=') { equal = i; break; }
				const nameParts = equal < 0 ? parts : parts.slice(0, equal);
				const keyName = textOf(nameParts);
				if (keyName.length === 0) { syntax(diagnostics, 'an option name before =', parts[0]!); return undefined; }
				keys.push({ name: keyName, value: equal < 0 ? undefined : parts.slice(equal + 1), span: through(nameParts[0]!, nameParts[nameParts.length - 1]!) });
				parts = []; take();
				if (v === ']') return keys;
				continue;
			}
			if (v === '{') depth += 1;
			else if (v === '}') { if (depth === 0) { syntax(diagnostics, 'a matching { before }', token); return undefined; } depth -= 1; }
			else if (v === '$') math = !math;
			else if (v === '[' || v === '\\par' || depth === 0 && (v === ';' || statementStart())) break;
			parts.push(take());
		}
		carried = depth;
		syntax(diagnostics, 'a closing ] with balanced braces and math delimiters', tok()); return undefined;
	};

	const readParen = (): Token[] => {
		const parts: Token[] = [];
		while (!boundary() && !at(')') && !at('(') && !at(';') && !at('\\par') && !statementStart()) parts.push(take());
		return parts;
	};

	const point = (allowCycle = false): Coordinate | undefined => {
		const start = tok();
		if (allowCycle && accept('cycle')) return { kind: 'cycle', span: start };
		const mode: 'absolute' | '+' | '++' = at('+') || at('++') ? take().value as '+' | '++' : 'absolute';
		if (!expect('(')) return undefined;
		const parts = readParen(), last = tok();
		if (!expect(')')) return undefined;
		return coordinate(parts, mode, through(start, last), diagnostics);
	};

	const coordName = (): { readonly name: string; readonly span: Span } | undefined => {
		if (!expect('(')) return undefined;
		const parts = readParen();
		if (parts.length === 0) { syntax(diagnostics, 'a literal coordinate name', tok()); return undefined; }
		const span = through(parts[0]!, parts[parts.length - 1]!), label = textOf(parts);
		if (!isName(label)) { unsupported(diagnostics, `Coordinate name ${label}`, span); return undefined; }
		if (!expect(')')) return undefined;
		return { name: label, span };
	};

	const countComponent = (span: Span): boolean => {
		if (components === LIMITS.components) { limit(diagnostics, 'components', LIMITS.components, 'split the circuit across several documents', span); return false; }
		components += 1; return true;
	};

	/** `node[ground]{}` and the other shapes in GROUNDS, a ground at the current point (R-4.3.2). */
	const ground = (): PathElement | undefined => {
		const node = take();
		const named = (): boolean => at('(') ? (refuseNode(diagnostics, 'Node name', tok()), true) : false;
		if (named()) return undefined;
		const keys = at('[') ? options() : [];
		if (keys === undefined) return undefined;
		if (keys.length === 0 || at('at')) { refuseNode(diagnostics, 'node', node); return undefined; }
		const extra = keys.find((key, index) => index > 0 || !Object.hasOwn(GROUNDS, key.name) || key.value !== undefined);
		if (extra !== undefined) { refuseNode(diagnostics, `Node option ${extra.name}`, extra.span); return undefined; }
		if (named() || !expect('{')) return undefined;
		if (!at('}') && !at('\\par') && !boundary() && !(statementStart() && !closes(cursor))) {
			refuseNode(diagnostics, 'Node text', tok()); cursor -= 1; return undefined;
		}
		if (!expect('}')) { cursor -= 1; return undefined; }
		return countComponent(node) ? { kind: 'ground', shape: keys[0]!.name, span: node } : undefined;
	};

	const finish = (): boolean => {
		paragraphs();
		if (accept(';')) return true;
		const last = tokens[cursor - 1]!;
		syntax(diagnostics, '; at the end of the statement', { ...last, start: last.end, column: last.endColumn }); return false;
	};

	const statement = (): Statement | undefined => {
		const start = take();
		if (start.value === '\\coordinate') {
			const target = coordName();
			if (target === undefined || !expect('at')) return undefined;
			const pos = point();
			if (pos === undefined || !finish()) return undefined;
			return { kind: 'coordinate', name: target.name, at: pos, span: target.span };
		}
		if (start.value !== '\\draw') { (start.value === '\\node' ? refuseNode : unsupported)(diagnostics, start.value, start); return undefined; }
		paragraphs();
		const keys = options();
		if (keys === undefined) return undefined;
		checkOptions(keys, false);
		paragraphs();
		const first = point();
		if (first === undefined) return undefined;
		const elements: PathElement[] = [{ kind: 'move', at: first, span: first.span }];
		while (!boundary() && !at(';')) {
			if (accept('\\par')) continue;
			const operation = tok();
			if (elements.length === LIMITS.pathElements) { limit(diagnostics, 'path elements per statement', LIMITS.pathElements, 'split the path into several \\draw statements', operation); return undefined; }
			if (accept('coordinate')) {
				const target = coordName();
				if (target === undefined) return undefined;
				elements.push({ kind: 'name', ...target }); continue;
			}
			if (at('node')) {
				const item = ground();
				if (item === undefined) return undefined;
				elements.push(item); continue;
			}
			const op = operation.value;
			if (op === '(' || op === '+' || op === '++') {
				const pos = point();
				if (pos === undefined) return undefined;
				elements.push({ kind: 'move', at: pos, span: pos.span }); continue;
			}
			if (op !== '--' && op !== '|-' && op !== '-|' && op !== 'to') {
				if (operation.kind === 'command') { finish(); synced = true; return undefined; }
				unsupported(diagnostics, op, operation); return undefined;
			}
			take();
			let componentKeys: readonly Key[] = [];
			if (op === 'to') {
				if (!at('[')) { unsupported(diagnostics, 'to without [...]', operation); return undefined; }
				const parsed = options();
				if (parsed === undefined) return undefined;
				componentKeys = parsed;
				if (!parsed.some((key) => key.name === 'short' || key.name === 'open') && !countComponent(operation)) return undefined;
			}
			const operationSpan = through(operation, tokens[cursor - 1]!);
			const pos = point(true);
			if (pos === undefined) return undefined;
			elements.push({ kind: 'segment', operation: op, at: pos, keys: componentKeys, span: operationSpan });
		}
		return finish() ? { kind: 'draw', keys, elements, span: start } : undefined;
	};

	paragraphs();
	if (!delimiter('\\begin')) { environment(diagnostics, tok()); return undefined; }
	const span = tok(); cursor += 4;
	const keys = options();
	if (keys === undefined) return undefined;
	checkOptions(keys, true);
	const statements: Statement[] = [];
	let count = 0;
	while (!boundary()) {
		if (accept('\\par')) continue;
		if (count === LIMITS.statements) { limit(diagnostics, 'statements', LIMITS.statements, 'split the circuit across several documents', tok()); return undefined; }
		count += 1;
		const item = statement();
		if (item === undefined) recover(); else statements.push(item);
	}
	if (!delimiter('\\end')) { syntax(diagnostics, '\\end{circuitikz}', tok()); return { span, keys, statements }; }
	cursor += 4; paragraphs();
	if (tok().kind !== 'eof') environment(diagnostics, tok());
	return { span, keys, statements };
}
