/**
 * The mutation gate.
 *
 * Coverage says a line ran; it does not say a test would notice the line being
 * wrong. Each mutant below is a precise substitution in `src`
 * (or in the support matrix's generator) plus the suites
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
 * The suites must pass before any mutant is applied. As many mutants run at once
 * as the machine has processors, each in a sandbox of its own. `mutation-run.mjs`
 * gives each run its verdict and shares the mutants out (R-8.2.1);
 * the `tests/mutation-*.test.mjs` files check it. With `--shard=1/2` it tries the
 * first of two parts of the list, as each job of CI does.
 */
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSuites, shardOf, tryMutants } from './mutation-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* Type declarations and re-exports: nothing a mutant could change. */
const EXEMPT = new Set(['src/ast.ts', 'src/circuit.ts', 'src/index.ts', 'src/types.ts']);

const mutants = [
	{
		name: "a current on a short uses the routed side",
		file: 'src/emitter.ts',
		from: "wire ? 'auto'",
		to: "false ? 'auto'",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "the longer terminal axis determines the side",
		file: 'src/emitter.ts',
		from: "Math.abs(dx) >= Math.abs(dy)",
		to: "dy === 0",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "open voltage measures actual port offsets",
		file: 'src/graph.ts',
		from: "[start, from] = terminal(from);",
		to: "[start] = terminal(from);",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a ground port lies below its path endpoint",
		file: 'src/graph.ts',
		from: "p.y - GROUND + 42",
		to: "p.y",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a voltage from a gate starts where core draws its pin",
		file: 'src/graph.ts',
		from: "if (lead) return [pin.terminal, lead.drawn];",
		to: "",
		tests: ['tests/measurements.test.ts', 'tests/gates.test.ts']
	},
	{
		name: "a discarded wire makes the retained branch ambiguous",
		file: 'src/graph.ts',
		from: "else if (measureWire) (chords",
		to: "else if (false) (chords",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a measured bridge beside a cycle is valid",
		file: 'src/graph.ts',
		from: "if (chords) {",
		to: "if (chords) { for (const wire of targets!.keys()) targets!.set(wire, undefined);",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "the battery reference follows its plate setting",
		file: 'src/components.ts',
		from: "part.variant === 'battery' ? styles.fixBatteries : old",
		to: "old",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a current reads the preceding arrow before battery sign conversion",
		file: 'src/components.ts',
		from: "!prior?.backward",
		to: "!prior?.reverse",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "source shorthand respects hidden values",
		file: 'src/emitter.ts',
		from: "labels === 'none' || labels === 'id'",
		to: "labels === 'none'",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "explicit measurements retain their text",
		file: 'src/emitter.ts',
		from: "mark.shorthand && (labels",
		to: "(labels",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a reference can use all 256 units",
		file: 'src/components.ts',
		from: "text.length > 256",
		to: "text.length >= 256",
		tests: ['tests/measurements.test.ts']
	},
	{
		name: "a reference label is bounded before core sees it",
		file: 'src/components.ts',
		from: "text.length > 256",
		to: "false",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "overlap is diagnosed at the offending reference",
		file: 'src/verify.ts',
		from: "Annotation overlaps line \\d+|",
		to: "",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'American voltage alias keeps its voltage poles',
		file: 'src/components.ts',
		from: "'vsourceAM', 'american voltage source',",
		to: "'american voltage source',",
		tests: ['tests/components.test.ts']
	},
	{
		name: 'American current alias keeps its internal arrow',
		file: 'src/components.ts',
		from: "'isourceAM', 'american current source',",
		to: "'american current source',",
		tests: ['tests/components.test.ts']
	},
	{
		name: 'a blank line is a paragraph break',
		file: 'src/lexer.ts',
		from: "if (lineStart) tokens.push(",
		to: "if (false) tokens.push(",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: "a comment line is no paragraph break",
		file: "src/lexer.ts",
		from: "comment = true; lineStart = false;",
		to: "comment = true;",
		tests: ['tests/lexer.test.ts', 'tests/frontend.test.ts']
	},
	{
		name: "the first line can be blank",
		file: "src/lexer.ts",
		from: "let space = false, comment = false, lineStart = true;",
		to: "let space = false, comment = false, lineStart = false;",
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
		name: "a paragraph break ends an option list",
		file: "src/parser.ts",
		from: "v === '[' || v === '\\\\par' ||",
		to: "v === '[' ||",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break ends a coordinate",
		file: "src/parser.ts",
		from: "!at('(') && !at(';') && !at('\\\\par') && !statementStart()",
		to: "!at('(') && !at(';') && !statementStart()",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break ends a name",
		file: "src/parser.ts",
		from: "while (!boundary() && !at(')') && !at('(') && !at(';') && !at('\\\\par') && !statementStart())",
		to: "while (!boundary() && !at(')') && !at('(') && !at('\\\\par') && !statementStart())",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break before the environment is skipped",
		file: "src/parser.ts",
		from: "paragraphs();\n\tif (!delimiter('\\\\begin'))",
		to: "if (!delimiter('\\\\begin'))",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break between statements is skipped",
		file: "src/parser.ts",
		from: "if (accept('\\\\par')) continue;\n\t\tif (count",
		to: "if (count",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break after the environment is skipped",
		file: "src/parser.ts",
		from: "cursor += 4; paragraphs();\n\tif (tok().kind !== 'eof')",
		to: "cursor += 4;\n\tif (tok().kind !== 'eof')",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break before ; is skipped",
		file: "src/parser.ts",
		from: "paragraphs();\n\t\tif (accept(';'))",
		to: "if (accept(';'))",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break after \\draw is skipped",
		file: "src/parser.ts",
		from: "start); return undefined; }\n\t\tparagraphs();",
		to: "start); return undefined; }",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break after \\draw options is skipped",
		file: "src/parser.ts",
		from: "checkOptions(keys, false);\n\t\tparagraphs();",
		to: "checkOptions(keys, false);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a paragraph break inside a path is skipped",
		file: "src/parser.ts",
		from: "if (accept('\\\\par')) continue;\n\t\t\tconst operation",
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
		name: "a line end after a comment line still counts on the next line",
		file: "src/lexer.ts",
		from: "comment = false; lineStart = true; lineOffset = cursor;",
		to: "lineStart = true; lineOffset = cursor;",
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
		name: "completed statements survive a missing environment end",
		file: "src/parser.ts",
		from: "tok()); return { span, keys, statements }; }",
		to: "tok()); return undefined; }",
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
		from: 'if (names.has(name)) {',
		to: 'if (false) {',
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
		from: 'from.x + by.x',
		to: 'by.x',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'relative sums reject overflow',
		file: 'src/coordinates.ts',
		from: 'if (Number.isSafeInteger(x) && Number.isSafeInteger(y)) return { x, y };',
		to: 'return { x, y };',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'undefined names keep their precise diagnostic',
		file: 'src/coordinates.ts',
		from: 'if (!names.has(name)) reference',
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
		from: "this.strict ? { ...item, severity: 'error' as const } : item",
		to: 'item',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'strict hides nothing a later phase finds',
		file: 'src/diagnostics.ts',
		from: "severity: warning ? 'warning' : 'error'",
		to: "severity: warning && !this.strict ? 'warning' : 'error'",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: 'strict returns no document beside a warning',
		file: 'src/convert.ts',
		from: 'const found = diagnostics.sorted();',
		to: 'const found = diagnostics.items;',
		tests: ['tests/rejections.test.ts']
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
		from: "at('\\\\draw') || at('\\\\coordinate') || at('\\\\node');",
		to: "at('\\\\draw') || at('\\\\node');",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "recovery stops before the next statement command",
		file: "src/parser.ts",
		from: "if (statementStart() && !groups[groups.length - 1]) return;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a statement command inside a closed group does not end recovery",
		file: "src/parser.ts",
		from: "if (statementStart() && !groups[groups.length - 1]) return;",
		to: "if (statementStart()) return;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery ends at a semicolon at depth 0",
		file: "src/parser.ts",
		from: "else if (v === ';' && groups.length === 0) return;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery ignores semicolons inside braces, closed or not",
		file: "src/parser.ts",
		from: "else if (v === ';' && groups.length === 0) return;",
		to: "else if (v === ';') return;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a closing brace ends its group",
		file: "src/parser.ts",
		from: "else if (v === '}') groups.pop();",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace no } closes is no group",
		file: "src/parser.ts",
		from: "if (v === '{') groups.push(closes(cursor));",
		to: "if (v === '{') groups.push(true);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace a } closes is a group",
		file: "src/parser.ts",
		from: "if (v === '{') groups.push(closes(cursor));",
		to: "if (v === '{') groups.push(false);",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a brace closes when the level falls back to where it opened",
		file: "src/parser.ts",
		from: "return lowest![index]! <= level[index]! - depth;",
		to: "return lowest![index]! < level[index]! - depth;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "an opening brace raises the level",
		file: "src/parser.ts",
		from: "if (v === '{') cur += 1;",
		to: "if (v === '{') cur += 0;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a closing brace lowers the level",
		file: "src/parser.ts",
		from: "else if (v === '}') cur -= 1;",
		to: "else if (v === '}') cur -= 0;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the lowest level looks ahead to the environment end",
		file: "src/parser.ts",
		from: "if (lowest[i + 1]! < lowest[i]!) lowest[i] = lowest[i + 1]!;",
		to: "lowest[i] = lowest[i]!;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the lowest level stops at the environment end",
		file: "src/parser.ts",
		from: "for (let i = end - 1; i >= 0; i -= 1)",
		to: "for (let i = n - 2; i >= 0; i -= 1)",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the innermost carried brace closes first",
		file: "src/parser.ts",
		from: "groups.push(closes(cursor, open - i));",
		to: "groups.push(closes(cursor, i + 1));",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "the next statement ends braces left open after node",
		file: "src/parser.ts",
		from: "!at('\\\\par') && !boundary() && !(statementStart() && !closes(cursor))) {",
		to: "!at('\\\\par') && !boundary() && true) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a command first in closed node text is text",
		file: "src/parser.ts",
		from: "!at('\\\\par') && !boundary() && !(statementStart() && !closes(cursor))) {",
		to: "!at('\\\\par') && !boundary() && !statementStart()) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "an option list hands its open braces to recovery",
		file: "src/parser.ts",
		from: "carried = depth;",
		to: "",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery reads the carried braces once",
		file: "src/parser.ts",
		from: "const open = carried; carried = 0;",
		to: "const open = carried;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'text between the braces is refused',
		file: 'src/parser.ts',
		from: "refuse('Node text', tok()); cursor -= 1;",
		to: 'cursor -= 1;',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery after node text starts back at its brace",
		file: "src/parser.ts",
		from: "'Node text', tok()); cursor -= 1; return undefined;",
		to: "'Node text', tok()); return undefined;",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "recovery after a body left open starts back at its brace",
		file: "src/parser.ts",
		from: "if (!expect('}')) { cursor -= 1; return undefined; }",
		to: "if (!expect('}')) { return undefined; }",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a coordinate stops before the next statement command",
		file: "src/parser.ts",
		from: "!at('(') && !at(';') && !at('\\\\par') && !statementStart()",
		to: "!at('(') && !at(';') && !at('\\\\par')",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "a name stops before the next statement command",
		file: "src/parser.ts",
		from: "!at(')') && !at('(') && !at(';') && !at('\\\\par') && !statementStart()",
		to: "!at(')') && !at(';') && !at('\\\\par') && !statementStart()",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "an option list stops before the next statement command",
		file: "src/parser.ts",
		from: "depth === 0 && (v === ';' || statementStart())",
		to: "depth === 0 && v === ';'",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "a statement command inside option braces is option text",
		file: "src/parser.ts",
		from: "depth === 0 && (v === ';' || statementStart())",
		to: "(v === ';' && depth === 0 || statementStart())",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "draw options are checked even when the statement fails",
		file: "src/parser.ts",
		from: "checkOptions(keys, false);",
		to: "",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "environment options are checked even when the document fails",
		file: "src/parser.ts",
		from: "checkOptions(keys, true);",
		to: "",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "recovery stops at the next statement command",
		file: "src/parser.ts",
		from: "if (synced) { synced = false; return; }",
		to: "synced = false;",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "empty option entries are ignored",
		file: "src/parser.ts",
		from: "if (parts.length === 0) { take(); if (v === ']') return keys; continue; }",
		to: "if (parts.length === 0) { syntax(diagnostics, 'a non-empty option', token); return undefined; }",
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
		name: "strict option types are checked",
		file: "src/options.ts",
		from: "typeof v !== 'boolean'",
		to: "false",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "title budget is inclusive",
		file: "src/options.ts",
		from: "v.length > 120",
		to: "v.length >= 120",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "recovery stops at the environment end",
		file: "src/parser.ts",
		from: "const boundary = (index = cursor): boolean => tokens[index]!.kind === 'eof' || delimiter('\\\\end', index);",
		to: "const boundary = (index = cursor): boolean => tokens[index]!.kind === 'eof';",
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
		name: "component budget is inclusive",
		file: "src/parser.ts",
		from: "components === LIMITS.components",
		to: "components > LIMITS.components",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "short is a wire rather than a component",
		file: "src/parser.ts",
		from: "if (!parsed.some((key) => key.name === 'short' || key.name === 'open') && !countComponent(operation))",
		to: "if (!countComponent(operation))",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "component option order and word boundaries survive",
		file: "src/lexer.ts",
		from: "if (end >= 0 && token.start > end && token.joined !== true) out += ' ';",
		to: "",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "independent errors are retained",
		file: "src/parser.ts",
		from: "if (item === undefined) recover();",
		to: "if (item === undefined) { recover(); return undefined; }",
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
		name: "missing semicolons are not accepted at environment end",
		file: "src/parser.ts",
		from: "if (accept(';')) return true;",
		to: "if (accept(';') || boundary()) return true;",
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
		name: "comments end at CR as well as LF",
		file: "src/lexer.ts",
		from: "while (cursor < len && source.charCodeAt(cursor) !== 13 && source.charCodeAt(cursor) !== 10)",
		to: "while (cursor < len && source.charCodeAt(cursor) !== 10)",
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
		name: "CRLF is one newline",
		file: "src/lexer.ts",
		from: "code === 13 && source.charCodeAt(cursor + 1) === 10 ? 2 : 1",
		to: "1",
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
		name: "a junction is recognised by its kind",
		file: "src/topology.ts",
		from: "if (node.kind === 'junction') junctions.add(node.id);",
		to: "if (node.kind === 'port') junctions.add(node.id);",
		tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "junction terminals are left out of the circuit",
		file: "src/topology.ts",
		from: "if (junctions.has(componentId)) continue;",
		to: "",
		tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a terminal written twice on a net counts once",
		file: "src/topology.ts",
		from: ".map((net) => net.length === 1 ? [net[0]!] : [...new Set(net)].sort(compare))",
		to: ".map((net) => [...net].sort(compare))",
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
		name: "terminals sort by code unit, not locale",
		file: "src/topology.ts",
		from: "left < right ? -1 : left > right ? 1 : 0;",
		to: "left.localeCompare(right);",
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
		name: "a port that no connection reaches is a net of its own",
		file: "src/topology.ts",
		from: "if (!reached.has(key)) nets.push([key]);",
		to: "if (!reached.has(key)) nets.push([]);",
		tests: ['tests/topology.test.ts']
	},
	{
		name: "a port already on a net is not a second net",
		file: "src/topology.ts",
		from: "if (!reached.has(key)) nets.push([key]);",
		to: "if (true) nets.push([key]);",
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
		name: "l^ and a^ place labels on the counter-clockwise side",
		file: "src/components.ts",
		from: "'l^': 'ccw', l_: 'cw', a: 'cw', 'a^': 'ccw', a_: 'cw'",
		to: "'l^': 'cw', l_: 'cw', a: 'cw', 'a^': 'cw', a_: 'cw'",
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
		from: `if ((definition.kind === 'wire' || definition.kind === 'open') && (labelled || invert))`,
		to: `if (definition.kind === 'open' && (labelled || invert))`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `open takes no label or invert`,
		file: 'src/components.ts',
		from: `if ((definition.kind === 'wire' || definition.kind === 'open') && (labelled || invert))`,
		to: `if (definition.kind === 'wire' && (labelled || invert))`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the refusal names open on an open`,
		file: 'src/components.ts',
		from: `definition.kind === 'wire' ? 'short wires' : 'open'`,
		to: `'short wires'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `open is a kind`,
		file: 'src/components.ts',
		from: `[['open'], def('open', '', '', '', '', '', '')]`,
		to: `[['opened'], def('open', '', '', '', '', '', '')]`,
		tests: ['tests/components.test.ts']
	},
	{
		name: 'an open leaves no segment',
		file: 'src/convert.ts',
		from: "else if (spec?.kind !== 'open' || spec.marks) segments.push",
		to: "else segments.push",
		tests: ['tests/components.test.ts']
	},
	{
		name: `RP and EF turn batteries, old and noold do not`,
		file: 'src/convert.ts',
		from: `fixBatteries: voltage < 2`,
		to: `fixBatteries: voltage < 3`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `EF turns batteries as RP does`,
		file: 'src/convert.ts',
		from: `fixBatteries: voltage < 2`,
		to: `fixBatteries: voltage < 1`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `with no voltage dir, batteries are not turned`,
		file: 'src/convert.ts',
		from: `const voltage = last(direction, 3);`,
		to: `const voltage = last(direction, 0);`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the last voltage dir wins`,
		file: 'src/convert.ts',
		from: "let i = keys.length - 1; i >= 0; i--",
		to: "let i = 0; i < keys.length; i++",
		tests: ['tests/components.test.ts']
	},
	{
		name: `a key that is not a voltage dir does not count as one`,
		file: 'src/convert.ts',
		from: "if (choice >= 0) return choice;",
		to: "return choice;",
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
		from: `if (environment && (direction(key) >= 0 || resistors(key) >= 0 || inductors(key) >= 0)) continue;`,
		to: `if ((direction(key) >= 0 || resistors(key) >= 0 || inductors(key) >= 0)) continue;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an unknown voltage dir choice is refused`,
		file: 'src/convert.ts',
		from: `if (environment && (direction(key) >= 0 || resistors(key) >= 0 || inductors(key) >= 0)) continue;`,
		to: `if (environment && (key.name === 'voltage dir' || resistors(key) >= 0 || inductors(key) >= 0)) continue;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir turns only batteries`,
		file: 'src/components.ts',
		from: `(variant === 'battery' ? styles.fixBatteries :`,
		to: `(kind === 'source' ? styles.fixBatteries :`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `voltage dir turns batteries`,
		file: 'src/components.ts',
		from: `(variant === 'battery' ? styles.fixBatteries :`,
		to: `(variant === 'battery' ? false :`,
		tests: ['tests/components.test.ts']
	},
	{
		name: "a presentation flag with a value is not presentation",
		file: "src/components.ts",
		from: "key.value === undefined ? BARE_PRESENTATION.has(key.name) :",
		to: "BARE_PRESENTATION.has(key.name) || key.value !== undefined &&",
		tests: ['tests/components.test.ts']
	},
	{
		name: "color and line width need a value",
		file: "src/components.ts",
		from: "key.name === 'color' || key.name === 'line width'",
		to: "false",
		tests: ['tests/components.test.ts']
	},
	{
		name: `european resistor is a kind`,
		file: 'src/components.ts',
		from: `[['european resistor'], IEC],`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `american resistor is a kind`,
		file: 'src/components.ts',
		from: `[['american resistor'], { ...RESISTOR }],`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `american resistor ignores the environment's style`,
		file: 'src/components.ts',
		from: `[['american resistor'], { ...RESISTOR }],`,
		to: `[['american resistor'], RESISTOR],`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the European resistor is IEC`,
		file: 'src/components.ts',
		from: `{ ...RESISTOR, standard: 'iec' }`,
		to: `{ ...RESISTOR, standard: 'ansi' }`,
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `european resistors draws R and resistor IEC`,
		file: 'src/components.ts',
		from: `definition === RESISTOR && styles.european ? IEC : definition`,
		to: `definition`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `european resistors draws only resistors IEC`,
		file: 'src/components.ts',
		from: `definition === RESISTOR && styles.european ? IEC : definition`,
		to: `styles.european ? IEC : definition`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `vR and variable resistor are kinds`,
		file: 'src/components.ts',
		from: `[['vR', 'variable resistor'], VARIABLE],`,
		to: ``,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `variable american resistor is a kind`,
		file: 'src/components.ts',
		from: `[['variable american resistor'], { ...VARIABLE }],`,
		to: ``,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `variable american resistor ignores the environment's style`,
		file: 'src/components.ts',
		from: `[['variable american resistor'], { ...VARIABLE }],`,
		to: `[['variable american resistor'], VARIABLE],`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `variable european resistor is a kind`,
		file: 'src/components.ts',
		from: `[['variable european resistor'], IEC_VARIABLE],`,
		to: ``,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `variable european resistor ignores the environment's style`,
		file: 'src/components.ts',
		from: `[['variable european resistor'], IEC_VARIABLE],`,
		to: `[['variable european resistor'], VARIABLE],`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the European variable resistor is IEC`,
		file: 'src/components.ts',
		from: `{ ...VARIABLE, standard: 'iec' }`,
		to: `{ ...VARIABLE }`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `european resistors draws vR and variable resistor IEC`,
		file: 'src/components.ts',
		from: `definition === VARIABLE && styles.european ? IEC_VARIABLE : `,
		to: ``,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a variable resistor stays variable`,
		file: 'src/components.ts',
		from: `def('resistor', 'R', 'amber', 'variable')`,
		to: `def('resistor', 'R', 'amber')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a variable capacitor stays variable`,
		file: 'src/components.ts',
		from: `def('capacitor', 'C', 'cyan', 'variable')`,
		to: `def('capacitor', 'C', 'cyan')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a polarized capacitor stays polarized`,
		file: 'src/components.ts',
		from: `def('capacitor', 'C', 'cyan', 'polarized')`,
		to: `def('capacitor', 'C', 'cyan')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a polarized capacitor's marked terminal is at the start of its path`,
		file: 'src/components.ts',
		from: `def('capacitor', 'C', 'cyan', 'polarized')`,
		to: `def('capacitor', 'C', 'cyan', 'polarized', 'out', 'in')`,
		tests: ['tests/conformance.test.ts']
	},
	{
		name: `the deprecated polar capacitor is refused`,
		file: 'src/components.ts',
		from: `[['eC', 'ecapacitor', 'elko', 'cC', 'curved capacitor'],`,
		to: `[['eC', 'ecapacitor', 'elko', 'cC', 'curved capacitor', 'pC', 'polar capacitor'],`,
		tests: ['tests/components.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: `a potentiometer is refused for its wiper`,
		file: 'src/components.ts',
		from: `[['vR', 'variable resistor'], VARIABLE],`,
		to: `[['vR', 'variable resistor', 'pR', 'potentiometer'], VARIABLE],`,
		tests: ['tests/components.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: `a generic impedance is no resistor`,
		file: 'src/components.ts',
		from: `[['european resistor'], IEC],`,
		to: `[['european resistor', 'generic'], IEC],`,
		tests: ['tests/components.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: `a definition's standard is its own, never the host's Object.prototype's`,
		file: 'src/components.ts',
		from: `variant, standard: undefined, enclosure`,
		to: `variant, enclosure`,
		tests: ['tests/host.test.ts']
	},
	{
		name: 'a definition\'s enclosure is its own, never the host\'s Object.prototype\'s',
		file: 'src/components.ts',
		from: ', standard: undefined, enclosure: undefined })',
		to: ', standard: undefined })',
		tests: ['tests/host.test.ts']
	},
	{
		name: `the environment's resistor style is read`,
		file: 'src/convert.ts',
		from: `european: last(resistors, 0) === 1`,
		to: `european: false`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the last resistor style wins`,
		file: 'src/convert.ts',
		from: `european: last(resistors, 0) === 1`,
		to: `european: keys.map(resistors).includes(1)`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `with no resistor style, R is American`,
		file: 'src/convert.ts',
		from: `european: last(resistors, 0) === 1`,
		to: `european: last(resistors, 1) === 1`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `american resistors is a style`,
		file: 'src/convert.ts',
		from: `const RESISTORS = ['american resistors', 'european resistors'];`,
		to: `const RESISTORS = ['', 'european resistors'];`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a resistor style takes no value`,
		file: 'src/convert.ts',
		from: `key.value === undefined ? RESISTORS.indexOf(key.name) : -1`,
		to: `RESISTORS.indexOf(key.name)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `[european] points to [european resistors, european inductors]`,
		file: 'src/convert.ts',
		from: `if (environment && key.name === 'european' && key.value === undefined) diagnostics.add(`,
		to: `if (false) diagnostics.add(`,
		tests: ['tests/components.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: `the pointer to the european styles is only on the environment`,
		file: 'src/convert.ts',
		from: `if (environment && key.name === 'european' && key.value === undefined) diagnostics.add(`,
		to: `if (key.name === 'european' && key.value === undefined) diagnostics.add(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `european inductor is a kind`,
		file: 'src/components.ts',
		from: `[['european inductor'], IEC_INDUCTOR],`,
		to: ``,
		tests: ['tests/components.test.ts']
	},
	{
		name: `american and cute inductors ignore the environment's style`,
		file: 'src/components.ts',
		from: `[['american inductor', 'cute inductor'], { ...INDUCTOR }],`,
		to: `[['american inductor', 'cute inductor'], INDUCTOR],`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `[european] with a value is refused as any other key`,
		file: 'src/convert.ts',
		from: `if (environment && key.name === 'european' && key.value === undefined) diagnostics.add(`,
		to: `if (environment && key.name === 'european') diagnostics.add(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the European inductor is IEC`,
		file: 'src/components.ts',
		from: `{ ...INDUCTOR, standard: 'iec' }`,
		to: `{ ...INDUCTOR, standard: 'ansi' }`,
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `european inductors draws L and inductor IEC`,
		file: 'src/components.ts',
		from: `definition === INDUCTOR && styles.europeanInductors ? IEC_INDUCTOR : definition`,
		to: `definition`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `european inductors draws only inductors IEC`,
		file: 'src/components.ts',
		from: `definition === INDUCTOR && styles.europeanInductors ? IEC_INDUCTOR : definition`,
		to: `styles.europeanInductors ? IEC_INDUCTOR : definition`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `the environment's inductor style is read`,
		file: 'src/convert.ts',
		from: `europeanInductors: last(inductors, 1) === 2`,
		to: `europeanInductors: false`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `the last inductor style wins`,
		file: 'src/convert.ts',
		from: `europeanInductors: last(inductors, 1) === 2`,
		to: `europeanInductors: keys.map(inductors).includes(2)`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `with no inductor style, L is cute`,
		file: 'src/convert.ts',
		from: `europeanInductors: last(inductors, 1) === 2`,
		to: `europeanInductors: last(inductors, 2) === 2`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `american and cute inductors are styles`,
		file: 'src/convert.ts',
		from: `const INDUCTORS = ['american inductors', 'cute inductors', 'european inductors'];`,
		to: `const INDUCTORS = ['', 'cute inductors', 'european inductors'];`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `cute inductors is a style`,
		file: 'src/convert.ts',
		from: `const INDUCTORS = ['american inductors', 'cute inductors', 'european inductors'];`,
		to: `const INDUCTORS = ['american inductors', '', 'european inductors'];`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `an inductor style takes no value`,
		file: 'src/convert.ts',
		from: `key.value === undefined ? INDUCTORS.indexOf(key.name) : -1`,
		to: `INDUCTORS.indexOf(key.name)`,
		tests: ['tests/components.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: `inductor styles are accepted on the environment`,
		file: 'src/convert.ts',
		from: `|| resistors(key) >= 0 || inductors(key) >= 0)) continue;`,
		to: `|| resistors(key) >= 0)) continue;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: "battery1 starts at its positive plate",
		file: "src/components.ts",
		from: "def('source', prefix, 'blue', variant, 'positive', 'negative', 'negative')",
		to: "def('source', prefix, 'blue', variant, 'negative', 'positive', 'negative')",
		tests: ['tests/components.test.ts', 'tests/graph.test.ts']
	},
	{
		name: "each kind keeps its colour",
		file: "src/components.ts",
		from: "def('inductor', 'L', 'purple')",
		to: "def('inductor', 'L', 'amber')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "a diode is rose",
		file: "src/components.ts",
		from: "def('diode', 'D', 'rose', '', 'anode', 'cathode', 'anode')",
		to: "def('diode', 'D', 'amber', '', 'anode', 'cathode', 'anode')",
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a diode starts at its anode",
		file: "src/components.ts",
		from: "def('diode', 'D', 'rose', '', 'anode', 'cathode', 'anode')",
		to: "def('diode', 'D', 'rose', '', 'cathode', 'anode', 'anode')",
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "core draws a diode from its anode",
		file: "src/components.ts",
		from: "def('diode', 'D', 'rose', '', 'anode', 'cathode', 'anode')",
		to: "def('diode', 'D', 'rose', '', 'anode', 'cathode', 'cathode')",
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
		from: `def('switch', 'S', 'emerald')`,
		to: `def('switch', 'S', 'amber')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch is numbered with S`,
		file: 'src/components.ts',
		from: `def('switch', 'S', 'emerald')`,
		to: `def('switch', 'R', 'emerald')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `a switch starts at in`,
		file: 'src/components.ts',
		from: `def('switch', 'S', 'emerald')`,
		to: `def('switch', 'S', 'emerald', '', 'out', 'in', 'in')`,
		tests: ['tests/components.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: `core draws a switch from in`,
		file: 'src/components.ts',
		from: `def('switch', 'S', 'emerald')`,
		to: `def('switch', 'S', 'emerald', '', 'in', 'out', 'out')`,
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
		name: `lamp is a lamp`,
		file: 'src/components.ts',
		from: `['lamp', 'bulb']`,
		to: `['bulb']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `bulb is a lamp`,
		file: 'src/components.ts',
		from: `['lamp', 'bulb']`,
		to: `['lamp']`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a lamp is a load`,
		file: 'src/components.ts',
		from: `def('load', 'E', 'amber', 'lamp')`,
		to: `def('lamp', 'E', 'amber', 'lamp')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `core draws a lamp as a lamp`,
		file: 'src/components.ts',
		from: `def('load', 'E', 'amber', 'lamp')`,
		to: `def('load', 'E', 'amber', '')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `fuse is a fuse`,
		file: 'src/components.ts',
		from: `[['fuse'], def(`,
		to: `[['afuse'], def(`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `core draws a fuse as a fuse`,
		file: 'src/components.ts',
		from: `def('protection', 'F', 'rose', 'fuse')`,
		to: `def('protection', 'F', 'rose', '')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an ammeter is a meter named P`,
		file: 'src/components.ts',
		from: `def('meter', 'P', 'slate', 'ammeter')`,
		to: `def('meter', 'A', 'slate', 'ammeter')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an ammeter draws A`,
		file: 'src/components.ts',
		from: `def('meter', 'P', 'slate', 'ammeter')`,
		to: `def('meter', 'P', 'slate', 'voltmeter')`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `t=A is an ammeter and t=V a voltmeter`,
		file: 'src/components.ts',
		from: `text === 'A' ? AMMETER : text === 'V' ? VOLTMETER`,
		to: `text === 'A' ? VOLTMETER : text === 'V' ? AMMETER`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `t is read on an rmeter only`,
		file: 'src/components.ts',
		from: `if (t !== undefined && definition !== RMETER)`,
		to: `if (false)`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a second t is refused`,
		file: 'src/components.ts',
		from: `&& t === undefined) t = key;`,
		to: `) t = key;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a bare t is refused`,
		file: 'src/components.ts',
		from: `key.name === 't' && key.value !== undefined`,
		to: `key.name === 't'`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an rmeter needs its t`,
		file: 'src/components.ts',
		from: `if (definition === RMETER) {`,
		to: `if (false) {`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `an rmeter without t is refused`,
		file: 'src/components.ts',
		from: `? VOLTMETER : undefined;`,
		to: `? VOLTMETER : AMMETER;`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `t is looked up in A and V only, not on Object.prototype`,
		file: 'src/components.ts',
		from: `definition = text === 'A' ? AMMETER : text === 'V' ? VOLTMETER : undefined;`,
		to: `definition = ({ A: AMMETER, V: VOLTMETER })[text ?? ''];`,
		tests: ['tests/components.test.ts', 'tests/host.test.ts']
	},
	{
		name: `open is no component under the limit`,
		file: 'src/parser.ts',
		from: `|| key.name === 'open')`,
		to: `)`,
		tests: ['tests/frontend.test.ts']
	},
	{
		name: `invert swaps a voltage source under RP as anywhere else (#47)`,
		file: 'src/components.ts',
		from: `variant.startsWith('voltage') && styles.flipVoltages)`,
		to: `variant.startsWith('voltage') && styles.flipVoltages && !(invert && styles.fixBatteries))`,
		tests: ['tests/properties.test.ts']
	},
	{
		name: `rmeter is a meter`,
		file: 'src/components.ts',
		from: `[['rmeter'], RMETER]`,
		to: `[['rmeterwa'], RMETER]`,
		tests: ['tests/components.test.ts']
	},
	{
		name: `a voltmeter draws V`,
		file: 'src/components.ts',
		from: `def('meter', 'P', 'slate', 'voltmeter')`,
		to: `def('meter', 'P', 'slate', 'ammeter')`,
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
		name: "{$...$} is math too",
		file: "src/labels.ts",
		from: "if (end >= 4 && tokens[0]!.value === '{'",
		to: "if (false",
		tests: ['tests/components.test.ts']
	},
	{
		name: "a lone $ is not math",
		file: "src/labels.ts",
		from: "let math = end - start > 1 &&",
		to: "let math =",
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
		name: "\\surd rewrites to \\sqrt in math only",
		file: "src/labels.ts",
		from: "else if (math && token.value === '\\\\surd') { out += '\\\\sqrt'; word = true; }",
		to: "else if (token.value === '\\\\surd') { out += '\\\\sqrt'; word = true; }",
		tests: ['tests/components.test.ts']
	},
	{
		name: "\\surd separates from a following letter",
		file: "src/labels.ts",
		from: "else if (math && token.value === '\\\\surd') { out += '\\\\sqrt'; word = true; }",
		to: "else if (math && token.value === '\\\\surd') { out += '\\\\sqrt'; word = false; }",
		tests: ['tests/components.test.ts']
	},
	{
		name: "\\: is a math spacing escape",
		file: "src/labels.ts",
		from: "',;: '.includes(token.value[1]!)",
		to: "',; '.includes(token.value[1]!)",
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
		name: "CRLF is one line end in a label",
		file: "src/labels.ts",
		from: "if (ch === 13 && source.charCodeAt(j + 1) === 10) j += 1;",
		to: "",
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
		name: "a blank ends a control word",
		file: "src/labels.ts",
		from: "if (space && !math) { word = false; out += ' '; }",
		to: "if (space && !math) { out += ' '; }",
		tests: ['tests/components.test.ts']
	},
	{
		name: "a wire that closes a cycle adds no link",
		file: "src/graph.ts",
		from: "if (join(from, to)) links.push(",
		to: "if (join(from, to) || true) links.push(",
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
		name: "the canvas limit is inclusive",
		file: "src/graph.ts",
		from: "if (maxX - minX + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound",
		to: "if (maxX - minX + 2 * MARGIN >= SCHEMATIC_LIMITS.maximumBound",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "the canvas has a height limit",
		file: "src/graph.ts",
		from: "|| maxY - minY + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound)",
		to: ")",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "the margin is part of the canvas",
		file: "src/graph.ts",
		from: "if (maxX - minX + 2 * MARGIN > SCHEMATIC_LIMITS.maximumBound",
		to: "if (maxX - minX > SCHEMATIC_LIMITS.maximumBound",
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
		name: "an overlap is found past a contained segment",
		file: "src/graph.ts",
		from: "if (item.high > high) high = item.high;",
		to: "high = item.high;",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "a reversed segment lies on the same line",
		file: "src/graph.ts",
		from: "if (dx < 0) { dx = -dx; dy = -dy; }",
		to: "",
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
		name: "a chain runs the way its earliest wire was drawn",
		file: "src/graph.ts",
		from: "if (earliestWire === undefined || edge.order < earliestWire.order)",
		to: "if (earliestWire === undefined)",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "a direct junction contact follows the part's direction",
		file: "src/graph.ts",
		from: "anchor.order < 0 ? other.start : true;",
		to: "true;",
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
		from: `segment.operation === '|-' ? { x: from.x, y: to.y }`,
		to: `segment.operation === '-|' ? { x: from.x, y: to.y }`,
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
		name: "math spacing commands are spaces",
		file: "src/labels.ts",
		from: "if (math && token.value.length === 2 && ',;: '.includes(token.value[1]!)) { out += ' '; word = false; }",
		to: "if (false) { out += ' '; word = false; }",
		tests: ['tests/components.test.ts']
	},
	{
		name: "a math space ends a control word",
		file: "src/labels.ts",
		from: "{ out += ' '; word = false; }",
		to: "{ out += ' '; }",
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
		name: "a control word is kept apart from the next letter",
		file: "src/labels.ts",
		from: "if (word && ascii) out += '{}';",
		to: "",
		tests: ['tests/components.test.ts']
	},
	{
		name: "only an ASCII letter continues a control word",
		file: "src/labels.ts",
		from: "if (word && ascii) out += '{}';",
		to: "if (word) out += '{}';",
		tests: ['tests/components.test.ts']
	},
	{
		name: `a refused second kind is not also a second label`,
		file: 'src/components.ts',
		from: "else {\n\t\t\t\tdefinition = found;",
		to: "{\n\t\t\t\tdefinition = found;",
		tests: ['tests/components.test.ts']
	},
	{
		name: 'a zero-length wire is no branch and no vertex',
		file: 'src/graph.ts',
		from: " && !(isWire(segment) && segment.from.x === segment.to.x && segment.from.y === segment.to.y);",
		to: ";",
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'a zero-length wire is only one with equal ends',
		file: 'src/graph.ts',
		from: "segment.from.x === segment.to.x && segment.from.y === segment.to.y);",
		to: "segment.from.x === segment.to.x);",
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
		name: 'an overlap hides its endpoints',
		file: 'src/graph.ts',
		from: 'let ambiguous = checkOverlaps(lines, diagnostics);',
		to: 'checkOverlaps(lines, diagnostics); let ambiguous = false;',
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'an endpoint inside a segment is ambiguous geometry',
		file: 'src/graph.ts',
		from: 'first : v.span); ambiguous = true;',
		to: 'first : v.span);',
		tests: ['tests/graph.test.ts']
	},
	{
		name: "an endpoint at the start of a segment is not inside it",
		file: "src/graph.ts",
		from: "if (group[mid]!.low < at)",
		to: "if (group[mid]!.low <= at)",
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
		from: `if (low > 0 && at < group[low - 1]!.high) found.push(group[low - 1]!.index);`,
		to: `if (low < group.length && at < group[low]!.high) found.push(group[low]!.index);`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'an endpoint is reported once',
		file: 'src/graph.ts',
		from: 'if (through(lines, v).some((index)',
		to: 'for (const _ of through(lines, v).filter((index)',
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'the direction budget is inclusive',
		file: 'src/graph.ts',
		from: 'if (directions.size === LIMITS.directions)',
		to: 'if (directions.size === LIMITS.directions + 1)',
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
		name: "a dropped cycle edge leaves no dead end",
		file: "src/graph.ts",
		from: "lastWire !== undefined && vertices[at]!.degree === 1 && !ambiguous && expected.has(find(at)))",
		to: "lastWire !== undefined && !ambiguous && expected.has(find(at)))",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "ambiguous geometry hides the stubs it leaves",
		file: "src/graph.ts",
		from: "vertices[at]!.degree === 1 && !ambiguous && expected.has(find(at)))",
		to: "vertices[at]!.degree === 1 && expected.has(find(at)))",
		tests: ['tests/graph.test.ts']
	},
	{
		name: "a net of wires alone reports no stubs",
		file: "src/graph.ts",
		from: "&& !ambiguous && expected.has(find(at)))",
		to: "&& !ambiguous)",
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'the directions ceiling ends the graph',
		file: 'src/graph.ts',
		from: "\tif (lines === undefined) return undefined;\n",
		to: '',
		tests: ['tests/graph.test.ts']
	},
	{
		name: `the directions ceiling is not ambiguous geometry`,
		file: 'src/graph.ts',
		from: `'draw the wires horizontally or vertically', span); return undefined; }`,
		to: `'draw the wires horizontally or vertically', span); return true; }`,
		tests: ['tests/graph.test.ts']
	},
	{
		name: 'large absolute offsets cannot round the midpoint up',
		file: 'src/emitter.ts',
		from: '(a.x - minX) + (b.x - minX)',
		to: 'a.x - minX + b.x - minX',
		tests: ['tests/emitter.test.ts']
	},
	{
		name: 'large vertical offsets cannot round the midpoint up',
		file: 'src/emitter.ts',
		from: '(maxY - a.y) + (maxY - b.y)',
		to: 'maxY - a.y + maxY - b.y',
		tests: ['tests/emitter.test.ts']
	},
	{
		name: 'overlap attribution uses local coordinates',
		file: 'src/verify.ts',
		from: "const origin = axis === 'x' ? circuit.bounds.minX : circuit.bounds.maxY;",
		to: 'const origin = 0;',
		tests: ['tests/oracle.test.ts']
	},
	{
		name: "a half-unit midpoint is floored across",
		file: "src/emitter.ts",
		from: "const x = Math.floor(((a.x - minX) + (b.x - minX)) / 2) + MARGIN;",
		to: "const x = Math.ceil(((a.x - minX) + (b.x - minX)) / 2) + MARGIN;",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a half-unit midpoint is floored down the page",
		file: "src/emitter.ts",
		from: "const y = Math.floor(((maxY - a.y) + (maxY - b.y)) / 2) + MARGIN;",
		to: "const y = Math.ceil(((maxY - a.y) + (maxY - b.y)) / 2) + MARGIN;",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "the midpoint is floored after the y flip, not before",
		file: "src/emitter.ts",
		from: "const y = Math.floor(((maxY - a.y) + (maxY - b.y)) / 2) + MARGIN;",
		to: "const y = maxY - Math.floor((a.y + b.y) / 2) + MARGIN;",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a part is measured from the left edge of the drawing",
		file: "src/emitter.ts",
		from: "const x = Math.floor(((a.x - minX) + (b.x - minX)) / 2) + MARGIN;",
		to: "const x = Math.floor((a.x + b.x) / 2) + MARGIN;",
		tests: ['tests/emitter.test.ts']
	},
	{
		name: "a part is 80 units inside the canvas",
		file: "src/emitter.ts",
		from: "const x = Math.floor(((a.x - minX) + (b.x - minX)) / 2) + MARGIN;",
		to: "const x = Math.floor(((a.x - minX) + (b.x - minX)) / 2);",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a part is 80 units below the top of the canvas",
		file: "src/emitter.ts",
		from: "const y = Math.floor(((maxY - a.y) + (maxY - b.y)) / 2) + MARGIN;",
		to: "const y = Math.floor(((maxY - a.y) + (maxY - b.y)) / 2);",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a part that starts at its other port is turned round",
		file: "src/emitter.ts",
		from: "const orientation = DIRS[part.first === canonical ? dir : dir ^ 2]!;",
		to: "const orientation = DIRS[dir]!;",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'a part drawn leftward points left',
		file: 'src/emitter.ts',
		from: "=> dx < 0 ? 2 :",
		to: "=> dx < 0 ? 0 :",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'a part drawn rightward points right',
		file: 'src/emitter.ts',
		from: 'dy > 0 ? 3 : 0;',
		to: 'dy > 0 ? 3 : 2;',
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'a part drawn toward smaller y points down the page',
		file: 'src/emitter.ts',
		from: 'dy < 0 ? 1 : dy > 0 ? 3 :',
		to: 'dy < 0 ? 3 : dy > 0 ? 1 :',
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "the default orientation is not written",
		file: "src/emitter.ts",
		from: "if (orientation !== 'right') opts.push(`orientation=${orientation}`);",
		to: "opts.push(`orientation=${orientation}`);",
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
		name: "an IEC resistor says its standard",
		file: "src/emitter.ts",
		from: "if (standard !== undefined) opts.push(`standard=${standard}`);",
		to: "",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a battery says its type",
		file: "src/emitter.ts",
		from: "if (variant !== '') opts.push(`type=${variant}`);",
		to: "",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a part with no option has no brackets",
		file: "src/emitter.ts",
		from: "opts.length === 0 ? '' : ` [${opts.join(' ')}]`",
		to: "` [${opts.join(' ')}]`",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a junction is measured from the left edge of the drawing",
		file: "src/emitter.ts",
		from: "vertex.x - minX + MARGIN",
		to: "vertex.x + MARGIN",
		tests: ['tests/emitter.test.ts']
	},
	{
		name: "a junction is flipped with the drawing",
		file: "src/emitter.ts",
		from: "maxY - vertex.y + MARGIN",
		to: "vertex.y + MARGIN",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a junction is 80 units from the left edge of the canvas",
		file: "src/emitter.ts",
		from: "vertex.x - minX + MARGIN",
		to: "vertex.x - minX",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a junction is 80 units below the top of the canvas",
		file: "src/emitter.ts",
		from: "maxY - vertex.y + MARGIN",
		to: "maxY - vertex.y",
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
		name: "the fence leaves the sheet for core to measure",
		file: "src/emitter.ts",
		from: "labels === 'both' ? { bounds: 'auto', title } : { bounds: 'auto', title, labels }",
		to: "labels === 'both' ? { title } : { title, labels }",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "the fence carries the title",
		file: "src/emitter.ts",
		from: "labels === 'both' ? { bounds: 'auto', title } : { bounds: 'auto', title, labels }",
		to: "{ bounds: 'auto', title: 'Converted CircuiTikZ circuit' }",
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
		name: "the oracle compares the nets core builds with the ones the TeX describes",
		file: "src/verify.ts",
		from: "problem = same(circuit.expected, actual) ? undefined : connectivityDifference(circuit.expected, actual);",
		to: "problem = undefined;",
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: "core is asked to compile a document once",
		file: "src/verify.ts",
		from: "const actual = connectivityOf(buildNetlist(compiled.document));",
		to: "compileSchematic(output.source, output.fence); const actual = connectivityOf(buildNetlist(compiled.document));",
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
		from: 'refusal.line === undefined ? 0 : `Line ${refusal.line}: `.length',
		to: '0',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a refusal may come with no line',
		file: 'src/verify.ts',
		from: 'refusal.line === undefined ? 0 : `Line',
		to: '`Line',
		tests: ['tests/oracle.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a line written in the words of an error is not the line it has',
		file: 'src/verify.ts',
		from: 'refusal?.message.slice(refusal.line === undefined ? 0 : `Line ${refusal.line}: `.length)',
		to: 'refusal?.message.replace(/^Line \\d+: /, \'\')',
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
		from: 'if (!failed(found)) return { ok: true, ...output',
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
		from: "(['x', 'y'] as const).every(",
		to: "(['y'] as const).every(",
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'an overlap of two parts the TeX draws apart down is a bug',
		file: 'src/verify.ts',
		from: "(['x', 'y'] as const)",
		to: "(['x'] as const)",
		tests: ['tests/oracle.test.ts']
	},
	{
		name: 'two parts just as far apart as they are long do not overlap',
		file: 'src/verify.ts',
		from: '< length(first) + length(second)',
		to: '<= length(first) + length(second)',
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'only a gate is longer than 0.84 units',
		file: 'src/verify.ts',
		from: "=== 'U' ? 96 : 84;",
		to: "=== 'U' ? 96 : 85;",
		tests: ['tests/oracle.test.ts', 'tests/oracle-internal.test.ts']
	},
	{
		name: 'a part is where its midpoint is, not where it starts',
		file: 'src/verify.ts',
		from: '+ (to[axis] - origin)',
		to: '+ (from[axis] - origin)',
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
		name: 'a node name before the options is refused, at its (',
		file: 'src/parser.ts',
		from: "\t\tif (at('(')) return refuse('Node name', tok());\n",
		to: '',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a name after the options of a ground is refused, at its (',
		file: 'src/parser.ts',
		from: "\t\tif (at('(') && row!.part.kind === 'ground') return refuse('Node name', tok());\n",
		to: '',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a node with no options has no shape',
		file: 'src/parser.ts',
		from: 'if (keys.length === 0 || !statement',
		to: 'if (!statement',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a second shape is an option too many',
		file: 'src/parser.ts',
		from: 'if (key === shape) continue;',
		to: 'if (key === shape || Object.hasOwn(NODES, key.name)) continue;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "only the table's own names are shapes, not names every object inherits",
		file: 'src/parser.ts',
		from: 'Object.hasOwn(NODES, key.name)),',
		to: 'key.name in NODES),',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a node remembers its shape',
		file: 'src/parser.ts',
		from: 'shape: shape!.name, name:',
		to: "shape: 'ground', name:",
		tests: ['tests/frontend.test.ts', 'tests/emitter.test.ts']
	},
	{
		name: 'the shape reaches the converter',
		file: 'src/coordinates.ts',
		from: "from: at, to: at, operation: 'node', keys: [], span, shape, text });",
		to: "from: at, to: at, operation: 'node', keys: [], span, shape: 'ground', text });",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'any other option of a node is refused',
		file: 'src/parser.ts',
		from: 'if (values === undefined || key.value === undefined) return refuse(`Node option ${key.name}`, key.span);',
		to: 'if (values === undefined || key.value === undefined) continue;',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a shape takes no value',
		file: 'src/parser.ts',
		from: 'key.value === undefined && Object.hasOwn(NODES',
		to: 'Object.hasOwn(NODES',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a blank line between the braces is a syntax error',
		file: 'src/parser.ts',
		from: "!at('}') && !at('\\\\par') && !boundary()",
		to: "!at('}') && !boundary()",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a node placed with at after its options is refused at node',
		file: 'src/parser.ts',
		from: "keys.length === 0 || !statement && at('at')",
		to: 'keys.length === 0',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a ground counts against the components ceiling',
		file: 'src/parser.ts',
		from: ' && !countComponent(start)) return undefined;',
		to: ' && false) return undefined;',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "a path reads node[ground]{}",
		file: "src/parser.ts",
		from: "if (at('node')) {",
		to: "if (false) {",
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a node with no shape is named as it is written',
		file: 'src/parser.ts',
		from: 'return refuse(start.value, start);',
		to: "return refuse('node', start);",
		tests: ['tests/nodes.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'the node message shows both forms and the shapes',
		file: 'src/diagnostics.ts',
		from: "write node[SHAPE]{} right after a point of a \\\\draw path, or \\\\node[SHAPE] at (x,y) {}, where SHAPE is ${oneOf(shapes)}.",
		to: 'use the documented CircuiTikZ subset instead.',
		tests: ['tests/frontend.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a ground is at the current point',
		file: 'src/coordinates.ts',
		from: 'if (at !== undefined) segments.push',
		to: 'if (false) segments.push',
		tests: ['tests/frontend.test.ts', 'tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: 'the vertex a ground makes is named by its point',
		file: 'src/coordinates.ts',
		from: '{ fromSpan: atSpan, toSpan: atSpan, from: at',
		to: '{ fromSpan: span, toSpan: span, from: at',
		tests: ['tests/frontend.test.ts']
	},
	{
		name: 'a node is the part of its row',
		file: 'src/convert.ts',
		from: 'row = shape === undefined ? undefined',
		to: 'row = shape === undefined || true ? undefined',
		tests: ['tests/graph.test.ts', 'tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is one edge end at its point",
		file: 'src/graph.ts',
		from: "if (spec?.kind === 'ground' || spec?.kind === 'testpoint') ends.pop();",
		to: "if (spec?.kind === 'testpoint') ends.pop();",
		tests: ['tests/graph.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "an open circle is one edge end at its point",
		file: 'src/graph.ts',
		from: "if (spec?.kind === 'ground' || spec?.kind === 'testpoint') ends.pop();",
		to: "if (spec?.kind === 'ground') ends.pop();",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a ground is no component segment to measure',
		file: 'src/graph.ts',
		from: "!['wire', 'ground', 'testpoint']",
		to: "!['wire', 'testpoint']",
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
		name: "ground is core's earth ground",
		file: "src/components.ts",
		from: "ground: groundOf('earth')",
		to: "ground: groundOf('signal')",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "sground is core's signal ground",
		file: "src/components.ts",
		from: "sground: groundOf('signal')",
		to: "sground: groundOf('earth')",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "cground is core's chassis ground",
		file: "src/components.ts",
		from: "cground: groundOf('chassis')",
		to: "cground: groundOf('earth')",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground draws the style of its shape",
		file: 'src/emitter.ts',
		from: "[style=${variant} label-pos=right]`",
		to: "[style=earth label-pos=right]`",
		tests: ['tests/emitter.test.ts', 'tests/conformance.test.ts']
	},
	{
		name: "a ground is drawn slate",
		file: "src/components.ts",
		from: "def('ground', 'G', 'slate', style, 'in', 'in', 'in')",
		to: "def('ground', 'G', 'amber', style, 'in', 'in', 'in')",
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
		from: "[style=${variant} label-pos=right]`",
		to: "[style=${variant}]`",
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
	},
	{
		name: "l_, a and a_ place labels on the clockwise side",
		file: "src/components.ts",
		from: "l_: 'cw', a: 'cw', 'a^': 'ccw', a_: 'cw'",
		to: "l_: 'ccw', a: 'ccw', 'a^': 'ccw', a_: 'ccw'",
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts']
	},
	{
		name: "l leaves label-pos unset",
		file: "src/components.ts",
		from: "l: null, 'l^': 'ccw'",
		to: "l: 'ccw', 'l^': 'ccw'",
		tests: ['tests/components.test.ts', 'tests/emitter.test.ts']
	},
	{
		name: "ccw and cw emit opposite label-pos sides",
		file: "src/emitter.ts",
		from: "SIDES[labelSide === 'ccw' ? dir : dir ^ 2]!",
		to: "SIDES[labelSide === 'ccw' ? dir ^ 2 : dir]!",
		tests: ['tests/emitter.test.ts', 'tests/oracle.test.ts']
	},
	{
		name: "label-pos uses raw draw direction independent of invert",
		file: "src/emitter.ts",
		from: "if (labelSide !== undefined) opts.push(`label-pos=${SIDES[labelSide === 'ccw' ? dir : dir ^ 2]!}`);",
		to: "if (labelSide !== undefined) opts.push(`label-pos=${SIDES[part.first === canonical ? dir : dir ^ 2]!}`);",
		tests: ['tests/emitter.test.ts']
	},
	{
		name: "labels option is validated against the four core modes",
		file: "src/options.ts",
		from: "if (typeof v !== 'string' || !LABEL_MODES.has(v))",
		to: "if (false)",
		tests: ['tests/frontend.test.ts']
	},
	{
		name: "fence.labels is omitted for default both and emitted otherwise",
		file: "src/emitter.ts",
		from: "labels === 'both' ? { bounds: 'auto', title } : { bounds: 'auto', title, labels }",
		to: "{ bounds: 'auto', title }",
		tests: ['tests/emitter.test.ts', 'tests/oracle.test.ts']
	},
	{
		name: "convertCircuitikz forwards the labels option to emit",
		file: "src/convert.ts",
		from: "emit(circuit, settings.title, settings.labels)",
		to: "emit(circuit, settings.title)",
		tests: ['tests/oracle.test.ts']
	},
	{
		name: "oracle opts into core non-SVG compilation",
		file: "src/verify.ts",
		from: "const NON_SVG = { render: false } as const;",
		to: "const NON_SVG = {} as const;",
		tests: ['tests/oracle-internal.test.ts']
	},
	{
		name: "same detects differing net lengths before skipping connectivityDifference",
		file: "src/verify.ts",
		from: "a.length === b.length && a.every((net, i) => net.length === b[i]!.length && net.every((t, j) => t === b[i]![j]))",
		to: "a.length === b.length && a.every((net, i) => net.every((t, j) => t === b[i]![j]))",
		tests: ['tests/oracle.test.ts']
	},
	{
		name: "with no voltage dir, V is not turned, as after noold",
		file: 'src/convert.ts',
		from: "const voltage = last(direction, 3);",
		to: "const voltage = last(direction, 2);",
		tests: ['tests/components.test.ts']
	},
	{
		name: "old and RP turn V and sV",
		file: 'src/convert.ts',
		from: "flipVoltages: voltage % 2 === 0",
		to: "flipVoltages: voltage % 2 === 1",
		tests: ['tests/components.test.ts']
	},
	{
		name: "old turns V and sV",
		file: 'src/convert.ts',
		from: "flipVoltages: voltage % 2 === 0",
		to: "flipVoltages: voltage === 0",
		tests: ['tests/components.test.ts']
	},
	{
		name: "EF does not turn V and sV",
		file: 'src/convert.ts',
		from: "flipVoltages: voltage % 2 === 0",
		to: "flipVoltages: voltage < 2",
		tests: ['tests/components.test.ts']
	},
	{
		name: "voltage dir never turns I and sI",
		file: 'src/components.ts',
		from: "variant.startsWith('voltage') && styles.flipVoltages",
		to: "kind === 'source' && styles.flipVoltages",
		tests: ['tests/components.test.ts']
	},
	{
		name: "voltage dir turns V and sV",
		file: 'src/components.ts',
		from: "variant.startsWith('voltage') && styles.flipVoltages",
		to: "false",
		tests: ['tests/components.test.ts']
	},
	{
		name: "core draws a source from its negative port",
		file: 'src/components.ts',
		from: "def('source', prefix, 'blue', variant, 'positive', 'negative', 'negative')",
		to: "def('source', prefix, 'blue', variant, 'positive', 'negative', 'positive')",
		tests: ['tests/components.test.ts', 'tests/graph.test.ts']
	},
	{
		name: "V is a DC voltage source with designator V",
		file: 'src/components.ts',
		from: "source('V', 'voltage-dc')",
		to: "source('I', 'voltage-dc')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "V is DC",
		file: 'src/components.ts',
		from: "source('V', 'voltage-dc')",
		to: "source('V', 'voltage-ac')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "sV is AC",
		file: 'src/components.ts',
		from: "source('V', 'voltage-ac')",
		to: "source('V', 'voltage-dc')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "I is a DC current source with designator I",
		file: 'src/components.ts',
		from: "source('I', 'current-dc')",
		to: "source('V', 'current-dc')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "I is DC",
		file: 'src/components.ts',
		from: "source('I', 'current-dc')",
		to: "source('I', 'current-ac')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "sI is AC",
		file: 'src/components.ts',
		from: "source('I', 'current-ac')",
		to: "source('I', 'current-dc')",
		tests: ['tests/components.test.ts']
	},
	{
		name: "sV is a sinusoidal voltage source",
		file: 'src/components.ts',
		from: "[['sV', 'vsourcesin',",
		to: "[['vsourcesin',",
		tests: ['tests/components.test.ts']
	},
	{
		name: "european current source is I",
		file: 'src/components.ts',
		from: "'current source', 'european current source']",
		to: "'current source']",
		tests: ['tests/components.test.ts']
	},
	{
		name: "source shorthand has its own quantity",
		file: 'src/components.ts',
		from: "found.prefix === 'I' ? 'i' : 'v'",
		to: "'v'",
		tests: ['tests/references.test.ts']
	},
	{
		name: "only one mark of each quantity",
		file: 'src/components.ts',
		from: "prior.current === current || marks!.length === 2",
		to: "prior.current === current",
		tests: ['tests/references.test.ts']
	},
	{
		name: "old and RP read a voltage as a rise",
		file: 'src/components.ts',
		from: "backward !== rise",
		to: "backward",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a source reads the preceding reference direction",
		file: 'src/components.ts',
		from: "!prior?.backward",
		to: "true",
		tests: ['tests/references.test.ts']
	},
	{
		name: "RP reads current source voltage forward",
		file: 'src/components.ts',
		from: "currentSource && styles.fixBatteries",
		to: "false",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a side before the direction puts the arrow on the far lead",
		file: 'src/components.ts',
		from: "'<>'.includes(key[1]!)",
		to: "true",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a direction without a side uses the correct current lead",
		file: 'src/components.ts',
		from: "key === 'i<'",
		to: "false",
		tests: ['tests/references.test.ts']
	},
	{
		name: "only currents take the direction before the side",
		file: 'src/components.ts',
		from: "|i[<>][_^]",
		to: "|[vi][<>][_^]",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "a voltage cannot measure a short",
		file: 'src/components.ts',
		from: "current ? 'open' : 'wire'",
		to: "'open'",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "bound references before emission",
		file: 'src/convert.ts',
		from: "++referenceCount > SCHEMATIC_LIMITS.maxAnnotations",
		to: "++referenceCount >= SCHEMATIC_LIMITS.maxAnnotations",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a measured open survives until terminal resolution",
		file: 'src/convert.ts',
		from: "spec?.kind !== 'open' || spec.marks",
		to: "spec?.kind !== 'open'",
		tests: ['tests/references.test.ts']
	},
	{
		name: "an open between two parts has no unique terminal at a shared end",
		file: 'src/graph.ts',
		from: "edges.length === 1",
		to: "edges.length >= 1",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "a short follows its original path",
		file: 'src/graph.ts',
		from: "targets.set(wire, earliestForward ?",
		to: "targets.set(wire, !earliestForward ?",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a chain of wires cannot name one short",
		file: 'src/graph.ts',
		from: "targets && earliestWire && !multiple",
		to: "targets && earliestWire",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "a short cut at a dot has no single target",
		file: 'src/graph.ts',
		from: "const open = path.spec!.kind === 'open';",
		to: "const open = path.spec!.kind === 'open'; if (!open && !target) continue;",
		tests: ['tests/references.test.ts']
	},
	{
		name: "a reference keeps the side of the raw path",
		file: 'src/emitter.ts',
		from: "SIDES[below ? dir ^ 2 : dir]",
		to: "SIDES[dir]",
		tests: ['tests/references.test.ts']
	},
	{
		name: "the lead position follows the current arrow",
		file: 'src/emitter.ts',
		from: "before !== reverse",
		to: "before",
		tests: ['tests/references.test.ts']
	},
	{
		name: "measurements use the actual first terminal",
		file: 'src/graph.ts',
		from: "[start!, end!]);",
		to: "[end!, start!]);",
		tests: ['tests/references.test.ts']
	},
	{
		name: "competing measurements identify the second option",
		file: 'src/verify.ts',
		from: "circuit.measurements[index]!.mark.span",
		to: "circuit.measurements[0]!.mark.span",
		tests: ['tests/rejections.test.ts']
	},
	{
		name: "benchmark: one case in five is held out",
		file: 'scripts/benchmark.mjs',
		from: "% 5 === 0 ? 'holdout'",
		to: "% 4 === 0 ? 'holdout'",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the split ignores trailing blanks",
		file: 'scripts/benchmark.mjs',
		from: ".map((line) => line.trimEnd())",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the split reads 32 bits of the hash",
		file: 'scripts/benchmark.mjs',
		from: ".digest('hex').slice(0, 8)",
		to: ".digest('hex').slice(0, 7)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the interval is the 95% one",
		file: 'scripts/benchmark.mjs',
		from: "const z = 1.96,",
		to: "const z = 2,",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: no interval with nothing to count",
		file: 'scripts/benchmark.mjs',
		from: "if (total === 0) return null;",
		to: "if (total === 0) return [0, 0];",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a meter is polar",
		file: 'scripts/benchmark.mjs',
		from: "['source', 'diode', 'meter'].includes(d.kind)",
		to: "['source', 'diode'].includes(d.kind)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a control takes invert off a part that has it",
		file: 'scripts/benchmark.mjs',
		from: "items.includes('invert') ? items.filter((item) => item !== 'invert') : [...items, 'invert']",
		to: "[...items, 'invert']",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case without nets is unreviewed",
		file: 'scripts/benchmark.mjs',
		from: "status: 'unreviewed' }, errors };",
		to: "status: 'pass' }, errors };",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a wrong connection is a mismatch",
		file: 'scripts/benchmark.mjs',
		from: "if (difference !== undefined) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a control that keeps the nets has passed",
		file: 'scripts/benchmark.mjs',
		from: "=== undefined ? 'passed' : 'caught'",
		to: "=== undefined ? 'caught' : 'caught'",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the eXe family is not in the headline",
		file: 'scripts/benchmark.mjs',
		from: "const HEADLINE = ['passive', 'source', 'analog', 'digital'];",
		to: "const HEADLINE = ['passive', 'source', 'analog', 'digital', 'exe'];",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case sits in its family's folder",
		file: 'scripts/benchmark.mjs',
		from: "if (family !== meta.family) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: every field is required",
		file: 'scripts/benchmark.mjs',
		from: "const missing = FIELDS.find(",
		to: "const missing = [].find(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the split is the hash's",
		file: 'scripts/benchmark.mjs',
		from: "if (meta.split !== splitOf(input)) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case that converts needs nets",
		file: 'scripts/benchmark.mjs',
		from: "if (row.status === 'unreviewed') problems.push(",
		to: "if (false) problems.push(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a control that passes fails the run",
		file: 'scripts/benchmark.mjs',
		from: "if (row.control === 'passed') problems.push(",
		to: "if (false) problems.push(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a near copy fails the run",
		file: 'scripts/benchmark.mjs',
		from: "if (seen.has(key)) problems.push",
		to: "if (false) problems.push",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "support: an option list is read as TeX joins it",
		file: 'scripts/support.mjs',
		from: 'itemsOf(textOf(scan(tex.slice(start, end).trimStart(), new Diagnostics(false))))',
		to: 'itemsOf(text.slice(start, end))',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "support: a list may start on a new line",
		file: 'scripts/support.mjs',
		from: 'tex.slice(start, end).trimStart()',
		to: 'tex.slice(start, end)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a shape may stand in braces",
		file: 'scripts/benchmark.mjs',
		from: ".replace(/^[{ ]+|[} ]+$/g, '')",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: every pair of braces around a shape goes",
		file: 'scripts/benchmark.mjs',
		from: "/^[{ ]+|[} ]+$/g",
		to: "/^ *[{]? *| *[}]? *$/g",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: blanks may stand between a shape and its braces",
		file: 'scripts/benchmark.mjs',
		from: "/^[{ ]+|[} ]+$/g",
		to: "/^[{]+|[}]+$/g",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the brace after a shape goes too",
		file: 'scripts/benchmark.mjs',
		from: "/^[{ ]+|[} ]+$/g",
		to: "/^[{ ]+|[} ]+$/",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a node may name its shape by the shape key",
		file: 'scripts/benchmark.mjs',
		from: "scope === 'node' && keyOf(item) === 'shape' ?",
		to: "false ?",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: only a node has a shape key",
		file: 'scripts/benchmark.mjs',
		from: "scope === 'node' && keyOf(item) === 'shape'",
		to: "keyOf(item) === 'shape'",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a copy without nets may differ in comments",
		file: 'scripts/benchmark.mjs',
		from: "blankComments(tex).replace(",
		to: "tex.replace(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a copy without nets may differ in blanks",
		file: 'scripts/benchmark.mjs',
		from: ".replace(/\\s+/g, '');",
		to: ";",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an excluded case is in no denominator",
		file: 'scripts/benchmark.mjs',
		from: "const counted = rows.filter((row) => row.status !== 'excluded');",
		to: "const counted = rows;",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a holdout failure is no blocker",
		file: 'scripts/benchmark.mjs',
		from: "if (row.split === 'dev') for (const message",
		to: "for (const message",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an unmapped case that converts still counts as a failure",
		file: 'scripts/benchmark.mjs',
		from: "const counted = rows.filter((row) => row.status !== 'excluded');",
		to: "const counted = rows.filter((row) => row.status !== 'excluded' && row.status !== 'unreviewed');",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: blockers are sorted by count",
		file: 'scripts/benchmark.mjs',
		from: "b.count - a.count || compare(a[field], b[field])",
		to: "compare(a[field], b[field])",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a stale baseline fails the check",
		file: 'scripts/benchmark.mjs',
		from: "const fresh = json ===",
		to: "const fresh = true || json ===",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "option lists: a comment is blanked, so what follows keeps its place",
		file: 'scripts/support.mjs',
		from: "before + slashes + ' '.repeat(comment.length)",
		to: "before + slashes",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "option lists: \\% is a percent sign, not a comment",
		file: 'scripts/support.mjs',
		from: "/(^|[^\\\\])((?:\\\\\\\\)*)(%.*)$/gm",
		to: "/(^|[^])((?:\\\\\\\\)*)(%.*)$/gm",
		tests: ['tests/support-matrix.test.mjs', 'tests/benchmark.test.mjs']
	},
	{
		name: "option lists: a % after a line break is a comment",
		file: 'scripts/support.mjs',
		from: "((?:\\\\\\\\)*)(%.*)",
		to: "()(%.*)",
		tests: ['tests/support-matrix.test.mjs', 'tests/benchmark.test.mjs']
	},
	{
		name: "option lists: \\to is an arrow",
		file: 'scripts/support.mjs',
		from: "(?<!\\\\)\\bto(?=",
		to: "\\bto(?=",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "option lists: to [ with a space is a list too",
		file: 'scripts/support.mjs',
		from: "\\bto(?=\\s*\\[)",
		to: "\\bto(?=\\[)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "option lists: a node's list may follow its at (...)",
		file: 'scripts/support.mjs',
		from: "/\\s*(?:at\\s*)?([[(])/y",
		to: "/\\s*([[(])/y",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "option lists: a node's list may follow its name",
		file: 'scripts/support.mjs',
		from: "/\\s*(?:at\\s*)?([[(])/y",
		to: "/\\s*(?:at\\s*)?(\\[)/y",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "option lists: a node's name is no list",
		file: 'scripts/support.mjs',
		from: "if (next[1] === '[') lists.push(",
		to: "lists.push(",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "option lists: a list after a coordinate is the path's",
		file: 'scripts/support.mjs',
		from: "if (match[0] === 'to') break;",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "option lists: an option list's text is skipped",
		file: 'scripts/support.mjs',
		from: "open.lastIndex = word.lastIndex = end + 1;",
		to: "open.lastIndex = end + 1;",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "benchmark: a part's name is not always its first key",
		file: 'scripts/benchmark.mjs',
		from: "items.map((item) => nameOf(scope, item)).find((key) => Object.hasOwn(inventory[scope], key) || unmapped.includes(key))",
		to: "items.map((item) => nameOf(scope, item))[0]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a part is any name of the inventory",
		file: 'scripts/benchmark.mjs',
		from: "Object.hasOwn(inventory[scope], key) || unmapped.includes(key)",
		to: "unmapped.includes(key) || KNOWN.has(`${scope}[${key}]`)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a part may be a name only its case lists",
		file: 'scripts/benchmark.mjs',
		from: "Object.hasOwn(inventory[scope], key) || unmapped.includes(key)",
		to: "Object.hasOwn(inventory[scope], key)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a key of Object.prototype is no part",
		file: 'scripts/benchmark.mjs',
		from: "Object.hasOwn(inventory[scope], key)",
		to: "key in inventory[scope]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a wire written as to[short] is no part",
		file: 'scripts/benchmark.mjs',
		from: "new Set(['to[short]', ",
		to: "new Set([",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an open is no part",
		file: 'scripts/benchmark.mjs',
		from: "'to[open]', ",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a dot is no part",
		file: 'scripts/benchmark.mjs',
		from: "['circ', 'ocirc',",
		to: "['ocirc',",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an open pole is no part",
		file: 'scripts/benchmark.mjs',
		from: "'ocirc', ",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a joint is no part",
		file: 'scripts/benchmark.mjs',
		from: ", 'rectjoinfill']",
		to: "]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: every polar part is a control",
		file: 'scripts/benchmark.mjs',
		from: "[...new Set([...polar, ...labelled]",
		to: "[...new Set([...polar.slice(0, 1), ...labelled]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a value on the name moves to l=",
		file: 'scripts/benchmark.mjs',
		from: "[...new Set([...polar, ...labelled]",
		to: "[...new Set([...polar]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a control as written comes before one with l=",
		file: 'scripts/benchmark.mjs',
		from: "[...new Set([...polar, ...labelled]",
		to: "[...new Set([...labelled, ...polar]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: only a value on the name moves",
		file: 'scripts/benchmark.mjs',
		from: "POLAR.has(keyOf(item)) && item.includes('=') ?",
		to: "POLAR.has(keyOf(item)) ?",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a refused control gives way to the next",
		file: 'scripts/benchmark.mjs',
		from: "if (turned.ok) break;",
		to: "break;",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the first control the converter accepts decides",
		file: 'scripts/benchmark.mjs',
		from: "if (turned.ok) break;",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a refused control is not a caught one",
		file: 'scripts/benchmark.mjs',
		from: "pass.control = !turned.ok ? 'refused'",
		to: "pass.control = !turned.ok ? 'caught'",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a blank field is a missing one",
		file: 'scripts/benchmark.mjs',
		from: "value.trim().length > 0",
		to: "value.length > 0",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: connectivity left out is no null",
		file: 'scripts/benchmark.mjs',
		from: "if (connectivity !== null && !isNets(connectivity)) return",
		to: "if (connectivity !== null && connectivity !== undefined && !isNets(connectivity)) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case needs one net",
		file: 'scripts/benchmark.mjs',
		from: "nets.length > 0 && nets.every(",
		to: "nets.every(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a net needs one terminal",
		file: 'scripts/benchmark.mjs',
		from: "Array.isArray(net) && net.length > 0",
		to: "Array.isArray(net)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a net is a list",
		file: 'scripts/benchmark.mjs',
		from: "Array.isArray(net) && net.length > 0",
		to: "net.length > 0",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a terminal names its part and its port",
		file: 'scripts/benchmark.mjs',
		from: "/^[^\\s.]+\\.[^\\s.]+$/.test(terminal)",
		to: "/./.test(terminal)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: no terminal is on two nets",
		file: 'scripts/benchmark.mjs',
		from: " && new Set(nets.flat()).size === nets.flat().length",
		to: "",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an empty unmapped lists nothing",
		file: 'scripts/benchmark.mjs',
		from: "unmapped.length > 0 && unmapped.every(isText)",
		to: "unmapped.every(isText)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: unmapped lists names",
		file: 'scripts/benchmark.mjs',
		from: "unmapped.length > 0 && unmapped.every(isText)",
		to: "unmapped.length > 0",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an exclusion gives its reason",
		file: 'scripts/benchmark.mjs',
		from: "if (excluded !== undefined && !isText(excluded)) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case without nets says why",
		file: 'scripts/benchmark.mjs',
		from: "if (given.length === 0) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case has nets, unmapped or excluded, never two",
		file: 'scripts/benchmark.mjs',
		from: "if (given.length > 1) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: unmapped lists only what the circuit draws",
		file: 'scripts/benchmark.mjs',
		from: "if (absent !== undefined) return",
		to: "if (false) return",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: unmapped lists no part the converter maps",
		file: 'scripts/benchmark.mjs',
		from: "else if (stale !== undefined)",
		to: "else if (false)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a name mapped as to[...] can be unmapped as node[...]",
		file: 'scripts/benchmark.mjs',
		from: "=> KNOWN.has(`${scope}[${name}]`) && (inventory[scope][name].with?",
		to: "=> KNOWN.has(`to[${name}]`) && (inventory.to[name].with?",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a name mapped with an option alone is unmapped without it",
		file: 'scripts/benchmark.mjs',
		from: "(inventory[scope][name].with?.some((option) => items.includes(option)) ?? true)",
		to: "true",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a name stays in unmapped while one of its parts is unmapped",
		file: 'scripts/benchmark.mjs',
		from: "lists.every((list) => !list.items.some((item) => nameOf(list.scope, item) === name) || mapped(list, name))",
		to: "lists.some((list) => list.items.some((item) => nameOf(list.scope, item) === name) && mapped(list, name))",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a case that converts is told to write its nets, not to shorten its list",
		file: 'scripts/benchmark.mjs',
		from: "else if (stale !==",
		to: "if (stale !==",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: unmapped lists every part without a mapping",
		file: 'scripts/benchmark.mjs',
		from: "return unlisted === undefined ? []",
		to: "return true ? []",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a refusal has an error",
		file: 'scripts/benchmark.mjs',
		from: "if (row.status === 'refused' && errors.length === 0) problems.push(",
		to: "if (false) problems.push(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: 'benchmark: a node the converter maps is recognised',
		file: 'scripts/benchmark.mjs',
		from: ', ...Object.keys(NODES).map((name) => `node[${name}]`)',
		to: '',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: coverage leaves out a case that is not scored",
		file: 'scripts/benchmark.mjs',
		from: "coverageOf(scored.filter(",
		to: "coverageOf(cases.filter(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: coverage leaves out an excluded case",
		file: 'scripts/benchmark.mjs',
		from: "if (row.status !== 'excluded') scored.push(",
		to: "scored.push(",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: coverage keeps the eXe family apart",
		file: 'scripts/benchmark.mjs',
		from: "headline: coverage(HEADLINE)",
		to: "headline: coverage(FAMILIES)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: coverage lists the most used name first",
		file: 'scripts/benchmark.mjs',
		from: "b.count - a.count || compare(a.name, b.name)",
		to: "compare(a.name, b.name)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the holdout's unknown parts are counted, never named",
		file: 'scripts/benchmark.mjs',
		from: "const { unrecognised, ...counts } = of('holdout');",
		to: "const counts = of('holdout');",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the holdout is counted, never listed",
		file: 'scripts/benchmark.mjs',
		from: "const dev = rows.filter((row) => row.split === 'dev'), ",
		to: "const dev = rows, ",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the holdout's controls are counted, never named",
		file: 'scripts/benchmark.mjs',
		from: "controlled(holdout, 'refused').length",
		to: "controlled(holdout, 'refused')",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: another ground is another circuit",
		file: 'scripts/benchmark.mjs',
		from: "partsOf(benchCase.input).sort(compare)",
		to: "partsOf(benchCase.input).filter((part) => part.startsWith('to[')).sort(compare)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the order a circuit is drawn in makes no other circuit",
		file: 'scripts/benchmark.mjs',
		from: "partsOf(benchCase.input).sort(compare)",
		to: "partsOf(benchCase.input)",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the order its nets are written in makes no other circuit",
		file: 'scripts/benchmark.mjs',
		from: "canonical(benchCase.meta.connectivity)]",
		to: "benchCase.meta.connectivity]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: other nets are another circuit",
		file: 'scripts/benchmark.mjs',
		from: "canonical(benchCase.meta.connectivity)]",
		to: "0]",
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a part core draws otherwise is a visual difference",
		file: 'scripts/benchmark.mjs',
		from: '...inventory.to[name]?.limitations ?? [], ',
		to: '',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a node core draws otherwise is a visual difference",
		file: 'scripts/benchmark.mjs',
		from: 'inventory.node[shape].limitations ?? []',
		to: '[]',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a dot is no visual difference",
		file: 'scripts/benchmark.mjs',
		from: 'shape === \'circ\' ? [] : inventory',
		to: 'inventory',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an option core draws otherwise is a visual difference",
		file: 'scripts/benchmark.mjs',
		from: 'OPTION_LIMITATIONS.get(option) ?? [];',
		to: '[];',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the text on a source is its reference",
		file: 'scripts/benchmark.mjs',
		from: 'inventory.to[given].label : key.name',
		to: 'key.name : key.name',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: invert shows only on a part with a side",
		file: 'scripts/benchmark.mjs',
		from: 'invert: !ONE_SIDED.has(name)',
		to: 'invert: false',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a switch has a side",
		file: 'scripts/benchmark.mjs',
		from: 'd.kind === \'switch\' || (',
		to: '(',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a coil has a side, and the filled inductor none",
		file: 'scripts/benchmark.mjs',
		from: '(d.kind === \'inductor\' && d.standard !== \'iec\')',
		to: 'd.kind === \'inductor\'',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a coil changes side with invert",
		file: 'scripts/benchmark.mjs',
		from: '(d.kind === \'inductor\' && d.standard !== \'iec\')',
		to: 'false',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an arrow and a plus sign have a side",
		file: 'scripts/benchmark.mjs',
		from: '[\'variable\', \'led\', \'polarized\'].includes(d.variant)',
		to: '[\'led\', \'polarized\'].includes(d.variant)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the arrows of a light-emitting diode have a side",
		file: 'scripts/benchmark.mjs',
		from: '[\'variable\', \'led\', \'polarized\']',
		to: '[\'variable\', \'polarized\']',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a polarized capacitor has a side",
		file: 'scripts/benchmark.mjs',
		from: '[\'variable\', \'led\', \'polarized\']',
		to: '[\'variable\', \'led\']',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the last inductor style of the environment wins",
		file: 'scripts/benchmark.mjs',
		from: 'environment.findLast(({ name }) => name.endsWith',
		to: 'environment.find(({ name }) => name.endsWith',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an inductor is cute with no style",
		file: 'scripts/benchmark.mjs',
		from: '?? \'cute inductor\'',
		to: '?? \'american inductor\'',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a later pole replaces the earlier ones",
		file: 'scripts/benchmark.mjs',
		from: '!isPole(key) || key === pole',
		to: 'true',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the last poles are the ones drawn",
		file: 'scripts/benchmark.mjs',
		from: 'keys.findLast(isPole)',
		to: 'keys.find(isPole)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a comment may split a voltage dir",
		file: 'scripts/benchmark.mjs',
		from: 'textOf(environment.findLast(({ name }) => name === \'voltage dir\')?.value ?? [])',
		to: 'environment.findLast(({ name }) => name === \'voltage dir\')?.value[0].value',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an explicit coil ignores the environment's style",
		file: 'scripts/benchmark.mjs',
		from: '[\'L\', \'inductor\'].includes(given) ?',
		to: 'given?.endsWith(\'inductor\') || given === \'L\' ?',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: each visual difference is said once",
		file: 'scripts/benchmark.mjs',
		from: '[...new Set([...limitations, ...warnings])].sort',
		to: '[...limitations, ...warnings].sort',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: an ignored option is a visual difference",
		file: 'scripts/benchmark.mjs',
		from: 'new Set([...limitations, ...warnings])',
		to: 'new Set(limitations)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: only a case that passes has visual differences",
		file: 'scripts/benchmark.mjs',
		from: 'if (row.status === \'pass\') passed.push',
		to: 'passed.push',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: alike is a case with no visual difference",
		file: 'scripts/benchmark.mjs',
		from: 'differences.length === 0).length',
		to: 'differences.length < 2).length',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the holdout's visual differences are counted, not said",
		file: 'scripts/benchmark.mjs',
		from: 'return { dev: of(\'dev\'), holdout: counts };\n\t};\n\tconst report',
		to: 'return { dev: of(\'dev\'), holdout: { differences, ...counts } };\n\t};\n\tconst report',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: the visual differences of eXe stay apart",
		file: 'scripts/benchmark.mjs',
		from: 'visual: { headline: visual(HEADLINE)',
		to: 'visual: { headline: visual(FAMILIES)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: every spelling of a reference is the reference",
		file: 'scripts/benchmark.mjs',
		from: '.replace(/^([vi])[_^<>]+$/, \'$1\')',
		to: '',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a voltage can point the same way in both programs",
		file: 'scripts/benchmark.mjs',
		from: '[\'RP\', \'old\']).includes(dir)',
		to: '[]).includes(dir)',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: "benchmark: a battery turns its plates, not its arrow",
		file: 'scripts/benchmark.mjs',
		from: 'name?.startsWith(\'battery\') ? [\'RP\', \'EF\'] : ',
		to: '',
		tests: ['tests/benchmark.test.mjs']
	},
	{
		name: 'mutation gate: a part takes its own turn',
		file: 'scripts/mutation-run.mjs',
		from: 'index % parts === part - 1',
		to: 'index % parts === 0',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: 'mutation gate: the parts take turns',
		file: 'scripts/mutation-run.mjs',
		from: 'index % parts === part - 1',
		to: 'Math.floor((index * parts) / mutants.length) === part - 1',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: 'mutation gate: there is no part past the last',
		file: 'scripts/mutation-run.mjs',
		from: 'part <= parts && ',
		to: '',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: 'mutation gate: no part is empty',
		file: 'scripts/mutation-run.mjs',
		from: ' && parts <= mutants.length',
		to: '',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: 'mutation gate: one argument at most',
		file: 'scripts/mutation-run.mjs',
		from: 'args.length === 1 && ',
		to: '',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: 'mutation gate: a part is a whole number written once',
		file: 'scripts/mutation-run.mjs',
		from: '\\/([1-9]\\d*)$/.exec',
		to: '\\/([1-9]\\d*)/.exec',
		tests: ['tests/mutation-shard.test.mjs']
	},
	{
		name: "mutation gate: a run keeps its modules out of the shared cache",
		file: 'scripts/mutation-run.mjs',
		from: ", VITEST_FS_MODULE_CACHE_PATH: cache ?? join(directory, 'cache')",
		to: "",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a sandbox keeps its own cache",
		file: 'scripts/mutation-run.mjs',
		from: "cache ?? join(directory, 'cache')",
		to: "join(directory, 'cache')",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a test out of time is no kill",
		file: 'scripts/mutation-run.mjs',
		from: "slow.length === failures.length ? 'timeout'",
		to: "false ? 'timeout'",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a wrong result beside a test out of time is a kill",
		file: 'scripts/mutation-run.mjs',
		from: "slow.length === failures.length ? 'timeout'",
		to: "slow.length > 0 ? 'timeout'",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a longer run gives its tests longer",
		file: 'scripts/mutation-run.mjs',
		from: ", `--testTimeout=${limit / 9}`",
		to: "",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a run outlives tests that wait for ever",
		file: 'scripts/mutation-run.mjs',
		from: "--testTimeout=${limit / 9}",
		to: "--testTimeout=${limit}",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a hook out of time is no kill",
		file: 'scripts/mutation-run.mjs',
		from: "(Test|Hook)TimeoutError",
		to: "TestTimeoutError",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a test out of time is no kill beside a hook",
		file: 'scripts/mutation-run.mjs',
		from: "(Test|Hook)TimeoutError",
		to: "HookTimeoutError",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a wrong result before a hook out of time is a kill",
		file: 'scripts/mutation-run.mjs',
		from: ".test(test.failureMessages[0])",
		to: ".test(test.failureMessages.at(-1))",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a longer run gives its hooks longer",
		file: 'scripts/mutation-run.mjs',
		from: ", `--hookTimeout=${limit / 4.5}`",
		to: "",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a run with no test that ran proves nothing",
		file: 'scripts/mutation-run.mjs',
		from: "!tests.some((test) => test.status === 'passed' || test.status === 'failed')",
		to: "tests.length === 0",
		tests: ['tests/mutation-inconclusive.test.mjs']
	},
	{
		name: "mutation gate: a failed test is one that ran",
		file: 'scripts/mutation-run.mjs',
		from: "test.status === 'passed' || test.status === 'failed'",
		to: "test.status === 'passed'",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a passed test is one that ran",
		file: 'scripts/mutation-run.mjs',
		from: "test.status === 'passed' || test.status === 'failed'",
		to: "test.status === 'failed'",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a cleanup that fails after a setup out of time is no kill",
		file: 'scripts/mutation-run.mjs',
		from: "/^(Test|Hook)TimeoutError/.test(test.failureMessages[0])",
		to: "test.failureMessages.every((message) => /^(Test|Hook)TimeoutError/.test(message))",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a run names the tests that failed",
		file: 'scripts/mutation-run.mjs',
		from: "[output, ...named].join('\\n')",
		to: "output",
		tests: ['tests/mutation-run.test.mjs']
	},
	{
		name: "mutation gate: a run that outlives its limit is a timeout",
		file: 'scripts/mutation-run.mjs',
		from: "if (error?.killed) return { verdict: 'timeout', output };",
		to: "if (error?.killed) return { verdict: 'killed', output };",
		tests: ['tests/mutation-limits.test.mjs']
	},
	{
		name: "mutation gate: a run that fails with no failing test proves nothing",
		file: 'scripts/mutation-run.mjs',
		from: "if (verdict === 'passed' && error !== null) throw",
		to: "if (false) throw",
		tests: ['tests/mutation-inconclusive.test.mjs']
	},
	{
		name: "mutation gate: a run with no report says how vitest ended",
		file: 'scripts/mutation-run.mjs',
		from: "vitest wrote no report (${ended}).",
		to: "vitest wrote no report.",
		tests: ['tests/mutation-inconclusive.test.mjs']
	},
	{
		name: "mutation gate: a run with no report names the signal that ended vitest",
		file: 'scripts/mutation-run.mjs',
		from: "(error.code ?? error.signal)",
		to: "error.code",
		tests: ['tests/mutation-inconclusive.test.mjs']
	},
	{
		name: "mutation gate: a run with no report says why vitest could not start",
		file: 'scripts/mutation-run.mjs',
		from: "(error.code ?? error.signal)",
		to: "error.signal",
		tests: ['tests/mutation-inconclusive.test.mjs']
	},
	{
		name: "mutation gate: every sandbox works at once",
		file: 'scripts/mutation-run.mjs',
		from: "sandboxes.map(async (sandbox) => {",
		to: "sandboxes.slice(0, 1).map(async (sandbox) => {",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: results are reported in the order of the list",
		file: 'scripts/mutation-run.mjs',
		from: "for (; results[reported] !== undefined; reported++) report(mutants[reported], results[reported].verdict === 'timeout' ? 'again' : results[reported].verdict);",
		to: "report(mutants[index], results[index].verdict === 'timeout' ? 'again' : results[index].verdict);",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: a timeout is tried again",
		file: 'scripts/mutation-run.mjs',
		from: "if (verdict !== 'timeout') continue;",
		to: "continue;",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: only a timeout is tried again",
		file: 'scripts/mutation-run.mjs',
		from: "if (verdict !== 'timeout') continue;",
		to: "",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: a mutant tried again is alone",
		file: 'scripts/mutation-run.mjs',
		from: "results[index] = await attempt(mutants[index], sandboxes[0], true);\n\t\treport(mutants[index], results[index].verdict);",
		to: "attempt(mutants[index], sandboxes[0], true).then((result) => { results[index] = result; report(mutants[index], result.verdict); });",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: a mutant tried again knows it is alone",
		file: 'scripts/mutation-run.mjs',
		from: "attempt(mutants[index], sandboxes[0], true)",
		to: "attempt(mutants[index], sandboxes[0])",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: an attempt that proves nothing stops the others",
		file: 'scripts/mutation-run.mjs',
		from: "next = mutants.length;\n\t\t\t\tthrow error;",
		to: "throw error;",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: the attempts under way end before the gate throws",
		file: 'scripts/mutation-run.mjs',
		from: "await Promise.allSettled(sandboxes",
		to: "await Promise.all(sandboxes",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "mutation gate: an attempt that proves nothing is no result",
		file: 'scripts/mutation-run.mjs',
		from: "if (failed !== undefined) throw failed.reason;",
		to: "",
		tests: ['tests/mutation-parallel.test.mjs']
	},
	{
		name: "support matrix: the inventory is kept sorted",
		file: 'scripts/support.mjs',
		from: "if (i > 0 && !(names[i - 1] < name))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a supported name needs a fixture",
		file: 'scripts/support.mjs',
		from: "if (fixtures.length === 0) problems.push",
		to: "if (false) problems.push",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: each form of a name needs a fixture",
		file: 'scripts/support.mjs',
		from: "forms.filter((f) => f !== '' && repo.fixtures[`${scope}:${name}, ${f}`] === undefined)",
		to: "[]",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an environment that changes the part is recorded",
		file: 'scripts/support.mjs',
		from: "if (changed.target !== base.target) difference.target",
		to: "if (false) difference.target",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an environment that changes the terminals is recorded",
		file: 'scripts/support.mjs',
		from: "if (JSON.stringify(changed.terminals) !== JSON.stringify(base.terminals)) difference.terminals",
		to: "if (false) difference.terminals",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an environment that changes invert is recorded",
		file: 'scripts/support.mjs',
		from: "if (invert !== described.invert) difference.invert = invert;",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an environment the converter refuses is a problem",
		file: 'scripts/support.mjs',
		from: "if (changed.error !== undefined) return { ...changed, under: option.example };",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: invert swaps only reversed terminals",
		file: 'scripts/support.mjs',
		from: "JSON.stringify([...terminals].reverse()) ? 'swaps' : 'keeps'",
		to: "JSON.stringify(terminals) ? 'swaps' : 'keeps'",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a contract of another major is outside the peer range",
		file: 'scripts/support.mjs',
		from: "versionOf(version)[0] !== versionOf(floor)[0] ||",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a contract below the floor is outside the peer range",
		file: 'scripts/support.mjs',
		from: "|| compare(version, floor) < 0)",
		to: ")",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a contract folder is a release version",
		file: 'scripts/support.mjs',
		from: "if (!RELEASE.test(version)) {",
		to: "if (false) {",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: contracts sort by version",
		file: 'scripts/support.mjs',
		from: "contracts.map((c) => c.core).sort(compare)",
		to: "contracts.map((c) => c.core).sort()",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: aliases share their environments",
		file: 'scripts/support.mjs',
		from: "e.limitations, e.target, e.terminals, e.environments,",
		to: "e.limitations, e.target, e.terminals,",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: aliases share their status",
		file: 'scripts/support.mjs',
		from: "JSON.stringify([e.scope, e.status, e.limitations,",
		to: "JSON.stringify([e.scope,",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a suffixed v or i label is an arrow",
		file: 'scripts/support.mjs',
		from: "ARROWS[labelKey[0]] === undefined ?",
		to: "ARROWS[labelKey] === undefined ?",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a name with no label key has no label",
		file: 'scripts/support.mjs',
		from: "if (labelKey === undefined) return described;",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a name with no label key has no label when its text is refused either",
		file: 'scripts/support.mjs',
		from: "if (labelKey === undefined) return described;",
		to: "if (labelled.ok && labelKey === undefined) return described;",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a name with no label key keeps its text too",
		file: 'scripts/support.mjs',
		from: "if (node) return described;",
		to: "if (node || labelKey === undefined) return described;",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a label that loses its text is a problem",
		file: 'scripts/support.mjs',
		from: "if (labelled.ok && !/ \"x\" /.test(labelled.source)) problems.push",
		to: "if (false) problems.push",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: NAME=text refused with invert is recorded",
		file: 'scripts/support.mjs',
		from: "if (!repo.convert(wrap('', `\\\\draw (0,0) to[${name}=x, invert",
		to: "if (false && !repo.convert(wrap('', `\\\\draw (0,0) to[${name}=x, invert",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an escaped $ is no math",
		file: 'scripts/support.mjs',
		from: "else if (char === '$' && slashes % 2 === 0) math = !math;",
		to: "else if (char === '$') math = !math;",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a ] inside braces does not end an option list",
		file: 'scripts/support.mjs',
		from: "if (char === stop && depth === 0 && !math) break;",
		to: "if (char === stop) break;",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a name with its key=value is recorded",
		file: 'scripts/support.mjs',
		from: "for (const setting of items.filter((item) => item.includes('='))) add(",
		to: "for (const setting of []) add(",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule has a known scope",
		file: 'scripts/support.mjs',
		from: "if (!['to', 'node', 'draw', 'environment'].includes(scope))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule is listed once",
		file: 'scripts/support.mjs',
		from: "if (rules.has(show(scope, example))) {",
		to: "if (false) {",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule has a known status",
		file: 'scripts/support.mjs',
		from: "if (!['exact', 'presentation', 'rejected'].includes(status))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule says why",
		file: 'scripts/support.mjs',
		from: "if (!readable(status === 'rejected' ? option.decision : option.treatment))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule without limitations has no such key",
		file: 'scripts/support.mjs',
		from: "if (option.limitations !== undefined) out.limitations",
		to: "out.limitations",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule keeps the limitations it names",
		file: 'scripts/support.mjs',
		from: "if (option.limitations !== undefined) out.limitations = option.limitations;",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a rejected option rule says its decision, not a treatment",
		file: 'scripts/support.mjs',
		from: "if (!readable(status === 'rejected' ? option.decision : option.treatment))",
		to: "if (!readable(option.decision ?? option.treatment))",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the decision of a rejected part is not blank",
		file: 'scripts/support.mjs',
		from: "if (status === 'rejected' && !readable(review.decision))",
		to: "if (status === 'rejected' && typeof review.decision !== 'string')",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the treatment and the decision of an option rule are not blank",
		file: 'scripts/support.mjs',
		from: "if (!readable(status === 'rejected' ? option.decision : option.treatment))",
		to: "if (typeof (status === 'rejected' ? option.decision : option.treatment) !== 'string')",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an accepted option rule says what it emits",
		file: 'scripts/support.mjs',
		from: "if (status !== 'rejected' && typeof option.emits !== 'string')",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an option rule emits what it says",
		file: 'scripts/support.mjs',
		from: "if (status !== 'rejected' && emitted(result) !== option.emits)",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an environment rule runs on its part",
		file: 'scripts/support.mjs',
		from: "const on = option.on ?? 'R';",
		to: "const on = 'R';",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an exact option rule gives no warning",
		file: 'scripts/support.mjs',
		from: "if (status === 'exact' && warning !== undefined)",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a limitation stands for the warning of a presentation option rule",
		file: 'scripts/support.mjs',
		from: "warning === undefined && !(option.limitations?.length > 0)",
		to: "warning === undefined",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an empty list of limitations names none",
		file: 'scripts/support.mjs',
		from: "warning === undefined && !(option.limitations?.length > 0)",
		to: "warning === undefined && option.limitations === undefined",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the limitations of an option rule are checked, with a warning or without",
		file: 'scripts/support.mjs',
		from: "if (!printable(option.limitations))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a warning excuses no malformed limitations",
		file: 'scripts/support.mjs',
		from: "if (!printable(option.limitations))",
		to: "if (option.example !== 'R, mirror' && !printable(option.limitations))",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the limitations of a part are checked",
		file: 'scripts/support.mjs',
		from: "if (!printable(review.limitations))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: limitations are a list",
		file: 'scripts/support.mjs',
		from: "Array.isArray(limitations) && limitations.every",
		to: "[limitations].flat().every",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: what the README prints is a text",
		file: 'scripts/support.mjs',
		from: "typeof text === 'string' && text.trim() !== ''",
		to: "String(text).trim() !== ''",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: what the README prints is not blank",
		file: 'scripts/support.mjs',
		from: "typeof text === 'string' && text.trim() !== ''",
		to: "typeof text === 'string' && text !== ''",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: every limitation is checked, not only the first",
		file: 'scripts/support.mjs',
		from: "limitations.every(readable)",
		to: "limitations.slice(0, 1).every(readable)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: only a presentation option rule has limitations",
		file: 'scripts/support.mjs',
		from: "if (status !== 'presentation' && option.limitations !== undefined)",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the README says the limitations of an option rule",
		file: 'scripts/support.mjs',
		from: "[o.treatment, ...(o.limitations ?? [])].join(' ')",
		to: "o.treatment",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a presentation option rule gives a warning",
		file: 'scripts/support.mjs',
		from: "if (status === 'presentation' && warning === undefined && !(option.limitations?.length > 0))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an unassessed name the converter accepts is a problem",
		file: 'scripts/support.mjs',
		from: "if (refused === undefined) { problems.push(`${said}, but the converter accepts it; review it.`); continue; }",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a name in two rows is a problem",
		file: 'scripts/support.mjs',
		from: "if (seen.has(where)) problems.push",
		to: "if (false) problems.push",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a contract matches its checksum",
		file: 'scripts/support.mjs',
		from: "!== checksum)",
		to: "=== 'x')",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a contract is the core it is filed under",
		file: 'scripts/support.mjs',
		from: "if (contract.core !== version)",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a terminal is in a matching example",
		file: 'scripts/support.mjs',
		from: "if (!matching.some((e) => e.ports.includes(terminal) || Object.hasOwn(e.aliases, terminal)))",
		to: "if (false)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: each terminal option needs its example",
		file: 'scripts/support.mjs',
		from: "if (terminals.length > 0 && (matching.length === 0 || !covered))",
		to: "if (terminals.length > 0 && matching.length === 0)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an enum value is one of its values for the type",
		file: 'scripts/support.mjs',
		from: "(option.valuesByType?.[type] ?? option.values).includes(value)",
		to: "option.values.includes(value)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an integer is in its range",
		file: 'scripts/support.mjs',
		from: "&& Number(value) >= option.min && Number(value) <= option.max",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a text value has its length",
		file: 'scripts/support.mjs',
		from: ".length >= option.minLength && (option.maxLength",
		to: ".length >= 0 || (option.maxLength",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an entry is checked from its minCore on",
		file: 'scripts/support.mjs',
		from: "contracts.filter((c) => minCore === undefined || compare(c.core, minCore) >= 0)",
		to: "contracts",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a minCore below the floor is a problem",
		file: 'scripts/support.mjs',
		from: ": floor !== undefined && compare(minCore, floor) < 0 ?",
		to: ": false ?",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: an empty with is a problem",
		file: 'scripts/support.mjs',
		from: "if (review.with?.length === 0) {",
		to: "if (false) {",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the orientation is no option of the part",
		file: 'scripts/support.mjs',
		from: "!option.startsWith('orientation=')",
		to: "true",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a stray file is no contract or fixture",
		file: 'scripts/support.mjs',
		from: ".filter((e) => e.isDirectory())",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the README shows the label of each form",
		file: 'scripts/support.mjs',
		from: "labels.every(([, text]) => text === labels[0][1]) ? labels[0][1] :",
		to: "",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: the README answers a form of a name",
		file: 'scripts/support.mjs',
		from: "found.with?.[form] ?? found",
		to: "found.with?.['t=V'] ?? found",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: --check finds a stale README",
		file: 'scripts/support.mjs',
		from: "if (updated !== readme) stale.push",
		to: "if (false) stale.push",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: --check finds a stale matrix",
		file: 'scripts/support.mjs',
		from: "if (json !== await readFile",
		to: "if (false && json !== await readFile",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a quoted value keeps its spaces",
		file: 'scripts/support.mjs',
		from: "list.match(/[^\\s=]+=(?:\"(?:[^\"\\\\]|\\\\.)*\"|\\S*)|\\S+/g)",
		to: "list.match(/\\S+/g)",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: a quoted text value is measured without its quotes",
		file: 'scripts/support.mjs',
		from: "value.startsWith('\"') ? JSON.parse(value) : value",
		to: "value",
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "every reader stops before a \\node command",
		file: 'src/parser.ts',
		from: "at('\\\\coordinate') || at('\\\\node');",
		to: "at('\\\\coordinate');",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: '(Astart) is the start of the path of A',
		file: 'src/coordinates.ts',
		from: '[`${name}start`, current]',
		to: '[`${name}start`, point]',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: '(Aend) is the end of the path of A',
		file: 'src/coordinates.ts',
		from: '[`${name}end`, point]',
		to: '[`${name}end`, current]',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a part whose name is taken names no points either',
		file: 'src/coordinates.ts',
		from: 'if (!define(name, undefined, span)) return;',
		to: 'define(name, undefined, span);',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the bare name of a part is no point',
		file: 'src/coordinates.ts',
		from: 'points !== undefined && at.anchor === undefined',
		to: 'false',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an anchor nothing defines is refused',
		file: 'src/coordinates.ts',
		from: '!names.has(at.name) || points',
		to: 'points',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an unknown anchor of a coordinate offers its name',
		file: 'src/coordinates.ts',
		from: 'points ?? [`(${name})`]',
		to: "points ?? ['']",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an unknown anchor is refused at the anchor',
		file: 'src/coordinates.ts',
		from: 'points ?? [`(${name})`], at.anchor ?? at.span',
		to: 'points ?? [`(${name})`], at.span',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a name holds one anchor at most',
		file: 'src/coordinates.ts',
		from: 'parts.length < 3 && parts.every(isName)',
		to: 'parts.every(isName)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an anchor starts after its dot',
		file: 'src/coordinates.ts',
		from: "at.value.indexOf('.') + 1 : 0",
		to: '0 : 0',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an anchor in the token after its dot starts there',
		file: 'src/coordinates.ts',
		from: 'skip === at.value.length ? tokens[dot + 1]! :',
		to: 'false ? tokens[dot + 1]! :',
		tests: ['tests/nodes.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'an anchor of two words starts at the first',
		file: 'src/coordinates.ts',
		from: 'tokens[dot + 1]!',
		to: 'tokens.at(-1)!',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an anchor in the token of its dot starts after it',
		file: 'src/coordinates.ts',
		from: '(skip === at.value.length ?',
		to: '(tokens[dot + 1] ?',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'n= is name=',
		file: 'src/components.ts',
		from: "(key.name === 'name' || key.name === 'n')",
		to: "(key.name === 'name')",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a bare name is no name key',
		file: 'src/components.ts',
		from: "key.name === 'n') && key.value !== undefined",
		to: "key.name === 'n')",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a part has one name',
		file: 'src/components.ts',
		from: 'isNameKey(key) && !named',
		to: 'isNameKey(key)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a pole key takes no value',
		file: 'src/components.ts',
		from: 'key.value === undefined && /^(?:',
		to: '/^(?:',
		tests: ['tests/components.test.ts']
	},
	{
		name: 'a dash alone is no pole key',
		file: 'src/components.ts',
		from: '|-[*o])$/',
		to: '|-[*o]?)$/',
		tests: ['tests/components.test.ts']
	},
	{
		name: 'a pole key is no unknown option',
		file: 'src/components.ts',
		from: "\t\telse if (isPole(key)) continue;\n",
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the last pole key wins',
		file: 'src/convert.ts',
		from: "let i = segment.keys.length - 1; i >= 0; i--",
		to: "let i = 0; i < segment.keys.length; i++",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the first pole of a key is at the start of the path',
		file: 'src/convert.ts',
		from: 'index === 0 ? [from',
		to: 'index === 1 ? [from',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an end with no pole has none',
		file: 'src/convert.ts',
		from: "if (end !== '') segments.push",
		to: 'segments.push',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: '* is a dot and o a terminal',
		file: 'src/convert.ts',
		from: "poleOf(end === '*'",
		to: "poleOf(end !== '*'",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the text of a node is its label',
		file: 'src/convert.ts',
		from: 'part && text!.length > 0 ?',
		to: 'false ?',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot is no part',
		file: 'src/graph.ts',
		from: "spec?.kind !== 'dot' && spec?.kind !== 'open'",
		to: "spec?.kind !== 'open'",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot cuts no part',
		file: 'src/graph.ts',
		from: 'isWire(segment) ? cuts.get(index) : undefined',
		to: 'cuts.get(index)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot in a part joins nothing',
		file: 'src/graph.ts',
		from: '!dotted.has(id) || !isWire(placed[index]!)',
		to: '!dotted.has(id)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a wire is cut only at a dot',
		file: 'src/graph.ts',
		from: '!dotted.has(id) || !isWire(placed[index]!)',
		to: '!isWire(placed[index]!)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'dots cut a wire in the order they lie along it',
		file: 'src/graph.ts',
		from: 'inside.sort((a, b) => distance(a) - distance(b))',
		to: 'inside',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'two dots at one point cut a wire once',
		file: 'src/graph.ts',
		from: '.filter((dot, i, all) => i === 0 || distance(dot) !== distance(all[i - 1]!))',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'each piece of a wire ends at the next dot',
		file: 'src/graph.ts',
		from: 'to: ends[i + 1]?.from ?? to',
		to: 'to',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a cut ends where its dot is written',
		file: 'src/graph.ts',
		from: 'toSpan: ends[i + 1]?.fromSpan ?? toSpan',
		to: 'toSpan',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'one point has one terminal',
		file: 'src/graph.ts',
		from: "\t\tif (terminals.has(from) && spec?.kind === 'testpoint') continue;\n",
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a terminal takes the place of a junction',
		file: 'src/graph.ts',
		from: 'if (pole !== undefined) {',
		to: 'if (false) {',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'terminals count against the components ceiling',
		file: 'src/graph.ts',
		from: 'parts[LIMITS.components];',
		to: 'parts[LIMITS.components + 1];',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a terminal is no component segment to measure',
		file: 'src/graph.ts',
		from: "!['wire', 'ground', 'testpoint']",
		to: "!['wire', 'ground']",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot that is a junction gives no warning',
		file: 'src/graph.ts',
		from: '(vertices[byX.get(from.x)?.get(from.y) ?? -1]?.degree ?? 0) < 3',
		to: 'true',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot on an open circle that joins nothing gives the warning too',
		file: 'src/graph.ts',
		from: '(vertices[byX.get(from.x)?.get(from.y) ?? -1]?.degree ?? 0) < 3',
		to: '!anchors.has(byX.get(from.x)?.get(from.y) ?? -1)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a dot where two ends meet joins nothing',
		file: 'src/graph.ts',
		from: '?? -1]?.degree ?? 0) < 3',
		to: '?? -1]?.degree ?? 0) < 2',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a key with two loose dots warns once',
		file: 'src/graph.ts',
		from: 'for (const [at, key] of new Map(',
		to: 'for (const [at, key] of Array.from(',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a junction at a pin is where a path ends at it',
		file: 'src/graph.ts',
		from: 'else if (!pin && pins.delete(id)) vertices[id]!.span = source;',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a junction of gates alone is at the first reference to its point',
		file: 'src/graph.ts',
		from: 'span: pin && references.get(`(${p.x},${p.y})`) || source',
		to: 'span: source',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a junction a path drew before the gate stays there',
		file: 'src/graph.ts',
		from: 'span: pin && references.get(',
		to: 'span: references.get(',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an error at a pin is at the first reference to it, though a path ends there later',
		file: 'src/graph.ts',
		from: 'first !== undefined && first.start < v.span.start ? first : v.span',
		to: 'v.span',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an error at a pin is at the path that ends there before any reference',
		file: 'src/graph.ts',
		from: 'first !== undefined && first.start < v.span.start ? first : v.span',
		to: 'first ?? v.span',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the first reference to a pin is kept, and not the last',
		file: 'src/coordinates.ts',
		from: 'key !== undefined && !references.has(key)',
		to: 'key !== undefined',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'only a pin has its references kept',
		file: 'src/coordinates.ts',
		from: 'key = point && at.anchor && ',
		to: 'key = point && ',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the graph knows the references that draw nothing',
		file: 'src/convert.ts',
		from: 'buildCircuit(segments, tree.span, diagnostics, references)',
		to: 'buildCircuit(segments, tree.span, diagnostics)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'only a pin waits for its first reference',
		file: 'src/graph.ts',
		from: 'if (pin) pins.add(id);',
		to: 'pins.add(id);',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an anchor turns with its node',
		file: 'src/coordinates.ts',
		from: 'turn = turns & 3',
		to: 'turn = turns & 1',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a node turns counter-clockwise',
		file: 'src/coordinates.ts',
		from: '[x, y] = [-y, x]',
		to: '[x, y] = [y, -x]',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'anchor= puts its pin at the point',
		file: 'src/coordinates.ts',
		from: 'x -= held.x;',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a node out of range says so once',
		file: 'src/coordinates.ts',
		from: 'if (point === undefined) centre = undefined;',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "a pole's name is its point",
		file: 'src/coordinates.ts',
		from: 'if (name !== undefined) define(name.name, at, name.span);',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "a gate's name gives its pins",
		file: 'src/coordinates.ts',
		from: 'if (name !== undefined) definePart(name.name, points, name.span);',
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a gate that nothing refers to is addressed at its node',
		file: 'src/graph.ts',
		from: 'vertex(lead.from, segment.span, true)',
		to: 'vertex(lead.from, segment.fromSpan, true)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a gate ends at its last pin',
		file: 'src/coordinates.ts',
		from: 'rows.at(-1)![1]',
		to: 'rows[1]![1]',
		tests: ['tests/nodes.test.ts', 'tests/gates.test.ts']
	},
	{
		name: "a \\node out of range is reported at its point",
		file: 'src/coordinates.ts',
		from: 'resolve(statement.at, base, first), statement.at.span);',
		to: 'resolve(statement.at, base, first), statement.span);',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "not port's input is 0.7 units from its centre",
		file: 'src/components.ts',
		from: "INPUT = pin(-70,",
		to: "INPUT = pin(-48,",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'in 1 is in',
		file: 'src/components.ts',
		from: "'in 1': INPUT, ",
		to: "",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "not port's output is 0.7 units from its centre",
		file: 'src/components.ts',
		from: 'out: pin(70,',
		to: 'out: pin(48,',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the first input of a gate is above the second',
		file: 'src/components.ts',
		from: "'in 1': pin(-139, 28,",
		to: "'in 1': pin(-139, 27,",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the second input of a gate is below the first',
		file: 'src/components.ts',
		from: 'pin(-139, -28,',
		to: 'pin(-139, -27,',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the output of a gate is 0.154 units after its point',
		file: 'src/components.ts',
		from: 'out: pin(15,',
		to: 'out: pin(14,',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "in 1 is core's in1",
		file: 'src/components.ts',
		from: "28, 'in1', -25",
		to: "28, 'in2', -25",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "in 2 is core's in2",
		file: 'src/components.ts',
		from: "-28, 'in2', -25",
		to: "-28, 'in1', -25",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the line of an input is in the way',
		file: 'src/components.ts',
		from: "28, 'in1', -25",
		to: "28, 'in1', -139",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the line of the second input is in the way',
		file: 'src/components.ts',
		from: "-28, 'in2', -25",
		to: "-28, 'in2', -139",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the line of the output is in the way',
		file: 'src/components.ts',
		from: "'out1', -116",
		to: "'out1', 15",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the whole length of not port is in the way',
		file: 'src/components.ts',
		from: "0, 'in1', 70",
		to: "0, 'in1', -70",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'american NAME port is NAME port',
		file: 'src/components.ts',
		from: ', [`american ${kind} port`, row]',
		to: '',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'american not port is not port',
		file: 'src/components.ts',
		from: ", 'american not port': NOT",
		to: '',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'each kind of gate is its own',
		file: 'src/components.ts',
		from: 'const row = gate(kind, {',
		to: "const row = gate('and', {",
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'two names of one pin are one terminal',
		file: 'src/coordinates.ts',
		from: 'leads.set(port,',
		to: 'leads.set(pin,',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'a gate lies level with its point',
		file: 'src/coordinates.ts',
		from: 'put(rows[0]![1].drawn.x, 0)',
		to: 'put(rows[0]![1].drawn.x, rows[0]![1].drawn.y)',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the inputs of a gate are off its axis in core too',
		file: 'src/coordinates.ts',
		from: 'put(core.x, core.y)',
		to: 'put(core.x, 0)',
		tests: ['tests/gates.test.ts']
	},
	{
		name: 'a pin is found among the ones of its node by its place',
		file: 'src/graph.ts',
		from: 'from.x === p.x && from.y === p.y',
		to: 'from.x === p.x',
		tests: ['tests/gates.test.ts']
	},
	{
		name: "core's first input is eight units above the axis",
		file: 'src/components.ts',
		from: "'in1', -25, -110, 8)",
		to: "'in1', -25, -110, 28)",
		tests: ['tests/gates.test.ts']
	},
	{
		name: "core's second input is eight units below the axis",
		file: 'src/components.ts',
		from: "'in2', -25, -110, -8)",
		to: "'in2', -25, -110, 8)",
		tests: ['tests/gates.test.ts']
	},
	{
		name: "core's inverter is 96 units long",
		file: 'src/components.ts',
		from: "'in1', 70, -48), NOT",
		to: "'in1', 70, -42), NOT",
		tests: ['tests/measurements.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the sheet reaches every pin',
		file: 'src/graph.ts',
		from: 'leads?.map((lead) => lead.from) ?? [from, to]',
		to: '[from, to]',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'what a gate draws is found by its lines',
		file: 'src/graph.ts',
		from: 'of leads ?? [whole])',
		to: 'of [whole])',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'each pin of a gate is its own terminal',
		file: 'src/graph.ts',
		from: 'leads?.[i]!.port ?? ',
		to: '',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "a gate's inputs all start it",
		file: 'src/graph.ts',
		from: 'i < ends.length - 1',
		to: 'i === 0',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'a pin nobody refers to is at its node',
		file: 'src/graph.ts',
		from: 'vertex(lead.from, segment.span, true)',
		to: 'vertex(lead.from, segment.span, false)',
		tests: ['tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the line of an input goes on across the body',
		file: 'src/components.ts',
		from: "28, 'in1', -25",
		to: "28, 'in1', -62",
		tests: ['tests/gates.test.ts']
	},
	{
		name: 'the line of the second input goes on across the body',
		file: 'src/components.ts',
		from: "-28, 'in2', -25",
		to: "-28, 'in2', -62",
		tests: ['tests/gates.test.ts']
	},
	{
		name: 'the line of the output goes back to the back of the body',
		file: 'src/components.ts',
		from: "'out1', -116",
		to: "'out1', -62",
		tests: ['tests/gates.test.ts']
	},
	{
		name: 'the line of a pin goes to its own end',
		file: 'src/coordinates.ts',
		from: 'put(inner.x, inner.y)',
		to: 'put(inner.x, 0)',
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'there is room right at the base of a transistor',
		file: 'src/components.ts',
		from: 'near = x + 24',
		to: 'near = x + 23',
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "core's transistor is 84 units long",
		file: 'src/components.ts',
		from: 'far = near + 84',
		to: 'far = near + 96',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'the collector is above the emitter',
		file: 'src/components.ts',
		from: 'pin(0, 77, ports[1]!, 0, far, 22, -77), pin(0, -77, ports[2]!, 0, far, -22)',
		to: 'pin(0, 77, ports[2]!, 0, far, 22, -77), pin(0, -77, ports[1]!, 0, far, -22)',
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'all between the collector and the emitter is in the way',
		file: 'src/components.ts',
		from: '0, far, 22, -77)',
		to: '0, far, 22, 10)',
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "the line of a transistor's base is in the way",
		file: 'src/components.ts',
		from: 'pin(x, y, ports[0]!, 0,',
		to: 'pin(x, y, ports[0]!, x,',
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the gate of a njfet is level with its source side',
		file: 'src/components.ts',
		from: "'njfet', -98, -27)",
		to: "'njfet', -98)",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the gate of an nmos is 0.98 units away',
		file: 'src/components.ts',
		from: "'nmos', -98)",
		to: "'nmos', -84)",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'the base of an npn is 0.84 units away',
		file: 'src/components.ts',
		from: "'npn', -84, 0,",
		to: "'npn', -98, 0,",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "the gate of a njfet is 0.98 units away",
		file: 'src/components.ts',
		from: "'njfet', -98, -27)",
		to: "'njfet', -84, -27)",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "the gate of an IGBT is 0.84 units away",
		file: 'src/components.ts',
		from: "'nigbt', -84)",
		to: "'nigbt', -98)",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: "a transistor is rose",
		file: 'src/components.ts',
		from: "def('transistor', 'Q', 'rose'",
		to: "def('transistor', 'Q', 'slate'",
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'the control pin has the name of every kind',
		file: 'src/components.ts',
		from: 'B base G gate',
		to: 'B base',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'the upper pin has the name of every kind',
		file: 'src/components.ts',
		from: 'C collector D drain',
		to: 'D drain',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'the lower pin has the name of every kind',
		file: 'src/components.ts',
		from: 'E emitter S source',
		to: 'E emitter',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'the upper names are not the lower ones',
		file: 'src/components.ts',
		from: '\'C collector D drain\', \'E emitter S source\'',
		to: '\'C collector S source\', \'E emitter D drain\'',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'a transistor has no circle',
		file: 'src/components.ts',
		from: 'enclosure: \'none\' })',
		to: 'enclosure: undefined })',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'a transistor keeps its circle with tr circle',
		file: 'src/convert.ts',
		from: "row?.kind === 'transistor' && circled ?",
		to: 'false ?',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'a transistor loses its circle without tr circle',
		file: 'src/convert.ts',
		from: "row?.kind === 'transistor' && circled ?",
		to: "row?.kind === 'transistor' ?",
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'only a transistor has a circle',
		file: 'src/parser.ts',
		from: " && row?.part.kind === 'transistor')",
		to: ')',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'tr circle takes no value',
		file: 'src/parser.ts',
		from: 'if (key.value === undefined) { circled = true; continue; }',
		to: '{ circled = true; continue; }',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: "tr circle with a value is refused at its value too",
		file: 'src/parser.ts',
		from: "through(key.span, key.value.at(-1) ?? key.span)",
		to: "key.span",
		tests: ['tests/transistors.test.ts']
	},
	{
		name: "tr circle with a value says what to write",
		file: 'src/diagnostics.ts',
		from: "write tr circle for the circle, or omit it for none.",
		to: "use tr circle or no tr circle instead.",
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'an IGBT has a collector and an emitter that core calls drain and source',
		file: 'src/components.ts',
		from: "transistor('nigbt', -84)",
		to: "transistor('nigbt', -84, 0, ['gate', 'collector', 'emitter'])",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'core draws the collector 22 units above the axis',
		file: 'src/components.ts',
		from: '0, far, 22, -77)',
		to: '0, far, 77, -77)',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: 'core draws the emitter 22 units below the axis',
		file: 'src/components.ts',
		from: 'ports[2]!, 0, far, -22)',
		to: 'ports[2]!, 0, far, 22)',
		tests: ['tests/transistors.test.ts']
	},
	{
		name: "a transistor's letter is Q",
		file: 'src/components.ts',
		from: "def('transistor', 'Q'",
		to: "def('transistor', 'V'",
		tests: ['tests/transistors.test.ts', 'tests/gates.test.ts', 'tests/nodes.test.ts']
	},
	{
		name: 'circ is a dot',
		file: 'src/components.ts',
		from: "poleOf(true, 'circ')",
		to: "poleOf(false, 'circ')",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'ocirc is a terminal',
		file: 'src/components.ts',
		from: "poleOf(false, 'ocirc')",
		to: "poleOf(true, 'ocirc')",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "a gate's prefix is U",
		file: 'src/components.ts',
		from: "def(kind, 'U'",
		to: "def(kind, 'G'",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'the turns of a node add up',
		file: 'src/parser.ts',
		from: 'turns += Number(value) / 90',
		to: 'turns = Number(value) / 90',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a turn or an anchor outside the list is refused',
		file: 'src/parser.ts',
		from: 'if (!values.includes(value)) {',
		to: 'if (false) {',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a refused value is reported at the value',
		file: 'src/parser.ts',
		from: 'key.value.length === 0 ? key.span : through(key.value[0]!, key.value.at(-1)!)',
		to: 'key.span',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "braces inside a gate's text belong to it",
		file: 'src/parser.ts',
		from: "depth > 0 || !at('}');",
		to: "!at('}');",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "a blank line in a gate's text is an error",
		file: 'src/parser.ts',
		from: 'if (blank !== undefined)',
		to: 'if (false)',
		tests: ['tests/nodes.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a gate's text with a blank line is not read as a label too",
		file: 'src/parser.ts',
		from: "syntax(diagnostics, '}', blank); text.length = 0;",
		to: "syntax(diagnostics, '}', blank);",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: "a gate with a blank line in its text keeps its name",
		file: 'src/parser.ts',
		from: "syntax(diagnostics, '}', blank); text.length = 0;",
		to: "syntax(diagnostics, '}', blank); return undefined;",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a blank line before the options of a node is the error',
		file: 'src/parser.ts',
		from: "if (at('\\\\par')) { expect('['); return undefined; }\n\t\tconst keys = options();",
		to: 'const keys = options();',
		tests: ['tests/frontend.test.ts', 'tests/nodes.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: 'a blank line before the options of to[...] is the error',
		file: 'src/parser.ts',
		from: "if (at('\\\\par')) { expect('['); return undefined; }\n\t\t\t\tif (!at('['))",
		to: "if (!at('['))",
		tests: ['tests/frontend.test.ts', 'tests/nodes.test.ts', 'tests/rejections.test.ts']
	},
	{
		name: "a gate's text left open is a syntax error",
		file: 'src/parser.ts',
		from: "} else if (pins === undefined && !at('}')",
		to: "} else if (!at('}')",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a pole counts once however often it is drawn',
		file: 'src/parser.ts',
		from: "!['dot', 'testpoint'].includes(row!.part.kind) && ",
		to: '',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'a list of one choice is that choice',
		file: 'src/diagnostics.ts',
		from: 'choices.length === 1 ? choices[0] : oneOf(choices)',
		to: 'oneOf(choices)',
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'an overlap of a gate reaches further than one of two parts',
		file: 'src/verify.ts',
		from: "=== 'U' ? 96 :",
		to: "=== 'U' ? 84 :",
		tests: ['tests/nodes.test.ts']
	},
	{
		name: 'support matrix: a terminal is found through a test point',
		file: 'scripts/support.mjs',
		from: ' ?? poles.filter((pole) => direct(pole.id, other) !== undefined).map((pole) => direct(id, pole.id))[0]',
		to: '',
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: 'support matrix: an option says how many test points it adds',
		file: 'scripts/support.mjs',
		from: 'found.poles > 0 ?',
		to: 'false ?',
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: 'support matrix: a node with pins is probed from each',
		file: 'scripts/support.mjs',
		from: 'Object.hasOwn(nodes, itemsOf(form)[0]) ? nodes[itemsOf(form)[0]] : []',
		to: '[]',
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: 'support matrix: an entry gives what each anchor reaches',
		file: 'scripts/support.mjs',
		from: "\tif (base.anchors !== undefined) described.anchors = base.anchors;\n",
		to: '',
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: "support matrix: every node of the converter's table is in the inventory",
		file: 'scripts/support.mjs',
		from: "\t\tfor (const name of Object.keys(repo.nodes)) check('node', name);\n",
		to: '',
		tests: ['tests/support-matrix.test.mjs']
	},
	{
		name: 'support matrix: the README groups the anchors of one terminal',
		file: 'scripts/support.mjs',
		from: '.filter((anchor) => anchors[anchor] === terminal)',
		to: '',
		tests: ['tests/support-matrix.test.mjs']
	}
];

const shard = shardOf(mutants, process.argv.slice(2));
if (shard === undefined) {
	console.error('Usage: node scripts/mutation.mjs [--shard=PART/PARTS], with PART from 1 to PARTS');
	process.exit(2);
}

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

const originals = new Map(await Promise.all([...mutated].map(async (file) => [file, await readFile(join(root, file), 'utf8')])));
for (const mutant of mutants) {
	if (originals.get(mutant.file).split(mutant.from).length !== 2) throw new Error(`Mutation target must occur exactly once: ${mutant.name}`);
}

/** A copy of what the suites read, for one worker. The module cache in it is its own too: see `runSuites`. */
async function fill(sandbox) {
	/* The support matrix's generator and what its tests read: the inventory, the contracts, the README and the workflow. */
	for (const path of ['src', 'tests', 'scripts', 'support', 'benchmark', '.github']) await cp(join(root, path), join(sandbox, path), { recursive: true });
	for (const path of ['package.json', 'tsconfig.json', 'vitest.config.ts', 'README.md']) await cp(join(root, path), join(sandbox, path));
	await symlink(join(root, 'node_modules'), join(sandbox, 'node_modules'), 'dir');
}
/* A run that is alone has nothing to hold up and no second try, so only one that hangs should reach its limit. */
const suites = (sandbox, tests, alone) => runSuites(sandbox, tests, { limit: alone ? 300_000 : 45_000, cache: join(sandbox, '.vitest-cache') });

async function attempt(mutant, sandbox, alone = false) {
	const path = join(sandbox, mutant.file), original = originals.get(mutant.file);
	await writeFile(path, original.replace(mutant.from, () => mutant.to));
	try {
		return await suites(sandbox, mutant.tests, alone);
	} finally {
		await writeFile(path, original);
	}
}

const LINES = { killed: 'KILLED  ', timeout: 'TIMEOUT ', passed: 'SURVIVED', again: 'AGAIN   ' };
const sandboxes = [];
try {
	for (let i = 0; i < availableParallelism(); i++) sandboxes.push(await mkdtemp(join(tmpdir(), 'schemd-circuitikz-mutation-')));
	await Promise.all(sandboxes.map(fill));
	const baseline = await suites(sandboxes[0], [...new Set(shard.flatMap((mutant) => mutant.tests))], true);
	if (baseline.verdict !== 'passed') throw new Error(`Mutation baseline is not green (${baseline.verdict}); fix the tests first.\n${baseline.output}`);

	const results = await tryMutants(shard, sandboxes, attempt, (mutant, verdict) => console[verdict === 'passed' ? 'error' : 'log'](`${LINES[verdict]}  ${mutant.name}`));
	const survivors = shard.filter((_, index) => results[index].verdict === 'passed');
	if (survivors.length > 0) {
		for (const mutant of survivors) console.error(`\n--- ${mutant.name} ---\n${results[shard.indexOf(mutant)].output.trim()}`);
		process.exitCode = 1;
	} else {
		console.log(`\nMutation score: 100% (${shard.length}/${shard.length} killed${shard === mutants ? '' : `, of ${mutants.length} in the list`})`);
	}
} finally {
	await Promise.all(sandboxes.map((sandbox) => rm(sandbox, { recursive: true, force: true })));
}
