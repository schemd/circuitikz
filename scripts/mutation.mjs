/**
 * The mutation gate.
 *
 * Coverage says a line ran; it does not say a test would notice the line being
 * wrong. Each mutant below is a precise substitution in `src` plus the suites
 * that must fail once it is applied, and is named for the *property* it
 * breaks. A surviving mutant fails the gate.
 *
 * Two further rules, checked before anything runs:
 *
 * - `from` must occur exactly once in its file, tabs included, so a mutant
 *   breaks when the code around it is reformatted and someone has to re-read
 *   whether the property still holds.
 * - Every module under `src` carries at least one mutant, except the ones
 *   `EXEMPT` lists, which hold no logic. A new module arrives with its mutants.
 *
 * A mutant no input can tell apart from the original is equivalent: remove it
 * and say why in the pull request.
 *
 * The suites must pass before any mutant is applied. `mutation-run.mjs` gives
 * each run its verdict (R-8.2.1); `tests/mutation-run.test.ts` checks them.
 */
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSuites } from './mutation-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* Type declarations and re-exports: nothing a mutant could change. */
const EXEMPT = new Set(['src/ast.ts', 'src/circuit.ts', 'src/index.ts', 'src/types.ts']);

const mutants = [
	{
		name: 'a blank line is a paragraph break',
		file: 'src/lexer.ts',
		from: "if (lineStart) tokens.push(",
		to: "if (false) tokens.push(",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'a comment line is no paragraph break',
		file: 'src/lexer.ts',
		from: "comment = true;\n\t\t\tlineStart = false;",
		to: "comment = true;",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'the first line can be blank',
		file: 'src/lexer.ts',
		from: "let lineStart = true;",
		to: "let lineStart = false;",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'a paragraph break starts at its line',
		file: 'src/lexer.ts',
		from: "lineOffset = cursor;",
		to: "",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'a paragraph break ends an option list',
		file: 'src/parser.ts',
		from: "token.value === '[' || token.value === '\\\\par' ||",
		to: "token.value === '[' ||",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break ends a coordinate',
		file: 'src/parser.ts',
		from: "!this.at('(') && !this.at('\\\\par') && !this.statementStart()) parts.push(this.take());\n\t\tconst last",
		to: "!this.at('(') && !this.statementStart()) parts.push(this.take());\n\t\tconst last",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break ends a name',
		file: 'src/parser.ts',
		from: "!this.at(';') && !this.at('\\\\par') && !this.statementStart()) parts.push(this.take());\n\t\tif (parts.length",
		to: "!this.at(';') && !this.statementStart()) parts.push(this.take());\n\t\tif (parts.length",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break before the environment is skipped',
		file: 'src/parser.ts',
		from: "this.paragraphs();\n\t\tif (!this.delimiter",
		to: "if (!this.delimiter",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break between statements is skipped',
		file: 'src/parser.ts',
		from: "if (this.accept('\\\\par')) continue;\n\t\t\tif (count",
		to: "if (count",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break after the environment is skipped',
		file: 'src/parser.ts',
		from: "this.paragraphs();\n\t\tif (this.token.kind !== 'eof')",
		to: "if (this.token.kind !== 'eof')",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break before ; is skipped',
		file: 'src/parser.ts',
		from: "this.paragraphs();\n\t\tif (this.accept(';'))",
		to: "if (this.accept(';'))",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break after \\draw is skipped',
		file: 'src/parser.ts',
		from: "start); return undefined; }\n\t\tthis.paragraphs();",
		to: "start); return undefined; }",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break after \\draw options is skipped',
		file: 'src/parser.ts',
		from: "this.checkOptions(keys, false);\n\t\tthis.paragraphs();",
		to: "this.checkOptions(keys, false);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a paragraph break inside a path is skipped',
		file: 'src/parser.ts',
		from: "if (this.accept('\\\\par')) continue;\n\t\t\tconst operation",
		to: "const operation",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a line end taken by a comment is not a space',
		file: 'src/lexer.ts',
		from: 'if (!comment) space = true;',
		to: 'space = true;',
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'leading blanks after a line end are not a space',
		file: 'src/lexer.ts',
		from: 'if (!lineStart) space = true;',
		to: 'space = true;',
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'blanks before a comment are a space',
		file: 'src/lexer.ts',
		from: 'if (!lineStart) space = true;',
		to: '',
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: 'a line end after a comment line still counts on the next line',
		file: 'src/lexer.ts',
		from: "comment = false;\n\t\t\tlineStart = true;",
		to: "lineStart = true;",
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'a joined gap is no word boundary',
		file: 'src/lexer.ts',
		from: 'token.start > end && token.joined !== true',
		to: 'token.start > end',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'completed statements survive a missing environment end',
		file: 'src/parser.ts',
		from: "this.token); return { span, keys, statements }; }",
		to: "this.token); return undefined; }",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'cycle after to[...] is rejected',
		file: 'src/coordinates.ts',
		from: "else if (element.operation === 'to') afterTo = true;",
		to: "else if (element.operation === 'to') afterTo = false;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'cycle closes the current subpath',
		file: 'src/coordinates.ts',
		from: 'if (element.kind === \'move\') { first = point;',
		to: 'if (element === statement.elements[0]) { first = point;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'cycles use the first path point',
		file: 'src/coordinates.ts',
		from: 'if (at.kind === \'cycle\') return first;',
		to: 'if (at.kind === \'cycle\') return base;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'duplicate names are diagnosed',
		file: 'src/coordinates.ts',
		from: 'if (names.has(name)) reference',
		to: 'if (false) reference',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'plus leaves the relative reference unchanged',
		file: 'src/coordinates.ts',
		from: 'element.at.kind !== \'point\' || element.at.mode !== \'+\'',
		to: 'true',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'relative increments use their reference',
		file: 'src/coordinates.ts',
		from: 'at.x + base.x',
		to: 'at.x',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'relative sums reject overflow',
		file: 'src/coordinates.ts',
		from: '!Number.isSafeInteger(x) || !Number.isSafeInteger(y)',
		to: 'false',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'undefined names keep their precise diagnostic',
		file: 'src/coordinates.ts',
		from: 'if (!names.has(at.name)) reference',
		to: 'if (false) reference',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a coordinate built on a failed point is still defined',
		file: 'src/coordinates.ts',
		from: 'define(statement.name, resolve(statement.at, base, first), statement.span);',
		to: 'const point = resolve(statement.at, base, first); if (point !== undefined) define(statement.name, point, statement.span);',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'an inline name on a failed point is still defined',
		file: 'src/coordinates.ts',
		from: 'define(element.name, current, element.span);',
		to: 'if (current !== undefined) define(element.name, current, element.span);',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'multiline spans stay on the first line',
		file: 'src/lexer.ts',
		from: 'first.line === last.line ? last.endColumn : first.endColumn',
		to: 'last.endColumn',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'the source limit is inclusive',
		file: 'src/convert.ts',
		from: 'source.length > settings.maxSourceLength',
		to: 'source.length >= settings.maxSourceLength',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'strict escalates presentation warnings',
		file: 'src/diagnostics.ts',
		from: 'warning && !this.strict ? \'warning\' : \'error\'',
		to: 'warning ? \'warning\' : \'error\'',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'coordinate precision is never rounded',
		file: 'src/coordinates.ts',
		from: 'places === 2',
		to: 'places === 3',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'coordinate digits are accumulated in base ten',
		file: 'src/coordinates.ts',
		from: 'value = value * 10 + digit;',
		to: 'value = value * 9 + digit;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'negative zero is normalized',
		file: 'src/coordinates.ts',
		from: 'negative && magnitude !== 0',
		to: 'negative',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'fractional coordinate overflow is rejected',
		file: 'src/coordinates.ts',
		from: 'value > Math.floor((Number.MAX_SAFE_INTEGER - fraction * (places === 1 ? 10 : 1)) / SCALE)',
		to: 'false',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'every reader stops before a draw or coordinate command',
		file: 'src/parser.ts',
		from: "return this.at('\\\\draw') || this.at('\\\\coordinate');",
		to: "return this.at('\\\\draw');",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "recovery stops before the next statement command",
		file: 'src/parser.ts',
		from: "if (this.statementStart() && !groups.at(-1)) return;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a statement command inside a closed group does not end recovery",
		file: 'src/parser.ts',
		from: "if (this.statementStart() && !groups.at(-1)) return;",
		to: "if (this.statementStart()) return;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery ends at a semicolon at depth 0",
		file: 'src/parser.ts',
		from: "else if (token.value === ';' && groups.length === 0) return;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery ignores semicolons inside braces, closed or not",
		file: 'src/parser.ts',
		from: "else if (token.value === ';' && groups.length === 0) return;",
		to: "else if (token.value === ';') return;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a closing brace ends its group",
		file: 'src/parser.ts',
		from: "else if (token.value === '}') groups.pop();",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace no } closes is no group",
		file: 'src/parser.ts',
		from: "if (token.value === '{') groups.push(this.closes(this.cursor));",
		to: "if (token.value === '{') groups.push(true);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace a } closes is a group",
		file: 'src/parser.ts',
		from: "if (token.value === '{') groups.push(this.closes(this.cursor));",
		to: "if (token.value === '{') groups.push(false);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace closes when the level falls back to where it opened",
		file: 'src/parser.ts',
		from: "return this.lowest[at]! <= this.level[at]! - depth;",
		to: "return this.lowest[at]! < this.level[at]! - depth;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "an opening brace raises the level",
		file: 'src/parser.ts',
		from: "level += token.value === '{' ? 1 :",
		to: "level += token.value === '{' ? 0 :",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a closing brace lowers the level",
		file: 'src/parser.ts',
		from: "token.value === '}' ? -1 : 0; return before;",
		to: "token.value === '}' ? 0 : 0; return before;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the lowest level looks ahead to the environment end",
		file: 'src/parser.ts',
		from: "lowest[at] = Math.min(lowest[at]!, lowest[at + 1]!);",
		to: "lowest[at] = lowest[at]!;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the lowest level stops at the environment end",
		file: 'src/parser.ts',
		from: "for (let at = tokens.findIndex((_, index) => this.boundary(index)) - 1;",
		to: "for (let at = tokens.length - 2;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the innermost carried brace closes first",
		file: 'src/parser.ts',
		from: "(_, index) => this.closes(this.cursor, carried - index));",
		to: "(_, index) => this.closes(this.cursor, index + 1));",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the next statement ends braces left open after node",
		file: 'src/parser.ts',
		from: "!this.at('\\\\par') && !this.boundary() && !(this.statementStart() && !this.closes(this.cursor))) {",
		to: "!this.at('\\\\par') && !this.boundary() && true) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a command first in closed node text is text",
		file: 'src/parser.ts',
		from: "!this.at('\\\\par') && !this.boundary() && !(this.statementStart() && !this.closes(this.cursor))) {",
		to: "!this.at('\\\\par') && !this.boundary() && !this.statementStart()) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "an option list hands its open braces to recovery",
		file: 'src/parser.ts',
		from: "this.carried = depth;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery reads the carried braces once",
		file: 'src/parser.ts',
		from: "this.carried = 0;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "text between the braces is refused",
		file: 'src/parser.ts',
		from: "refuseNode(this.diagnostics, 'Node text', this.token); this.cursor -= 1;",
		to: "this.cursor -= 1;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery after node text starts back at its brace",
		file: 'src/parser.ts',
		from: "'Node text', this.token); this.cursor -= 1; return undefined;",
		to: "'Node text', this.token); return undefined;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery after a body left open starts back at its brace",
		file: 'src/parser.ts',
		from: "if (!this.expect('}')) { this.cursor -= 1; return undefined; }",
		to: "if (!this.expect('}')) { return undefined; }",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a coordinate stops before the next statement command',
		file: 'src/parser.ts',
		from: "!this.at('(') && !this.at('\\\\par') && !this.statementStart())",
		to: "!this.at('(') && !this.at('\\\\par'))",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'a name stops before the next statement command',
		file: 'src/parser.ts',
		from: "!this.at(';') && !this.at('\\\\par') && !this.statementStart())",
		to: "!this.at(';') && !this.at('\\\\par'))",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'an option list stops before the next statement command',
		file: 'src/parser.ts',
		from: "depth === 0 && (token.value === ';' || this.statementStart())",
		to: "depth === 0 && token.value === ';'",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'a statement command inside option braces is option text',
		file: 'src/parser.ts',
		from: "depth === 0 && (token.value === ';' || this.statementStart())",
		to: "(token.value === ';' && depth === 0 || this.statementStart())",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'draw options are checked even when the statement fails',
		file: 'src/parser.ts',
		from: 'this.checkOptions(keys, false);',
		to: '',
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'environment options are checked even when the document fails',
		file: 'src/parser.ts',
		from: 'this.checkOptions(keys, true);',
		to: '',
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'recovery stops at the next statement command',
		file: 'src/parser.ts',
		from: 'if (this.synced) { this.synced = false; return; }',
		to: 'this.synced = false;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'empty option entries are ignored',
		file: 'src/parser.ts',
		from: 'if (parts.length === 0) { this.take(); if (token.value === \']\') return keys; continue; }',
		to: 'if (parts.length === 0) { syntax(this.diagnostics, \'a non-empty option\', token); return undefined; }',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'unknown host options throw',
		file: 'src/options.ts',
		from: 'Reflect.ownKeys(options)',
		to: 'Object.keys(options)',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'strict option types are checked',
		file: 'src/options.ts',
		from: 'typeof value !== \'boolean\'',
		to: 'false',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'title budget is inclusive',
		file: 'src/options.ts',
		from: 'value.length > 120',
		to: 'value.length >= 120',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "recovery stops at the environment end",
		file: 'src/parser.ts',
		from: "private boundary(at = this.cursor): boolean { return this.tokens[at]!.kind === 'eof' || this.delimiter('\\\\end', at); }",
		to: "private boundary(at = this.cursor): boolean { return this.tokens[at]!.kind === 'eof'; }",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'statement budget is inclusive',
		file: 'src/parser.ts',
		from: 'count === LIMITS.statements',
		to: 'count > LIMITS.statements',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'path budget is inclusive',
		file: 'src/parser.ts',
		from: 'elements.length === LIMITS.pathElements',
		to: 'elements.length > LIMITS.pathElements',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'component budget is inclusive',
		file: 'src/parser.ts',
		from: 'this.components === LIMITS.components',
		to: 'this.components > LIMITS.components',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'short is a wire rather than a component',
		file: 'src/parser.ts',
		from: "if (!parsed.some((key) => key.name === 'short') && !this.component(operation))",
		to: "if (!this.component(operation))",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'component option order and word boundaries survive',
		file: 'src/lexer.ts',
		from: 'if (end >= 0 && token.start > end && token.joined !== true) parts.push(\' \');',
		to: '',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'independent errors are retained',
		file: 'src/parser.ts',
		from: 'if (statement === undefined) this.recover();',
		to: 'if (statement === undefined) { this.recover(); return undefined; }',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a refused input is never returned as a success',
		file: 'src/convert.ts',
		from: 'ok: false, source: undefined',
		to: 'ok: true, source: undefined',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'missing semicolons are not accepted at environment end',
		file: 'src/parser.ts',
		from: 'if (this.accept(\';\')) return true;',
		to: 'if (this.accept(\';\') || this.boundary()) return true;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'the default source ceiling is stable',
		file: 'src/limits.ts',
		from: 'sourceLength: 100_000',
		to: 'sourceLength: 100_001',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'one TikZ unit is exactly one hundred integer units',
		file: 'src/limits.ts',
		from: 'export const SCALE = 100;',
		to: 'export const SCALE = 99;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'comments end at CR as well as LF',
		file: 'src/lexer.ts',
		from: "while (cursor < source.length && source[cursor] !== '\\r' && source[cursor] !== '\\n')",
		to: "while (cursor < source.length && source[cursor] !== '\\n')",
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'columns count UTF-16 units',
		file: 'src/lexer.ts',
		from: 'column += cursor - start;',
		to: 'column += [...source.slice(start, cursor)].length;',
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'CRLF is one newline',
		file: 'src/lexer.ts',
		from: "c === '\\r' && source[cursor + 1] === '\\n' ? 2 : 1",
		to: '1',
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'escaped percent does not begin a comment',
		file: 'src/lexer.ts',
		from: "kind = 'command';",
		to: "if (source[cursor] === '%') { cursor = source.length; } kind = 'command';",
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'a control symbol takes a whole code point',
		file: 'src/lexer.ts',
		from: 'cursor += source.codePointAt(cursor)! > 0xffff ? 2 : 1;',
		to: 'cursor += 1;',
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'the scan stops at the brace ceiling',
		file: 'src/lexer.ts',
		from: "LIMITS.braceDepth, 'use fewer nested braces', token); break; }",
		to: "LIMITS.braceDepth, 'use fewer nested braces', token); }",
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'the brace nesting ceiling is 32',
		file: 'src/limits.ts',
		from: 'braceDepth: 32',
		to: 'braceDepth: 33',
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'diagnostics sort by line then column',
		file: 'src/diagnostics.ts',
		from: 'a.line - b.line || a.column - b.column',
		to: 'b.line - a.line || a.column - b.column',
		tests: ['tests/lexer.test.ts']
	},
	{
		name: 'a junction is recognised by its kind',
		file: 'src/topology.ts',
		from: "netlist.nodes.filter((node) => node.kind === 'junction')",
		to: "netlist.nodes.filter((node) => node.kind === 'port')",
		tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'junction terminals are left out of the circuit',
		file: 'src/topology.ts',
		from: 'net.terminals.filter((terminal) => !junctions.has(terminal.componentId))',
		to: 'net.terminals.filter(() => true)',
		tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'a terminal written twice on a net counts once',
		file: 'src/topology.ts',
		from: '.map((net) => [...new Set(net)].sort(compare))',
		to: '.map((net) => [...net].sort(compare))',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a net with no terminal is dropped',
		file: 'src/topology.ts',
		from: '.filter((net) => net.length > 0)',
		to: '.filter(() => true)',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'terminals sort by code unit, not locale',
		file: 'src/topology.ts',
		from: 'return left < right ? -1 : left > right ? 1 : 0;',
		to: 'return left.localeCompare(right);',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'nets sort by their whole contents',
		file: 'src/topology.ts',
		from: "compare(left.join('\\n'), right.join('\\n'))",
		to: 'compare(left[0]!, right[0]!)',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'two spellings of one circuit compare equal',
		file: 'src/topology.ts',
		from: 'for (const net of canonical(nets))',
		to: 'for (const net of nets)',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a terminal that lost its connection is named as such',
		file: 'src/topology.ts',
		from: 'if (other === undefined) return',
		to: 'if (false) return',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a terminal on the wrong net is a difference',
		file: 'src/topology.ts',
		from: 'if (other !== net) return',
		to: 'if (false) return',
		tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'a connection the TeX never made is a difference',
		file: 'src/topology.ts',
		from: 'if (!wanted.has(terminal)) return',
		to: 'if (false) return',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a port that no connection reaches is a net of its own',
		file: 'src/topology.ts',
		from: 'nets.push([`${node.id}.${port}`])',
		to: 'nets.push([])',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a port already on a net is not a second net',
		file: 'src/topology.ts',
		from: 'if (!reached.has(`${node.id}.${port}`))',
		to: 'if (true)',
		tests: ['tests/topology.test.ts']
	},
	{
		name: 'a junction is never a net of its own',
		file: 'src/topology.ts',
		from: 'if (!junctions.has(node.id)) for',
		to: 'if (true) for',
		tests: ['tests/topology.test.ts']
	},
	{
		name: `a second component kind is refused`,
		file: 'src/components.ts',
		from: `if (definition !== undefined) syntax(`,
		to: `if (false) syntax(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `NAME=text carries a label`,
		file: 'src/components.ts',
		from: `labelKey = key.value !== undefined;`,
		to: `labelKey = false;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `only l takes a label without a warning`,
		file: 'src/components.ts',
		from: `if (key.name !== 'l') presentation(`,
		to: `if (false) presentation(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `invert must be bare`,
		file: 'src/components.ts',
		from: `key.name === 'invert' && key.value === undefined`,
		to: `key.name === 'invert'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `repeated invert never toggles back`,
		file: 'src/components.ts',
		from: `key.value === undefined) invert = true;`,
		to: `key.value === undefined) invert = !invert;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a second label key is refused`,
		file: 'src/components.ts',
		from: `if (labelled) syntax(`,
		to: `if (false) syntax(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a part needs a kind`,
		file: 'src/components.ts',
		from: `if (definition === undefined) { syntax(diagnostics, 'one supported component kind in to[...]', span); return undefined; }`,
		to: `if (definition === undefined) return undefined;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `short takes no label or invert`,
		file: 'src/components.ts',
		from: `if (definition.kind === 'wire' && (labelled || invert))`,
		to: `if (false)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `RP and EF turn batteries, old and noold do not`,
		file: 'src/convert.ts',
		from: `.at(-1) ?? 2) < 2;`,
		to: `.at(-1) ?? 2) < 3;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `EF turns batteries as RP does`,
		file: 'src/convert.ts',
		from: `.at(-1) ?? 2) < 2;`,
		to: `.at(-1) ?? 2) < 1;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `with no voltage dir, batteries are not turned`,
		file: 'src/convert.ts',
		from: `.at(-1) ?? 2) < 2;`,
		to: `.at(-1) ?? 0) < 2;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the last voltage dir wins`,
		file: 'src/convert.ts',
		from: `.filter((choice) => choice >= 0).at(-1)`,
		to: `.filter((choice) => choice >= 0).at(0)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a key that is not a voltage dir does not count as one`,
		file: 'src/convert.ts',
		from: `.filter((choice) => choice >= 0).at(-1)`,
		to: `.at(-1)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir is read by its name`,
		file: 'src/convert.ts',
		from: `key.name === 'voltage dir' && key.value !== undefined`,
		to: `key.value !== undefined`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the whole value of voltage dir is the choice`,
		file: 'src/convert.ts',
		from: `DIRECTIONS.indexOf(textOf(key.value))`,
		to: `DIRECTIONS.indexOf(key.value[0]!.value)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a comment joins the halves of a voltage dir value`,
		file: 'src/convert.ts',
		from: `DIRECTIONS.indexOf(textOf(key.value))`,
		to: `DIRECTIONS.indexOf(key.value.map((token) => token.value).join(' '))`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir is refused off the environment`,
		file: 'src/convert.ts',
		from: `if (environment && direction(key) >= 0) continue;`,
		to: `if (direction(key) >= 0) continue;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an unknown voltage dir choice is refused`,
		file: 'src/convert.ts',
		from: `if (environment && direction(key) >= 0) continue;`,
		to: `if (environment && key.name === 'voltage dir') continue;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir turns only batteries`,
		file: 'src/components.ts',
		from: `invert !== (definition.kind === 'source' && fixBatteries)`,
		to: `invert !== fixBatteries`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir turns batteries`,
		file: 'src/components.ts',
		from: `invert !== (definition.kind === 'source' && fixBatteries)`,
		to: `invert`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a presentation flag with a value is not presentation`,
		file: 'src/components.ts',
		from: `'o-o'].includes(key.name) && key.value === undefined`,
		to: `'o-o'].includes(key.name)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `color and line width need a value`,
		file: 'src/components.ts',
		from: `['color', 'line width'].includes(key.name) && key.value !== undefined`,
		to: `['color', 'line width'].includes(key.name)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `every documented alias is a kind`,
		file: 'src/components.ts',
		from: `'american resistor', 'european resistor'`,
		to: `'american resistor'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `battery1 starts at its positive plate`,
		file: 'src/components.ts',
		from: `first: 'positive', last: 'negative'`,
		to: `first: 'negative', last: 'positive'`,
		tests: ['tests/components.test.ts', 'tests/graph.test.ts']
	},
	{
		name: `each kind keeps its colour`,
		file: 'src/components.ts',
		from: `color: 'purple'`,
		to: `color: 'amber'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a diode is rose`,
		file: 'src/components.ts',
		from: `color: 'rose'`,
		to: `color: 'amber'`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a diode starts at its anode`,
		file: 'src/components.ts',
		from: `first: 'anode', last: 'cathode'`,
		to: `first: 'cathode', last: 'anode'`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `core draws a diode from its anode`,
		file: 'src/components.ts',
		from: `canonical: 'anode' }`,
		to: `canonical: 'cathode' }`,
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `D is a plain diode`,
		file: 'src/components.ts',
		from: `['D', 'diode', 'empty diode', 'full diode']`,
		to: `['diode', 'empty diode', 'full diode']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `diode is a plain diode`,
		file: 'src/components.ts',
		from: `['D', 'diode', 'empty diode', 'full diode']`,
		to: `['D', 'empty diode', 'full diode']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `empty diode is a plain diode`,
		file: 'src/components.ts',
		from: `['D', 'diode', 'empty diode', 'full diode']`,
		to: `['D', 'diode', 'full diode']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `full diode is a plain diode`,
		file: 'src/components.ts',
		from: `['D', 'diode', 'empty diode', 'full diode']`,
		to: `['D', 'diode', 'empty diode']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `zD is a Zener diode`,
		file: 'src/components.ts',
		from: `variant: 'zener'`,
		to: `variant: ''`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `leD is an LED`,
		file: 'src/components.ts',
		from: `variant: 'led'`,
		to: `variant: 'zener'`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch is emerald`,
		file: 'src/components.ts',
		from: `color: 'emerald'`,
		to: `color: 'amber'`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch is numbered with S`,
		file: 'src/components.ts',
		from: `prefix: 'S'`,
		to: `prefix: 'R'`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch starts at in`,
		file: 'src/components.ts',
		from: `first: 'in', last: 'out', canonical: 'in' }`,
		to: `first: 'out', last: 'in', canonical: 'in' }`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `core draws a switch from in`,
		file: 'src/components.ts',
		from: `canonical: 'in' }`,
		to: `canonical: 'out' }`,
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch is a schemd spst`,
		file: 'src/components.ts',
		from: `variant: 'spst' }`,
		to: `variant: '' }`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `battery1 is a battery`,
		file: 'src/components.ts',
		from: `['battery1', 'battery', 'battery2']`,
		to: `['battery', 'battery2']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `battery is a battery`,
		file: 'src/components.ts',
		from: `['battery1', 'battery', 'battery2']`,
		to: `['battery1', 'battery2']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `battery2 is a battery`,
		file: 'src/components.ts',
		from: `['battery1', 'battery', 'battery2']`,
		to: `['battery1', 'battery']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `nos is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `normal open switch is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `ospst is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `opening switch is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'ospst', 'cspst', 'closing switch', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `cspst is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'ospst', 'opening switch', 'closing switch', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `closing switch is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `switch is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'spst']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `spst is a switch drawn open`,
		file: 'src/components.ts',
		from: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst']`,
		to: `['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `ncs is a closed switch`,
		file: 'src/components.ts',
		from: `['ncs', 'normal closed switch']`,
		to: `['normal closed switch']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `normal closed switch is a closed switch`,
		file: 'src/components.ts',
		from: `['ncs', 'normal closed switch']`,
		to: `['ncs']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `push button is a push button`,
		file: 'src/components.ts',
		from: `['push button', 'nopb', 'normally open push button']`,
		to: `['nopb', 'normally open push button']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `nopb is a push button`,
		file: 'src/components.ts',
		from: `['push button', 'nopb', 'normally open push button']`,
		to: `['push button', 'normally open push button']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `normally open push button is a push button`,
		file: 'src/components.ts',
		from: `['push button', 'nopb', 'normally open push button']`,
		to: `['push button', 'nopb']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `ncpb is a normally closed push button`,
		file: 'src/components.ts',
		from: `['ncpb', 'normally closed push button']`,
		to: `['normally closed push button']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `normally closed push button is a normally closed push button`,
		file: 'src/components.ts',
		from: `['ncpb', 'normally closed push button']`,
		to: `['ncpb']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a closed switch draws its lever closed`,
		file: 'src/components.ts',
		from: `'spst-closed'`,
		to: `'spst'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a push button draws as one`,
		file: 'src/components.ts',
		from: `variant: 'pushbutton' }`,
		to: `variant: 'spst' }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a normally closed push button draws closed`,
		file: 'src/components.ts',
		from: `'pushbutton-nc'`,
		to: `'pushbutton'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `{$...$} is math too`,
		file: 'src/labels.ts',
		from: `if (parts[0]?.value === '{'`,
		to: `if (false`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a lone $ is not math`,
		file: 'src/labels.ts',
		from: `&& parts.length > 1;`,
		to: `;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `label commands are math only`,
		file: 'src/labels.ts',
		from: `else if (math && COMMANDS.has(`,
		to: `else if (COMMANDS.has(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\surd rewrites to \\sqrt in math only`,
		file: 'src/labels.ts',
		from: `else if (math && token.value === '\\\\surd') { output.push('\\\\sqrt'); word = true; }`,
		to: `else if (token.value === '\\\\surd') { output.push('\\\\sqrt'); word = true; }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\surd separates from a following letter`,
		file: 'src/labels.ts',
		from: `else if (math && token.value === '\\\\surd') { output.push('\\\\sqrt'); word = true; }`,
		to: `else if (math && token.value === '\\\\surd') { output.push('\\\\sqrt'); word = false; }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\: is a math spacing escape`,
		file: 'src/labels.ts',
		from: `['\\\\,', '\\\\;', '\\\\:', '\\\\ ']`,
		to: `['\\\\,', '\\\\;', '\\\\ ']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `braces, _ and ^ are math only`,
		file: 'src/labels.ts',
		from: `|| math && '{}_^'.includes(c)`,
		to: `|| '{}_^'.includes(c)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a double quote is never a label character`,
		file: 'src/labels.ts',
		from: `" .,-+/():'°×÷±∓·≤≥≠≈∞√∝∠→←↔⇒".includes(c)`,
		to: `" .,-+/():'°×÷±∓·≤≥≠≈∞√∝∠→←↔⇒\\"".includes(c)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the degree sign is accepted as a label character`,
		file: 'src/labels.ts',
		from: `" .,-+/():'°×÷±∓·≤≥≠≈∞√∝∠→←↔⇒".includes(c)`,
		to: `" .,-+/():'×÷±∓·≤≥≠≈∞√∝∠→←↔⇒".includes(c)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a comment takes its line end with it`,
		file: 'src/labels.ts',
		from: `if (!comment) space = true; comment = false; lineStart = true;`,
		to: `space = true; comment = false; lineStart = true;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a line's leading blanks are skipped`,
		file: 'src/labels.ts',
		from: `else if (!comment && !lineStart) space = true;`,
		to: `else if (!comment) space = true;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `CRLF is one line end in a label`,
		file: 'src/labels.ts',
		from: `if (c === '\\r' && source[i + 1] === '\\n') i += 1;`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a refused label is not also empty`,
		file: 'src/labels.ts',
		from: `if (!refused) syntax(`,
		to: `syntax(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\mathrm is dropped in math`,
		file: 'src/labels.ts',
		from: `if (math && token.value === '\\\\mathrm') {`,
		to: `if (false) {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\mathrm needs an argument`,
		file: 'src/labels.ts',
		from: `if (next === undefined || next === '}')`,
		to: `if (false)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\mathrm at the end of a label has no argument`,
		file: 'src/labels.ts',
		from: `next === undefined || next`,
		to: `next`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\mathrm before a closing brace has no argument`,
		file: 'src/labels.ts',
		from: `|| next === '}') {`,
		to: `) {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a missing \\mathrm argument is not also an empty label`,
		file: 'src/labels.ts',
		from: `'an argument after \\\\mathrm', token); refused = true;`,
		to: `'an argument after \\\\mathrm', token);`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\ensuremath needs a braced argument`,
		file: 'src/labels.ts',
		from: `if (next !== '{') {`,
		to: `if (false) {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a missing \\ensuremath argument is not also an empty label`,
		file: 'src/labels.ts',
		from: `'a braced argument after \\\\ensuremath', token); refused = true;`,
		to: `'a braced argument after \\\\ensuremath', token);`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\ensuremath is a no-op in math`,
		file: 'src/labels.ts',
		from: `else if (!math) {`,
		to: `else {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\ensuremath opens math`,
		file: 'src/labels.ts',
		from: `{ math = true; ensured = 1;`,
		to: `{ ensured = 1;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `\\ensuremath ends at its closing brace`,
		file: 'src/labels.ts',
		from: `))) { math = false; continue; }`,
		to: `))) { continue; }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `braces nest inside \\ensuremath`,
		file: 'src/labels.ts',
		from: `+(token.value === '{') - +(token.value === '}')`,
		to: `-(token.value === '}')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the brace that opens \\ensuremath is not drawn`,
		file: 'src/labels.ts',
		from: `if (token === opening) continue;`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a blank ends a control word`,
		file: 'src/labels.ts',
		from: `if (space && !math) { word = false; output.push(' '); }`,
		to: `if (space && !math) { output.push(' '); }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a wire that closes a cycle adds no link`,
		file: 'src/graph.ts',
		from: `if (nets.join(from, to)) links.push(`,
		to: `nets.join(from, to); links.push(`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a diagonal part is refused`,
		file: 'src/graph.ts',
		from: `dx !== 0 && dy !== 0 || Math.abs(dx)`,
		to: `Math.abs(dx)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a part is at least 0.84 units long`,
		file: 'src/graph.ts',
		from: `Math.abs(dy) < 84)`,
		to: `Math.abs(dy) < 83)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `IDs count per prefix`,
		file: 'src/graph.ts',
		from: `const count = (counts.get(spec.prefix) ?? 0) + 1;`,
		to: `const count = parts.length + 1;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `invert swaps the start terminal`,
		file: 'src/graph.ts',
		from: `first: spec.inverted ? spec.last : spec.first`,
		to: `first: spec.first`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the canvas limit is inclusive`,
		file: 'src/graph.ts',
		from: `if (width > SCHEMATIC_LIMITS.maximumBound`,
		to: `if (width >= SCHEMATIC_LIMITS.maximumBound`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the canvas has a height limit`,
		file: 'src/graph.ts',
		from: `|| height > SCHEMATIC_LIMITS.maximumBound)`,
		to: `)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the margin is part of the canvas`,
		file: 'src/graph.ts',
		from: `const width = maxX - minX + 2 * MARGIN`,
		to: `const width = maxX - minX`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `touching segments do not overlap`,
		file: 'src/graph.ts',
		from: `if (item.low < high)`,
		to: `if (item.low <= high)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an overlap is found past a contained segment`,
		file: 'src/graph.ts',
		from: `high = Math.max(high, item.high);`,
		to: `high = item.high;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a reversed segment lies on the same line`,
		file: 'src/graph.ts',
		from: `if (dx < 0 || dx === 0 && dy < 0) { dx = -dx; dy = -dy; }`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `segments of different lengths share a direction`,
		file: 'src/graph.ts',
		from: `dx /= a; dy /= a;`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `three edge ends make a junction`,
		file: 'src/graph.ts',
		from: `if (v.degree < 3) continue;`,
		to: `if (v.degree < 4) continue;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the junction budget is inclusive`,
		file: 'src/graph.ts',
		from: `if (junctions.length === LIMITS.junctions)`,
		to: `if (junctions.length === LIMITS.junctions - 1)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `ambiguous geometry hides the orphans it leaves`,
		file: 'src/graph.ts',
		from: `if (!ambiguous) for (const edge of links)`,
		to: `for (const edge of links)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a chain runs the way its earliest wire was drawn`,
		file: 'src/graph.ts',
		from: `const earliest = wires.reduce((a, b) => a.edge.order < b.edge.order ? a : b);`,
		to: `const earliest = wires[0]!;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a direct junction contact follows the part's direction`,
		file: 'src/graph.ts',
		from: `forward = anchor.order < 0 ? other.start : true;`,
		to: `forward = true;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `connections are in source order`,
		file: 'src/graph.ts',
		from: `connections.sort((a, b) => a.order - b.order);`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a connection takes the colour of its start`,
		file: 'src/graph.ts',
		from: `color: forward ? anchor.color : other.color`,
		to: `color: anchor.color`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `|- turns at the vertical first`,
		file: 'src/convert.ts',
		from: `segment.operation === '|-' ? { x: segment.from.x, y: segment.to.y }`,
		to: `segment.operation === '-|' ? { x: segment.from.x, y: segment.to.y }`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `no graph after an earlier error`,
		file: 'src/convert.ts',
		from: `failed() ? undefined : buildCircuit(`,
		to: `buildCircuit(`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a vertex keeps the span of the point that made it`,
		file: 'src/coordinates.ts',
		from: `currentSpan = element.at.span;`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the junction ceiling is stable`,
		file: 'src/limits.ts',
		from: `junctions: 512,`,
		to: `junctions: 511,`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `math spacing commands are spaces`,
		file: 'src/labels.ts',
		from: `if (math && ['\\\\,', '\\\\;', '\\\\:', '\\\\ '].includes(token.value)) { output.push(' '); word = false; }`,
		to: `if (false) { output.push(' '); word = false; }`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a math space ends a control word`,
		file: 'src/labels.ts',
		from: `{ output.push(' '); word = false; }`,
		to: `output.push(' ');`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `TeX ignores blanks in math`,
		file: 'src/labels.ts',
		from: `if (space && !math) {`,
		to: `if (space) {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a control word is kept apart from the next letter`,
		file: 'src/labels.ts',
		from: `if (word && /[A-Za-z]/.test(c)) output.push('{}');`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `only an ASCII letter continues a control word`,
		file: 'src/labels.ts',
		from: `if (word && /[A-Za-z]/.test(c))`,
		to: `if (word)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a refused second kind is not also a second label`,
		file: 'src/components.ts',
		from: `else { definition = found; labelKey = key.value !== undefined; }`,
		to: `else definition = found; labelKey = key.value !== undefined;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a zero-length wire is no branch and no vertex`,
		file: 'src/graph.ts',
		from: `if ((segment.spec === undefined || segment.spec.kind === 'wire') && segment.from.x === segment.to.x && segment.from.y === segment.to.y) continue;`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a zero-length wire is only one with equal ends`,
		file: 'src/graph.ts',
		from: `segment.from.x === segment.to.x && segment.from.y === segment.to.y) continue;`,
		to: `segment.from.x === segment.to.x) continue;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the canvas limit is stated in TikZ units`,
		file: 'src/graph.ts',
		from: `(SCHEMATIC_LIMITS.maximumBound - 2 * MARGIN) / SCALE`,
		to: `(SCHEMATIC_LIMITS.maximumBound - 2 * MARGIN)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an overlap hides its endpoints`,
		file: 'src/graph.ts',
		from: `if (overlapping) return true;`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an endpoint inside a segment is ambiguous geometry`,
		file: 'src/graph.ts',
		from: `	return inside;`,
		to: `	return false;`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an endpoint at the start of a segment is not inside it`,
		file: 'src/graph.ts',
		from: `if (group[middle]!.low < at)`,
		to: `if (group[middle]!.low <= at)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an endpoint at the end of a segment is not inside it`,
		file: 'src/graph.ts',
		from: `at < group[low - 1]!.high`,
		to: `at <= group[low - 1]!.high`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the search looks left of the insertion point`,
		file: 'src/graph.ts',
		from: `if (low > 0 && at < group[low - 1]!.high)`,
		to: `if (low < group.length && at < group[low]!.high)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `an endpoint is reported once`,
		file: 'src/graph.ts',
		from: `inside = true; break; }`,
		to: `inside = true; }`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the direction budget is inclusive`,
		file: 'src/graph.ts',
		from: `if (lines.size === LIMITS.directions)`,
		to: `if (lines.size === LIMITS.directions + 1)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the direction ceiling is stable`,
		file: 'src/limits.ts',
		from: `directions: 64,`,
		to: `directions: 63,`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a circuit of junctions alone has no component`,
		file: 'src/graph.ts',
		from: `if (parts.length === 0) unsupported(`,
		to: `if (parts.length + junctions.length === 0) unsupported(`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a net of wires that reaches no terminal is refused`,
		file: 'src/graph.ts',
		from: `if (!expected.has(net) && !orphans.has(net))`,
		to: `if (false)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a junction anchors no net of wires`,
		file: 'src/graph.ts',
		from: `if (!expected.has(net) && !orphans.has(net))`,
		to: `if (!expected.has(net) && !junctions.some((j) => nets.find(j.vertex) === net) && !orphans.has(net))`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a net of wires is reported once`,
		file: 'src/graph.ts',
		from: `if (!expected.has(net) && !orphans.has(net))`,
		to: `if (!expected.has(net))`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `only wires make a net of wires`,
		file: 'src/graph.ts',
		from: `		if (!edge.wire) continue;
`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a dropped cycle edge leaves no dead end`,
		file: 'src/graph.ts',
		from: `wire !== undefined && vertices[at]!.degree === 1 && !ambiguous && expected.has(nets.find(at)))`,
		to: `wire !== undefined && !ambiguous && expected.has(nets.find(at)))`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `ambiguous geometry hides the stubs it leaves`,
		file: 'src/graph.ts',
		from: `vertices[at]!.degree === 1 && !ambiguous && expected.has(nets.find(at)))`,
		to: `vertices[at]!.degree === 1 && expected.has(nets.find(at)))`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a net of wires alone reports no stubs`,
		file: 'src/graph.ts',
		from: `&& !ambiguous && expected.has(nets.find(at)))`,
		to: `&& !ambiguous)`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the directions ceiling ends the graph`,
		file: 'src/graph.ts',
		from: `	if (ambiguous === undefined) return undefined;
