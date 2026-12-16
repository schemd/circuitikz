import type { Token } from './ast.js';
import { Diagnostics, syntax, unsupported } from './diagnostics.js';

/** The public core 1.5.0 micro-math command inventory (src/math-label.ts): 49 Greek + 47 symbols. */
const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho varsigma sigma tau upsilon phi chi psi omega'.split(' ');
const COMMANDS = new Set([
	...GREEK,
	...GREEK.filter((g) => g !== 'varsigma').map((g) => g[0]!.toUpperCase() + g.slice(1)),
	...'varepsilon varphi ohm cdot times div pm mp sqrt infty circ degree le leq ge geq ne neq approx propto equiv sim langle rangle oplus otimes dagger angle parallel perp partial nabla sum int prod neg land lor hbar ell to rightarrow leftarrow leftrightarrow Rightarrow dots ldots'.split(' ')
]);
const UNICODE_ALNUM = /[\p{L}\p{N}]/u;

/** Validate before quoting: core's DSL has no escaped-double-quote production. */
export function labelOf(tokens: readonly Token[], source: string, diagnostics: Diagnostics): string | undefined {
	let start = 0, end = tokens.length;
	if (end >= 4 && tokens[0]!.value === '{' && tokens[1]!.value === '$' && tokens[end - 2]!.value === '$' && tokens[end - 1]!.value === '}') { start = 1; end -= 1; }
	let math = end - start > 1 && tokens[start]!.value === '$' && tokens[end - 1]!.value === '$';
	if (math) { start += 1; end -= 1; }
	// Brace depth inside a text label's \ensuremath{...}, which reads as math; 0 outside it.
	let ensured = 0, opening: Token | undefined, previous: Token | undefined;
	let out = '', refused = false, word = false;
	for (let i = start; i < end; i += 1) {
		const token = tokens[i]!;
		if (previous !== undefined) {
			// TeX's reading rules: a run of blanks and line ends is one space, a line's
			// leading blanks are skipped, and a comment takes its line end with it.
			let comment = false, lineStart = false, space = false;
			for (let j = previous.end; j < token.start; j += 1) {
				const ch = source.charCodeAt(j);
				if (ch === 37) comment = true;
				else if (ch === 10 || ch === 13) { if (!comment) space = true; comment = false; lineStart = true; if (ch === 13 && source.charCodeAt(j + 1) === 10) j += 1; }
				else if (!comment && !lineStart) space = true;
			}
			// TeX ignores blanks in math; core would draw them.
			if (space && !math) { word = false; out += ' '; }
		}
		previous = token;
		if (token === opening) continue;
		if (ensured && !(ensured += +(token.value === '{') - +(token.value === '}'))) { math = false; continue; }
		if (token.kind === 'command') {
			// Core draws every letter upright, so \mathrm adds nothing; in math, \ensuremath is a no-op. Both keep their group
			// and need an argument, as in TeX; \ensuremath a braced one, which a text label reads as math.
			const next = i + 1 < end ? tokens[i + 1]!.value : undefined;
			if (math && token.value === '\\mathrm') {
				if (next === undefined || next === '}') { syntax(diagnostics, 'an argument after \\mathrm', token); refused = true; }
				continue;
			}
			if (token.value === '\\ensuremath') {
				if (next !== '{') { syntax(diagnostics, 'a braced argument after \\ensuremath', token); refused = true; }
				else if (!math) { math = true; ensured = 1; opening = tokens[i + 1]; }
				continue;
			}
			if (math && token.value.length === 2 && ',;: '.includes(token.value[1]!)) { out += ' '; word = false; }
			else if (math && token.value === '\\surd') { out += '\\sqrt'; word = true; }
			else if (math && COMMANDS.has(token.value.slice(1))) { out += token.value; word = true; }
			else { unsupported(diagnostics, `Label command ${token.value}`, token); refused = true; }
			continue;
		}
		for (const c of token.value) {
			const code = c.charCodeAt(0);
			const ascii = (code | 32) >= 97 && (code | 32) <= 122;
			if (ascii || code >= 48 && code <= 57 || " .,-+/():'°×÷±∓·≤≥≠≈∞√∝∠→←↔⇒".includes(c) || math && '{}_^'.includes(c) || code >= 128 && UNICODE_ALNUM.test(c)) {
				// Core reads a control word up to the next non-letter: \mu then F must not become \muF.
				if (word && ascii) out += '{}';
				out += c; word = false;
			}
			else { unsupported(diagnostics, `Label character ${c}`, token); refused = true; }
		}
	}
	// A label left empty only because its content was refused is not also an empty label.
	if (out.length === 0) { if (!refused) syntax(diagnostics, 'a non-empty label', tokens[0]!); return undefined; }
	return out;
}
