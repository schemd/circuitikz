import type { Span, Token } from './ast.js';
import { Diagnostics, limit } from './diagnostics.js';
import { LIMITS } from './limits.js';

/** Bit 1: stops an atom token; bit 2: single-character punctuation symbol. */
const CHAR = new Uint8Array(128);
for (const c of ' \t\f\r\n\\%') CHAR[c.charCodeAt(0)] = 1;
for (const c of '{}[](),;=+-|$^*"') CHAR[c.charCodeAt(0)] = 3;

const isLetter = (c: number): boolean => (c | 32) >= 97 && (c | 32) <= 122;

/** Join spans without inventing an end column on a later line. */
export const through = (first: Span, last: Span): Span => ({
	start: first.start, end: last.end, line: first.line, column: first.column,
	endColumn: first.line === last.line ? last.endColumn : first.endColumn
});

/** Literal token text, with each TeX space in a source gap kept as one word boundary. */
export function textOf(tokens: readonly Token[]): string {
	let out = '', end = -1;
	for (const token of tokens) {
		if (end >= 0 && token.start > end && token.joined !== true) out += ' ';
		out += token.value;
		end = token.end;
	}
	return out;
}

/** Bounded scanner. Comments and whitespace are consumed once and never emitted. */
export function scan(source: string, diagnostics: Diagnostics): Token[] {
	const tokens: Token[] = [];
	const len = source.length;
	let cursor = 0, line = 1, column = 1, depth = 0, lineOffset = 0;
	// TeX reads a line end as a space unless a comment ended the line, and skips the next line's
	// leading blanks; blanks elsewhere are a space. A line of blanks only is \par (R-4.1.3).
	let space = false, comment = false, lineStart = true;
	while (cursor < len) {
		const code = source.charCodeAt(cursor);
		if (code === 13 || code === 10) {
			if (lineStart) tokens.push({ kind: 'command', value: '\\par', start: lineOffset, end: cursor, line, column: 1, endColumn: column });
			cursor += code === 13 && source.charCodeAt(cursor + 1) === 10 ? 2 : 1;
			line += 1; column = 1;
			if (!comment) space = true;
			comment = false; lineStart = true; lineOffset = cursor;
			continue;
		}
		if (code === 32 || code === 9 || code === 12) { cursor += 1; column += 1; if (!lineStart) space = true; continue; }
		if (code === 37) {
			while (cursor < len && source.charCodeAt(cursor) !== 13 && source.charCodeAt(cursor) !== 10) { cursor += 1; column += 1; }
			comment = true; lineStart = false;
			continue;
		}
		const start = cursor, startColumn = column;
		let kind: Token['kind'] = 'symbol';
		cursor += 1;
		if (code === 92) {
			kind = 'command';
			if (isLetter(source.charCodeAt(cursor))) {
				while (isLetter(source.charCodeAt(cursor))) cursor += 1;
			} else if (cursor < len && source.charCodeAt(cursor) !== 13 && source.charCodeAt(cursor) !== 10) {
				cursor += source.codePointAt(cursor)! > 0xffff ? 2 : 1;
			}
		} else {
			const next = source.charCodeAt(cursor);
			if (code === 45 && (next === 45 || next === 124) || code === 43 && next === 43 || code === 124 && next === 45) cursor += 1;
			else if ((CHAR[code] ?? 0) < 2) {
				kind = 'atom';
				while (cursor < len && (CHAR[source.charCodeAt(cursor)] ?? 0) === 0) cursor += 1;
			}
		}
		column += cursor - start;
		const token: Token = { kind, value: source.slice(start, cursor), start, end: cursor, line, column: startColumn, endColumn: column };
		tokens.push(!space && tokens.length > 0 && start > tokens[tokens.length - 1]!.end ? { ...token, joined: true } : token);
		space = false; comment = false; lineStart = false;
		if (code === 123) {
			if (depth === LIMITS.braceDepth) { limit(diagnostics, 'brace nesting depth', LIMITS.braceDepth, 'use fewer nested braces', token); break; }
			depth += 1;
		} else if (code === 125 && depth > 0) depth -= 1;
	}
	tokens.push({ kind: 'eof', value: '', start: cursor, end: cursor, line, column, endColumn: column });
	return tokens;
}