`,
		to: ``,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the directions ceiling is not ambiguous geometry`,
		file: 'src/graph.ts',
		from: `'draw the wires horizontally or vertically', segment.span); return undefined; }`,
		to: `'draw the wires horizontally or vertically', segment.span); return true; }`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: `a half-unit midpoint is floored across`,
		file: 'src/emitter.ts',
		from: `x: Math.floor((a.x - minX + b.x - minX) / 2) + MARGIN`,
		to: `x: Math.ceil((a.x - minX + b.x - minX) / 2) + MARGIN`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a half-unit midpoint is floored down the page`,
		file: 'src/emitter.ts',
		from: `y: Math.floor((maxY - a.y + maxY - b.y) / 2) + MARGIN`,
		to: `y: Math.ceil((maxY - a.y + maxY - b.y) / 2) + MARGIN`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the midpoint is floored after the y flip, not before`,
		file: 'src/emitter.ts',
		from: `y: Math.floor((maxY - a.y + maxY - b.y) / 2) + MARGIN`,
		to: `y: maxY - Math.floor((a.y + b.y) / 2) + MARGIN`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part is measured from the left edge of the drawing`,
		file: 'src/emitter.ts',
		from: `x: Math.floor((a.x - minX + b.x - minX) / 2) + MARGIN`,
		to: `x: Math.floor((a.x + b.x) / 2) + MARGIN`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a part is 80 units inside the canvas`,
		file: 'src/emitter.ts',
		from: `x: Math.floor((a.x - minX + b.x - minX) / 2) + MARGIN`,
		to: `x: Math.floor((a.x - minX + b.x - minX) / 2)`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part is 80 units below the top of the canvas`,
		file: 'src/emitter.ts',
		from: `y: Math.floor((maxY - a.y + maxY - b.y) / 2) + MARGIN`,
		to: `y: Math.floor((maxY - a.y + maxY - b.y) / 2)`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part that starts at its other port is turned round`,
		file: 'src/emitter.ts',
		from: `const turn = part.first === part.spec.canonical ? 1 : -1;`,
		to: `const turn = 1;`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part drawn leftward points left`,
		file: 'src/emitter.ts',
		from: `dx > 0 ? 'right' : dx < 0 ? 'left' :`,
		to: `dx > 0 ? 'right' : dx < 0 ? 'right' :`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part drawn rightward points right`,
		file: 'src/emitter.ts',
		from: `dx > 0 ? 'right' : dx < 0 ? 'left' :`,
		to: `dx > 0 ? 'left' : dx < 0 ? 'left' :`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part drawn toward smaller y points down the page`,
		file: 'src/emitter.ts',
		from: `dy < 0 ? 'down' : 'up'`,
		to: `dy < 0 ? 'up' : 'down'`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the default orientation is not written`,
		file: 'src/emitter.ts',
		from: `orientation === 'right' ? '' : \`orientation=\${orientation}\``,
		to: `\`orientation=\${orientation}\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part with no label is declared with none`,
		file: 'src/emitter.ts',
		from: `label === undefined ? '' : \` "\${label}"\``,
		to: `\` "\${label ?? part.id}"\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a label is declared in quotes`,
		file: 'src/emitter.ts',
		from: `label === undefined ? '' : \` "\${label}"\``,
		to: `label === undefined ? '' : \` \${label}\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a battery says its type`,
		file: 'src/emitter.ts',
		from: `variant === '' ? '' : \`type=\${variant}\``,
		to: `''`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a part with no option has no brackets`,
		file: 'src/emitter.ts',
		from: `options.length === 0 ? '' : \` [\${options.join(' ')}]\``,
		to: `\` [\${options.join(' ')}]\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a junction is measured from the left edge of the drawing`,
		file: 'src/emitter.ts',
		from: `vertex.x - circuit.bounds.minX + MARGIN`,
		to: `vertex.x + MARGIN`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a junction is flipped with the drawing`,
		file: 'src/emitter.ts',
		from: `circuit.bounds.maxY - vertex.y + MARGIN`,
		to: `vertex.y + MARGIN`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a junction is 80 units from the left edge of the canvas`,
		file: 'src/emitter.ts',
		from: `vertex.x - circuit.bounds.minX + MARGIN`,
		to: `vertex.x - circuit.bounds.minX`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a junction is 80 units below the top of the canvas`,
		file: 'src/emitter.ts',
		from: `circuit.bounds.maxY - vertex.y + MARGIN`,
		to: `circuit.bounds.maxY - vertex.y`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a junction is slate`,
		file: 'src/emitter.ts',
		from: `#slate\`, junction.span`,
		to: `#amber\`, junction.span`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a junction is mapped to its coordinate`,
		file: 'src/emitter.ts',
		from: `#slate\`, junction.span`,
		to: `#slate\`, circuit.parts[0]!.span`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a part is mapped to its to[...]`,
		file: 'src/emitter.ts',
		from: "]`}`, part.span);",
		to: "]`}`, circuit.connections[0]?.span ?? part.span);",
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a ground is mapped to its node`,
		file: 'src/emitter.ts',
		from: "label-pos=right]`, part.span);",
		to: "label-pos=right]`, circuit.connections[0]?.span ?? part.span);",
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a connection is mapped to the operation that made it`,
		file: 'src/emitter.ts',
		from: `[ortho]\`, connection.span)`,
		to: `[ortho]\`, circuit.parts[0]!.span)`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a blank line separates declarations from connections`,
		file: 'src/emitter.ts',
		from: `if (circuit.connections.length > 0) lines.push('');`,
		to: ``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `no blank line follows declarations that nothing connects`,
		file: 'src/emitter.ts',
		from: `if (circuit.connections.length > 0) lines.push('');`,
		to: `lines.push('');`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `the source map counts the blank line`,
		file: 'src/emitter.ts',
		from: `schemdLine: lines.length,`,
		to: `schemdLine: sourceMap.length + 1,`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a mapping gives the line of its TeX`,
		file: 'src/emitter.ts',
		from: `line: span.line,`,
		to: `line: 1,`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a mapping starts at the column where its TeX starts`,
		file: 'src/emitter.ts',
		from: `column: span.column,`,
		to: `column: span.endColumn,`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a mapping starts at a column of its line, not at an offset in the document`,
		file: 'src/emitter.ts',
		from: `column: span.column,`,
		to: `column: span.start + 1,`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a mapping ends at the column where its TeX ends`,
		file: 'src/emitter.ts',
		from: `endColumn: span.endColumn`,
		to: `endColumn: span.column`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `a mapping ends at a column of its line, not at an offset in the document`,
		file: 'src/emitter.ts',
		from: `endColumn: span.endColumn`,
		to: `endColumn: span.end + 1`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `every connection is orthogonal`,
		file: 'src/emitter.ts',
		from: ` #\${connection.color} [ortho]\``,
		to: ` #\${connection.color}\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a connection keeps the colour the graph gave it`,
		file: 'src/emitter.ts',
		from: ` #\${connection.color} [ortho]\``,
		to: ` #slate [ortho]\``,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the document ends in one newline`,
		file: 'src/emitter.ts',
		from: `source: \`\${lines.join('\\n')}\\n\``,
		to: `source: lines.join('\\n')`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the fence leaves the sheet for core to measure`,
		file: 'src/emitter.ts',
		from: `fence: { bounds: 'auto', title }`,
		to: `fence: { title }`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the fence carries the title`,
		file: 'src/emitter.ts',
		from: `fence: { bounds: 'auto', title }`,
		to: `fence: { bounds: 'auto', title: 'Converted CircuiTikZ circuit' }`,
		tests: ['tests/emitter.test.ts']
	},
	{
		name: `the margin is 80 schemd units`,
		file: 'src/limits.ts',
		from: `export const MARGIN = 80;`,
		to: `export const MARGIN = 81;`,
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'the oracle compares the nets core builds with the ones the TeX describes',
		file: 'src/verify.ts',
		from: 'problem = connectivityDifference(',
		to: 'problem = void connectivityDifference(',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'core is asked to compile a document once',
		file: 'src/verify.ts',
		from: 'problem = connectivityDifference(',
		to: 'compileSchematic(output.source, output.fence); problem = connectivityDifference(',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'what core throws is never dropped',
		file: 'src/verify.ts',
		from: 'problem = String(error);',
		to: 'problem = undefined;',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'a refusal is read only from an error of core\'s own class',
		file: 'src/verify.ts',
		from: 'error instanceof SchematicSyntaxError',
		to: 'error instanceof Error',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'an error that only bears the name of core\'s is not core\'s',
		file: 'src/verify.ts',
		from: 'error instanceof SchematicSyntaxError',
		to: 'error?.name === \'SchematicSyntaxError\'',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'a refusal is read only from what compiling the document throws',
		file: 'src/verify.ts',
		from: '!compiled && error instanceof',
		to: 'error instanceof',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'a refusal begins the message of the error',
		file: 'src/verify.ts',
		from: 'const CROWDED = /^(?:No',
		to: 'const CROWDED = /(?:No',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'a refusal comes behind the line of the document',
		file: 'src/verify.ts',
		from: 'error.line === undefined ? 0 : `Line ${error.line}: `.length',
		to: '0',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a refusal may come with no line',
		file: 'src/verify.ts',
		from: 'error.line === undefined ? 0 : `Line',
		to: '`Line',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a line written in the words of an error is not the line it has',
		file: 'src/verify.ts',
		from: 'error.message.slice(error.line === undefined ? 0 : `Line ${error.line}: `.length)',
		to: 'error.message.replace(/^Line \\d+: /, \'\')',
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: 'an internal diagnostic points at \\begin{circuitikz}',
		file: 'src/verify.ts',
		from: 'internal(d, problem, begin)',
		to: 'internal(d, problem, circuit.parts[0].span)',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'an internal diagnostic has the internal code',
		file: 'src/diagnostics.ts',
		from: 'd.add(\'internal\',',
		to: 'd.add(\'geometry\',',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'no document is returned before the oracle has seen it',
		file: 'src/convert.ts',
		from: 'verify(circuit, output, diagnostics, tree.span);',
		to: '',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a document the oracle refused is not returned',
		file: 'src/convert.ts',
		from: 'if (!failed()) return { ok: true, ...output',
		to: 'return { ok: true, ...output',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'two parts drawn over each other are the author\'s to fix',
		file: 'src/verify.ts',
		from: 'overlaps (\\w+) by (\\d+) units? (\\w+); move |',
		to: 'overlaps (\\w+) by (\\d+) units? (\\w+); moves |',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a wire that would run through a neighbour is the author\'s to fix',
		file: 'src/verify.ts',
		from: ': the wire leaving it|',
		to: ': the wire leaving its|',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a wire that would touch an unwired terminal is the author\'s to fix',
		file: 'src/verify.ts',
		from: ', which nothing is wired to|',
		to: ', which nothing is wired too|',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'a connection with no route is the author\'s to fix',
		file: 'src/verify.ts',
		from: ' clears every component|',
		to: ' clears every components|',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'two terminals too close to route apart are the author\'s to fix',
		file: 'src/verify.ts',
		from: ' sit too close to route apart)',
		to: ' sit too close to route aparts)',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a drawing larger than a sheet is the author\'s to fix',
		file: 'src/verify.ts',
		from: '|(drawing) spans ',
		to: '|(drawing) span ',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a drawing larger than a sheet names no part',
		file: 'src/verify.ts',
		from: 'if (known?.[6]) return limit(',
		to: 'if (first && known?.[6]) return limit(',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a fence that states a size and is too small is a bug, not a crowded circuit',
		file: 'src/verify.ts',
		from: '|(drawing) spans \\d+x\\d+, which is more than )/',
		to: '|(drawing|geometry) (?:spans \\d+x\\d+, which is more than|exceeds the declared) )/',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'a refusal about a part the circuit never declared is a bug',
		file: 'src/verify.ts',
		from: 'circuit.parts.find((part) => part.id === id) ??',
		to: 'circuit.parts[0] ??',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'a refusal about a junction the circuit never declared is a bug',
		file: 'src/verify.ts',
		from: 'circuit.junctions.find((junction) => junction.id === id);',
		to: 'circuit.junctions[0];',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'an overlap of two parts the TeX draws apart across is a bug',
		file: 'src/verify.ts',
		from: 'Math.abs(twice(first, \'x\') - twice(second, \'x\')) < 168 && ',
		to: '',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'an overlap of two parts the TeX draws apart down is a bug',
		file: 'src/verify.ts',
		from: ' && Math.abs(twice(first, \'y\') - twice(second, \'y\')) < 168',
		to: '',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'two parts 0.84 units apart across do not overlap',
		file: 'src/verify.ts',
		from: '< 168 && Math.abs(twice(first, \'y\')',
		to: '< 169 && Math.abs(twice(first, \'y\')',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'two parts 0.84 units apart down do not overlap',
		file: 'src/verify.ts',
		from: '< 168) {',
		to: '< 169) {',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'a part is where its midpoint is, not where it starts',
		file: 'src/verify.ts',
		from: 'circuit.vertices[\'vertex\' in item ? item.vertex : item.to]![axis]',
		to: 'circuit.vertices[\'vertex\' in item ? item.vertex : item.from]![axis]',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'an overlap is reported at the part core names first, about the other',
		file: 'src/verify.ts',
		from: 'return overlapping(d, second.span, +known![3]!, known![4]!, first.span);',
		to: 'return overlapping(d, first.span, +known![3]!, known![4]!, second.span);',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a wire with no room is reported at the thing core names first, about the other',
		file: 'src/verify.ts',
		from: 'return crowded(d, second.span, first.span);',
		to: 'return crowded(d, first.span, second.span);',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'an overlap is given in TikZ units, a hundred to each of schemd\'s',
		file: 'src/diagnostics.ts',
		from: 'they overlap by ${amount / SCALE} TikZ units',
		to: 'they overlap by ${amount} TikZ units',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'the size of a sheet is given in TikZ units, a hundred to each of schemd\'s',
		file: 'src/verify.ts',
		from: 'SCHEMATIC_LIMITS.maximumBound / SCALE, \'draw the circuit and its labels',
		to: 'SCHEMATIC_LIMITS.maximumBound, \'draw the circuit and its labels',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'the other thing is named by where it starts in the TeX',
		file: 'src/diagnostics.ts',
		from: 'line ${span.line}, column ${span.column}`',
		to: 'line ${span.line}, column ${span.endColumn}`',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a node name before the options is refused, at its (",
		file: 'src/parser.ts',
		from: "\t\tif (named()) return undefined;\n",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a node name after the options is refused, at its (",
		file: 'src/parser.ts',
		from: "if (named() || !this.expect('{'))",
		to: "if (!this.expect('{'))",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a node with no options is no ground",
		file: 'src/parser.ts',
		from: "if (keys.length === 0 || this.at('at')) {",
		to: "if (this.at('at')) {",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a second ground is an option too many",
		file: 'src/parser.ts',
		from: "index > 0 || key.name !== 'ground'",
		to: "key.name !== 'ground'",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "any other option makes a node no ground",
		file: 'src/parser.ts',
		from: "key.name !== 'ground' || key.value",
		to: "key.value",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "ground takes no value",
		file: 'src/parser.ts',
		from: " || key.value !== undefined);",
		to: ");",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a blank line between the braces is a syntax error",
		file: 'src/parser.ts',
		from: "if (!this.at('}') && !this.at('\\\\par') && ",
		to: "if (!this.at('}') && ",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a node placed with at after its options is refused at node",
		file: 'src/parser.ts',
		from: "keys.length === 0 || this.at('at')",
		to: "keys.length === 0",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a ground counts against the components ceiling",
		file: 'src/parser.ts',
		from: "return this.component(node) ? {",
		to: "return true ? {",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a path reads node[ground]{}",
		file: 'src/parser.ts',
		from: "if (this.at('node')) {",
		to: "if (false) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the \\\\node message says how to write a ground",
		file: 'src/parser.ts',
		from: "(start.value === '\\\\node' ? refuseNode : unsupported)",
		to: "unsupported",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the node message shows the ground form",
		file: 'src/diagnostics.ts',
		from: "write a ground as node[ground]{} right after a point of a \\\\draw path.",
		to: "use the documented CircuiTikZ subset instead.",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a ground is at the current point",
		file: 'src/coordinates.ts',
		from: "if (current !== undefined) segments.push({ fromSpan: currentSpan",
		to: "if (false) segments.push({ fromSpan: currentSpan",
		tests: ['tests/frontend.test.ts', 'tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "the vertex a ground makes is named by its point",
		file: 'src/coordinates.ts',
		from: "segments.push({ fromSpan: currentSpan, toSpan: currentSpan, from: current, to: current",
		to: "segments.push({ fromSpan: element.span, toSpan: element.span, from: current, to: current",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "node[ground]{} is a ground part",
		file: 'src/convert.ts',
		from: "segment.operation === 'ground' ? GROUND : undefined",
		to: "undefined",
		tests: ['tests/graph.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is one edge end at its point",
		file: 'src/graph.ts',
		from: "if (!ground) vertices[to]!.degree += 1;",
		to: "vertices[to]!.degree += 1;",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is no component segment to measure",
		file: 'src/graph.ts',
		from: "if (!ground && (dx !== 0",
		to: "if ((dx !== 0",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground has one terminal",
		file: 'src/graph.ts',
		from: "ground ? [[part.from, part.first, true] as const] : ",
		to: "",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a connection to a ground ends at it",
		file: 'src/graph.ts',
		from: "if (anchor.ground !== other.ground) forward = other.ground;",
		to: "",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground terminal is marked as one",
		file: 'src/graph.ts',
		from: "span: part.span, ground });",
		to: "span: part.span, ground: false });",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is drawn slate",
		file: 'src/components.ts',
		from: "kind: 'ground', prefix: 'G', color: 'slate'",
		to: "kind: 'ground', prefix: 'G', color: 'amber'",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground hangs below its point",
		file: 'src/emitter.ts',
		from: "${y + GROUND}",
		to: "${y}",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is earth, its designator right of its wire",
		file: 'src/emitter.ts',
		from: "[style=earth label-pos=right]`",
		to: "[style=earth]`",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground hangs 1.26 units below its point",
		file: 'src/limits.ts',
		from: "export const GROUND = 126;",
		to: "export const GROUND = 125;",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is where it hangs when core says it overlaps",
		file: 'src/verify.ts',
		from: "? 2 * GROUND : 0);",
		to: "? 0 : 0);",
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a ground hangs below, not beside, its point",
		file: 'src/verify.ts',
		from: "axis === 'y' && 'spec' in item",
		to: "'spec' in item",
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a ground with no room is the one reported",
		file: 'src/verify.ts',
		from: "grounded(named[1]) && !grounded(named[0]) ? [named[1], named[0]] : named",
		to: "named",
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "two grounds are reported in core's order",
		file: 'src/verify.ts',
		from: "grounded(named[1]) && !grounded(named[0])",
		to: "grounded(named[1])",
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	}
];

async function sourceFiles(directory) {
	const entries = await readdir(join(root, directory), { withFileTypes: true });
	const files = await Promise.all(
		entries.map((entry) => (entry.isDirectory() ? sourceFiles(join(directory, entry.name)) : [join(directory, entry.name)]))
	);
	return files.flat().filter((file) => file.endsWith('.ts'));
}

const mutated = new Set(mutants.map((mutant) => mutant.file));
const unguarded = (await sourceFiles('src')).map((file) => relative(root, join(root, file))).filter((file) => !EXEMPT.has(file) && !mutated.has(file));
if (unguarded.length > 0) throw new Error(`Modules with no mutant: ${unguarded.join(', ')}. Add one, or list a logic-free module in EXEMPT.`);
const names = new Set(mutants.map((mutant) => mutant.name));
if (names.size !== mutants.length) throw new Error('Two mutants share a name; each names one property.');

const sandbox = await mkdtemp(join(tmpdir(), 'schemd-circuitikz-mutation-'));
try {
	for (const path of ['src', 'tests']) await cp(join(root, path), join(sandbox, path), { recursive: true });
	for (const path of ['package.json', 'tsconfig.json', 'vitest.config.ts']) await cp(join(root, path), join(sandbox, path));
	await symlink(join(root, 'node_modules'), join(sandbox, 'node_modules'), 'dir');
	const survivors = [];
	const baseline = await runSuites(sandbox, [...new Set(mutants.flatMap((mutant) => mutant.tests))]);
	if (baseline.verdict !== 'passed') throw new Error(`Mutation baseline is not green (${baseline.verdict}); fix the tests first.\n${baseline.output}`);

	for (const mutant of mutants) {
		const path = join(sandbox, mutant.file);
		const original = await readFile(join(root, mutant.file), 'utf8');
		const first = original.indexOf(mutant.from);
		if (first < 0 || original.indexOf(mutant.from, first + mutant.from.length) >= 0) {
			throw new Error(`Mutation target must occur exactly once: ${mutant.name}`);
		}
		await writeFile(path, original.replace(mutant.from, mutant.to));
		let result;
		try {
			result = await runSuites(sandbox, mutant.tests);
		} finally {
			await writeFile(path, original);
		}
		if (result.verdict === 'passed') {
			survivors.push({ mutant, output: result.output });
			console.error(`SURVIVED  ${mutant.name}`);
		} else {
			console.log(`${result.verdict === 'timeout' ? 'TIMEOUT ' : 'KILLED  '}  ${mutant.name}`);
		}
	}

	if (survivors.length > 0) {
		for (const { mutant, output } of survivors) console.error(`\n--- ${mutant.name} ---\n${output.trim()}`);
		process.exitCode = 1;
	} else {
		console.log(`\nMutation score: 100% (${mutants.length}/${mutants.length} killed)`);
	}
} finally {
	await rm(sandbox, { recursive: true, force: true });
}
