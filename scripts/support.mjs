/**
 * The support matrix (#49): what this release does with every name CircuiTikZ 1.8.7 has.
 *
 *   bun run support           writes support/matrix.json and the README block
 *   bun run support --check   fails if either is stale, or on any problem below
 *
 * Nothing here is hand-copied from the converter. Each supported name is run through `convertCircuitikz` in a small
 * circuit, so its part, its terminals at the start and end of the path, what each environment changes, `invert` and its
 * label come from what the converter emits. support/inventory.json says, for every name, what a reviewer decided:
 * `exact`, `presentation` (with what is not drawn), `rejected` (with the issue that decided it) or `unassessed`. The
 * generator fails when the converter disagrees with a review, when a supported name has no conformance fixture, when a name
 * is in two rows of the converter's table or is no CircuiTikZ 1.8.7 name, and when a part, a type or a terminal is
 * missing from a vendored core contract, or that contract is not the release's or lies outside the peer range.
 *
 * It imports `src` directly, so it runs under Bun, and it is dev-only: nothing under support/ or scripts/ reaches the
 * package (R-2.1.2, R-8.5).
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITIONS, NODES } from '../src/components.ts';
import { Diagnostics } from '../src/diagnostics.ts';
import { convertCircuitikz } from '../src/index.ts';
import { scan, textOf } from '../src/lexer.ts';

const STATUSES = ['exact', 'presentation', 'rejected', 'unassessed'];
const SUPPORTED = new Set(['exact', 'presentation']);
const START = '<!-- support-matrix:start -->', END = '<!-- support-matrix:end -->';
const ARROWS = { v: 'voltage', i: 'current' };

const wrap = (options, body) => `\\begin{circuitikz}${options ? `[${options}]` : ''}\n${body}\n\\end{circuitikz}`;
const show = (scope, text) => scope === 'node' ? `node[${text}]` : scope === 'to' ? `to[${text}]` : scope === 'draw' ? `\\draw[${text}]` : `\\begin{circuitikz}[${text}]`;
const errorOf = (result) => result.diagnostics.find((d) => d.severity === 'error')?.message;
const messagesOf = (result, severity) => result.diagnostics.filter((d) => d.severity === severity).map((d) => d.message);

/** The index of the first `stop` in `text` from `start` at the top level: not inside braces or math, where a `$` after
 * an odd run of backslashes is a dollar sign, not math. */
export function topLevel(text, start, stop) {
	let depth = 0, math = false, slashes = 0, at = start;
	for (; at < text.length; at += 1) {
		const char = text[at];
		if (char === stop && depth === 0 && !math) break;
		if (char === '{') depth += 1;
		else if (char === '}') depth -= 1;
		else if (char === '$' && slashes % 2 === 0) math = !math;
		slashes = char === '\\' ? slashes + 1 : 0;
	}
	return at;
}

/** The items of an option list, split at its top-level commas as pgfkeys does. */
export function itemsOf(list) {
	const items = [];
	for (let start = 0; start <= list.length;) {
		const end = topLevel(list, start, ',');
		items.push(list.slice(start, end).trim().replace(/\s*=\s*/, '='));
		start = end + 1;
	}
	return items.filter((item) => item.length > 0);
}

/** The text with what a `%` comments out (a `%` after an even run of backslashes) blanked, not cut: nothing moves. */
export const blankComments = (tex) => tex.replace(/(^|[^\\])((?:\\\\)*)(%.*)$/gm, (_, before, slashes, comment) => before + slashes + ' '.repeat(comment.length));

/** Each `to[...]` and `node[...]` option list of a TeX source, as `{ scope, start, end, items }`, where `start` and `end`
 * bound the list inside its brackets, in `tex` itself, and the items are written as the converter's lexer reads them: with a
 * name that a comment splits joined, and several blanks as one. A node's lists may follow its name and its `at (...)`, and
 * `\to` is an arrow. */
export function optionLists(tex) {
	const text = blankComments(tex);
	const lists = [], word = /(?<!\\)\bto(?=\s*\[)|\bnode\b/g;
	for (let match; (match = word.exec(text)) !== null;) {
		const open = /\s*(?:at\s*)?([[(])/y;
		open.lastIndex = word.lastIndex;
		for (let next; (next = open.exec(text)) !== null;) {
			const start = open.lastIndex, end = topLevel(text, start, next[1] === '[' ? ']' : ')');
			if (next[1] === '[') lists.push({ scope: match[0], start, end, items: itemsOf(textOf(scan(tex.slice(start, end).trimStart(), new Diagnostics(false)))) });
			open.lastIndex = word.lastIndex = end + 1;
			if (match[0] === 'to') break;
		}
	}
	return lists;
}

/** Which fixtures use each `to[...]` and `node[...]` key, as `scope:key` → sorted fixture ids, and each name with each
 * key=value of its list, as `scope:name, key=value`. */
export function fixtureUses(cases) {
	const uses = {};
	const add = (key, id) => { const found = (uses[key] ??= []); if (!found.includes(id)) found.push(id); };
	for (const { id, tex } of cases) {
		for (const { scope, items } of optionLists(tex)) {
			for (const item of items) add(`${scope}:${item.split('=')[0]}`, id);
			for (const name of items.filter((item) => !item.includes('='))) for (const setting of items.filter((item) => item.includes('='))) add(`${scope}:${name}, ${setting}`, id);
		}
	}
	return uses;
}

/** The options of an emitted part, `name=value` each, where a quoted value may hold spaces. */
const optionsOf = (list) => list.match(/[^\s=]+=(?:"(?:[^"\\]|\\.)*"|\S*)|\S+/g) ?? [];

/** The parts of an emitted document, in order, and its connections. */
function documentOf(source) {
	const [declarations, connections = ''] = source.trimEnd().split('\n\n');
	const parts = declarations.split('\n').map((line) => {
		const [, kind, id, label, options = ''] = /^([a-z][a-z-]*):(\S+)(?: ("(?:[^"\\]|\\.)*"))? at \([^)]*\)(?: #[a-z]+)?(?: \[([^\]]*)\])?$/.exec(line);
		const kept = optionsOf(options).filter((option) => !option.startsWith('orientation='));
		return { id, label, target: kept.length > 0 ? `${kind} [${kept.join(' ')}]` : kind };
	});
	const links = connections.split('\n').filter((line) => line.endsWith('[ortho]')).map((line) => /^(\S+)\.(\S+) -> (\S+)\.(\S+)/.exec(line).slice(1));
	const direct = (id, other) => {
		const link = links.find(([a, , b]) => (a === id && b === other) || (a === other && b === id));
		return link === undefined ? undefined : link[0] === id ? link[1] : link[3];
	};
	const poles = parts.filter((part) => part.target === 'testpoint');
	/** The port of `id` on the connection that joins it to `other`, or to the test point between them. */
	const port = (id, other) => direct(id, other) ?? poles.filter((pole) => direct(pole.id, other) !== undefined).map((pole) => direct(id, pole.id))[0];
	return { parts, port, poles };
}

/** Convert a node in a small circuit: a wire leads to a resistor from each of its `pins`, or from its point if it has none.
 * A dot is no part, so it is read where two wires cross, as the junction it makes of them. */
function probeNode(convert, form, pins, environment, command) {
	const node = `${command} (0,0) node[${form}]`;
	const bodies = pins.length > 0 ? pins.map((pin) => `${node} (x) {} (x.${pin}) -- ++(3,3) to[R] ++(2,0);`) : [`${node}{} to[R] (2,0);`];
	const results = bodies.map((body) => convert(wrap(environment, body))), failed = results.find((result) => !result.ok);
	const warnings = messagesOf(failed ?? results[0], 'warning');
	if (failed !== undefined) return { error: errorOf(failed), errors: messagesOf(failed, 'error'), warnings };
	const [{ parts: [part, end] }] = results.map((result) => documentOf(result.source));
	if (end === undefined) {
		const crossed = convert(wrap(environment, `${node}{};\n\\draw (-3,0) to[R] (-1,0) -- (1,0) to[R] (3,0);\n\\draw (0,3) to[R] (0,1) -- (0,-1) to[R] (0,-3);`));
		const { parts, port } = documentOf(crossed.source), { id, target } = parts.at(-1);
		return { target, terminals: [port(id, parts[0].id)], warnings: messagesOf(crossed, 'warning') };
	}
	const reached = results.map((result) => { const { parts, port } = documentOf(result.source); return port(parts[0].id, parts[1].id); });
	return { target: part.target, label: part.label, terminals: [...new Set(reached)], ...(pins.length > 0 && { anchors: Object.fromEntries(pins.map((pin, i) => [pin, reached[i]])) }), warnings };
}

/** Convert one form in a small circuit and read its part, its label and its terminals at the start and end of the path,
 * with the diagnostics. */
function probe({ convert, nodes }, scope, form, environment = '', draw = '') {
	const command = draw ? `\\draw[${draw}]` : '\\draw';
	if (scope === 'node') return probeNode(convert, form, Object.hasOwn(nodes, itemsOf(form)[0]) ? nodes[itemsOf(form)[0]] : [], environment, command);
	const result = convert(wrap(environment, `${command} (0,0) to[R] (0,2) to[${form}] (2,2) to[R] (2,0);`));
	const warnings = messagesOf(result, 'warning');
	if (!result.ok) return { error: errorOf(result), errors: messagesOf(result, 'error'), warnings };
	const mark = result.source.match(/^(?:voltage|current) .+$/m)?.[0];
	const { parts: drawn, port, poles } = documentOf(result.source), parts = drawn.filter((part) => !poles.includes(part));
	if (parts.length === 2) return { target: port(parts[0].id, parts[1].id) === undefined ? 'nothing' : 'wire', terminals: [], warnings, mark };
	const [first, middle, last] = parts;
	return { target: middle.target, label: middle.label, terminals: [port(middle.id, first.id), port(middle.id, last.id)], poles: poles.length, warnings, mark };
}

/** What `invert` does to a form whose terminals are `terminals`. */
const invertOf = (inverted, terminals) => inverted.error !== undefined ? 'refused' : JSON.stringify(inverted.terminals) === JSON.stringify([...terminals].reverse()) ? 'swaps' : 'keeps';

/** A probe as one line: the part with its label and options, its terminals, and the test points its poles add. */
const emitted = (found) => `${found.label === undefined ? found.target : found.target.replace(/^\S+/, (kind) => `${kind} ${found.label}`)}${found.terminals.length > 0 ? `, ${found.terminals.join(' → ')}` : ''}${found.mark ? `, ${found.mark}` : ''}${found.poles > 0 ? `, ${found.poles} testpoint${found.poles > 1 ? 's' : ''}` : ''}`;

/** What one form converts to, with `invert`, with `NAME=text` and under every environment option the inventory marks
 * exact. A refusal comes back as `error`, with the environment it was under; a label whose text is lost is a problem. */
function describe(repo, scope, name, form, labelKey, problems) {
	const text = form ? `${name}, ${form}` : name;
	const base = probe(repo, scope, text);
	if (base.error !== undefined) return base;
	const described = { target: base.target, terminals: base.terminals };
	const node = scope === 'node';
	if (base.anchors !== undefined) described.anchors = base.anchors;
	if (!node) described.invert = invertOf(probe(repo, scope, `${text}, invert`), base.terminals);
	const environments = {};
	for (const option of repo.inventory.options) {
		if (option.scope !== 'environment' || option.status !== 'exact') continue;
		const changed = probe(repo, scope, text, option.example);
		if (changed.error !== undefined) return { ...changed, under: option.example };
		const difference = {};
		if (changed.target !== base.target) difference.target = changed.target;
		if (JSON.stringify(changed.terminals) !== JSON.stringify(base.terminals)) difference.terminals = changed.terminals;
		const invert = node ? undefined : invertOf(probe(repo, scope, `${text}, invert`, option.example), changed.terminals);
		if (invert !== described.invert) difference.invert = invert;
		if (Object.keys(difference).length > 0) environments[option.example] = difference;
	}
	if (Object.keys(environments).length > 0) described.environments = Object.fromEntries(Object.entries(environments).sort(([a], [b]) => a < b ? -1 : 1));
	if (node) return described;
	const labelled = repo.convert(wrap('', `\\draw (0,0) to[${name}=x${form ? `, ${form}` : ''}] (2,0);`));
	if (labelled.ok && !/ "x" /.test(labelled.source)) problems.push(`${show(scope, `${name}=x${form ? `, ${form}` : ''}`)} is accepted, but the converter drops the text x.`);
	/* The text goes inside the symbol, as in to[inline not=x], so it is no label. */
	if (labelKey === undefined) return described;
	if (!labelled.ok) { described.label = { key: labelKey, status: 'rejected', diagnostics: messagesOf(labelled, 'error') }; return described; }
	described.label = ARROWS[labelKey[0]] === undefined ? { key: labelKey, status: 'exact' } : { key: labelKey, status: 'presentation', note: `Core places the ${ARROWS[labelKey[0]]} reference beside the part.` };
	if (!repo.convert(wrap('', `\\draw (0,0) to[${name}=x, invert${form ? `, ${form}` : ''}] (2,0);`)).ok) described.label.invert = 'refused';
	return described;
}

const RELEASE = /^\d+\.\d+\.\d+$/;
const versionOf = (text) => text.split('.').map(Number);
/** Compare two major.minor.patch versions: negative, zero or positive. */
const compare = (a, b) => { const [x, y] = [versionOf(a), versionOf(b)]; for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/** Whether `value` is one `option` of a core contract accepts on a part whose type is `type`; undefined when the support
 * matrix cannot check that type of option. */
function accepts(option, value, type) {
	if (option.type === 'enum') return (option.valuesByType?.[type] ?? option.values).includes(value);
	if (option.type === 'integer' || option.type === 'number') return (option.type === 'integer' ? /^\d+$/ : /^\d+(?:\.\d+)?$/).test(value) && Number(value) >= option.min && Number(value) <= option.max;
	if (option.type === 'text') return (value = value.startsWith('"') ? JSON.parse(value) : value).length >= option.minLength && (option.maxLength === undefined || value.length <= option.maxLength);
	return undefined;
}

/** Every problem a target has against one core contract. */
function targetProblems(where, target, terminals, contract) {
	if (target === 'wire' || target === 'nothing') return [];
	const [, kind, list = ''] = /^(\S+)(?: \[(.*)\])?$/.exec(target);
	const component = contract.language.components[kind];
	const against = `core ${contract.core}`;
	if (component === undefined) return [`${where} converts to ${target}, which ${against} does not have.`];
	const problems = [];
	const options = Object.fromEntries(optionsOf(list).map((o) => { const at = o.indexOf('='); return [o.slice(0, at), o.slice(at + 1)]; }));
	for (const [name, value] of Object.entries(options)) {
		const option = component.options.find((o) => o.name === name);
		const accepted = option === undefined ? false : accepts(option, value, options.type);
		if (accepted === undefined) problems.push(`${where} converts to ${target}, whose ${name}=${value} the support matrix cannot check (type ${option.type}).`);
		else if (!accepted) problems.push(`${where} converts to ${target}, whose ${name}=${value} ${against} does not accept.`);
	}
	// Core gives terminal examples one option at a time: each option the target sets that an example varies needs its own,
	// and a terminal any of them has is the part's.
	const examples = contract.terminals.byKind[kind] ?? [];
	const keys = new Set(examples.flatMap((e) => Object.keys(e.options)));
	const set = Object.keys(options).filter((name) => keys.has(name));
	const matching = examples.filter((e) => Object.entries(e.options).every(([name, value]) => options[name] === value) && (set.length === 0 || Object.keys(e.options).length > 0));
	const covered = set.every((name) => matching.some((e) => Object.hasOwn(e.options, name)));
	if (terminals.length > 0 && (matching.length === 0 || !covered)) return [...problems, `${where} converts to ${target}, for which ${against} gives no terminal example.`];
	for (const terminal of terminals) {
		if (!matching.some((e) => e.ports.includes(terminal) || Object.hasOwn(e.aliases, terminal))) problems.push(`${where} converts to ${target}, whose terminal ${terminal} ${against} does not have.`);
	}
	return problems;
}

/** Whether limitations, if there are any, are a list of texts that say something: the matrix and the README print them all. */
const readable = (text) => typeof text === 'string' && text.trim() !== '';
const printable = (limitations) => limitations === undefined || Array.isArray(limitations) && limitations.every(readable);
const unprintable = (said, limitations) => `${said}, but has limitations ${JSON.stringify(limitations)}; use a list of texts, none of them blank.`;

/**
 * Build the matrix from a repository: `inventory`, `contracts` ({version, json, checksum}), `fixtures` (from fixtureUses),
 * `convert`, `definitions` and `nodes` (the converter's tables, each node with its anchors), `version` and `peer` (from package.json). With
 * `complete`, the inventory is the whole of CircuiTikZ 1.8.7, so every name of the converter's table must be in it.
 */
export function buildMatrix(repo, { complete }) {
	const problems = [];
	const floor = /^\^(\d+\.\d+\.\d+)$/.exec(repo.peer)?.[1];
	if (floor === undefined) problems.push(`The peer range of @schemd/core is ${JSON.stringify(repo.peer)}; the support matrix reads its floor from ^major.minor.patch alone.`);
	if (repo.contracts.length === 0) problems.push('support/core holds no core contract; vendor the one of the core in bun.lock.');
	const contracts = [];
	for (const { version, json, checksum } of repo.contracts) {
		const where = `support/core/${version}`;
		if (!RELEASE.test(version)) { problems.push(`${where} is not a release version; name each folder major.minor.patch.`); continue; }
		if (createHash('sha256').update(json).digest('hex') !== checksum) { problems.push(`${where}/schemd-contract.json does not match its .sha256; vendor both files unchanged from the core release.`); continue; }
		const contract = JSON.parse(json);
		if (contract.core !== version) { problems.push(`${where}/schemd-contract.json is the contract of core ${contract.core}; vendor it under support/core/${contract.core}.`); continue; }
		if (floor !== undefined && (versionOf(version)[0] !== versionOf(floor)[0] || compare(version, floor) < 0)) { problems.push(`${where} is outside the peer range ${repo.peer} of @schemd/core.`); continue; }
		contracts.push(contract);
	}

	const entries = [];
	for (const scope of ['to', 'node']) {
		const names = Object.keys(repo.inventory[scope]);
		names.forEach((name, i) => { if (i > 0 && !(names[i - 1] < name)) problems.push(`support/inventory.json lists ${show(scope, name)} after ${show(scope, names[i - 1])}; keep each scope sorted.`); });
		for (const name of names) {
			const review = repo.inventory[scope][name], where = show(scope, name), { status } = review;
			const said = `${where} is ${status} in support/inventory.json`;
			if (!STATUSES.includes(status)) { problems.push(`${where} has status ${JSON.stringify(status)} in support/inventory.json; use exact, presentation, rejected or unassessed.`); continue; }
			if (status === 'exact' && review.limitations !== undefined) { problems.push(`${said}, so it can have no limitations.`); continue; }
			if (!printable(review.limitations)) { problems.push(unprintable(said, review.limitations)); continue; }
			if (status === 'presentation' && !(review.limitations?.length > 0)) { problems.push(`${said}, so it needs limitations naming what is not drawn.`); continue; }
			if (status === 'rejected' && !readable(review.decision)) { problems.push(`${said}, so it needs the decision that refused it.`); continue; }
			if (!SUPPORTED.has(status)) {
				const refused = probe(repo, scope, name).errors;
				if (refused === undefined) { problems.push(`${said}, but the converter accepts it; review it.`); continue; }
				entries.push(status === 'rejected' ? { scope, name, status, decision: review.decision, diagnostics: refused } : { scope, name, status });
				continue;
			}
			if (review.with?.length === 0) { problems.push(`${where} has an empty with in support/inventory.json; list its forms or drop with.`); continue; }
			const minCore = review.minCore ?? floor;
			if (review.minCore !== undefined) {
				const wrong = !RELEASE.test(minCore) ? `has minCore ${JSON.stringify(minCore)} in support/inventory.json; use major.minor.patch.`
					: floor !== undefined && compare(minCore, floor) < 0 ? `has minCore ${minCore} in support/inventory.json, below the peer floor ${floor}.`
					: !contracts.some((c) => compare(c.core, minCore) >= 0) ? `has minCore ${minCore} in support/inventory.json, but support/core vendors no contract from ${minCore} on to check it.` : undefined;
				if (wrong !== undefined) { problems.push(`${where} ${wrong}`); continue; }
			}
			const forms = review.with ?? [''];
			const described = forms.map((form) => describe(repo, scope, name, form, review.label, problems));
			const refused = described.find((d) => d.error !== undefined);
			if (refused !== undefined) { problems.push(`${said}, but ${refused.under === undefined ? '' : `under ${show('environment', refused.under)} `}the converter refuses it: ${refused.error}`); continue; }
			const missing = new Set();
			for (const contract of contracts.filter((c) => minCore === undefined || compare(c.core, minCore) >= 0)) {
				for (const d of described) {
					for (const problem of targetProblems(where, d.target, d.terminals, contract)) missing.add(problem);
					for (const changed of Object.values(d.environments ?? {})) for (const problem of targetProblems(where, changed.target ?? d.target, changed.terminals ?? d.terminals, contract)) missing.add(problem);
				}
			}
			problems.push(...missing);
			const fixtures = repo.fixtures[`${scope}:${name}`] ?? [];
			if (fixtures.length === 0) problems.push(`${where} is ${status}, but no conformance fixture uses it.`);
			for (const form of forms.filter((f) => f !== '' && repo.fixtures[`${scope}:${name}, ${f}`] === undefined)) problems.push(`${show(scope, `${name}, ${form}`)} is ${status}, but no conformance fixture uses it.`);
			const entry = { scope, name, status };
			if (review.limitations !== undefined) entry.limitations = review.limitations;
			entry.aliases = [];
			Object.assign(entry, review.with === undefined ? described[0] : { with: Object.fromEntries(forms.map((form, i) => [form, described[i]])) });
			entry.minCore = minCore;
			entry.fixtures = fixtures;
			entries.push(entry);
		}
	}

	// Aliases: supported names whose every probe gave the same answer, with the same status and limitations.
	const behaviour = (e) => JSON.stringify([e.scope, e.status, e.limitations, e.target, e.terminals, e.environments, e.invert, e.label, e.with]);
	for (const entry of entries) if (entry.aliases !== undefined) entry.aliases = entries.filter((other) => other !== entry && other.aliases !== undefined && behaviour(other) === behaviour(entry)).map((other) => other.name);

	const options = [], rules = new Set();
	for (const option of repo.inventory.options) {
		const { scope, example, status } = option;
		if (!['to', 'node', 'draw', 'environment'].includes(scope)) { problems.push(`Option ${example} has scope ${JSON.stringify(scope)} in support/inventory.json; use to, node, draw or environment.`); continue; }
		if (rules.has(show(scope, example))) { problems.push(`Option ${show(scope, example)} is listed twice in support/inventory.json.`); continue; }
		rules.add(show(scope, example));
		if (!['exact', 'presentation', 'rejected'].includes(status)) { problems.push(`Option ${show(scope, example)} has status ${JSON.stringify(status)} in support/inventory.json; use exact, presentation or rejected.`); continue; }
		const where = `Option ${show(scope, example)} is ${status} in support/inventory.json`;
		if (!readable(status === 'rejected' ? option.decision : option.treatment)) {
			problems.push(status === 'rejected' ? `${where}, so it needs the decision that refused it.` : `${where}, so it needs a treatment saying what the converter does.`);
			continue;
		}
		if (status !== 'rejected' && typeof option.emits !== 'string') { problems.push(`${where}, so it needs emits, the part the converter writes for it.`); continue; }
		if (status !== 'presentation' && option.limitations !== undefined) { problems.push(`${where}, so it can have no limitations.`); continue; }
		if (!printable(option.limitations)) { problems.push(unprintable(where, option.limitations)); continue; }
		const on = option.on ?? 'R';
		const result = scope === 'to' || scope === 'node' ? probe(repo, scope, example) : scope === 'draw' ? probe(repo, 'to', on, '', example) : probe(repo, 'to', on, example);
		const [warning] = result.warnings;
		if (status === 'rejected' ? result.error === undefined : result.error !== undefined) { problems.push(result.error === undefined ? `${where}, but the converter accepts it.` : `${where}, but the converter refuses it: ${result.error}`); continue; }
		if (status === 'exact' && warning !== undefined) { problems.push(`${where}, but the converter gives a warning: ${warning}`); continue; }
		if (status === 'presentation' && warning === undefined && !(option.limitations?.length > 0)) { problems.push(`${where}, but the converter gives no warning and it names no limitation.`); continue; }
		if (status !== 'rejected' && emitted(result) !== option.emits) { problems.push(`${where}, which says it emits ${option.emits}, but the converter emits ${emitted(result)}.`); continue; }
		const out = { scope, example, status };
		if (option.on !== undefined) out.on = option.on;
		if (status === 'rejected') out.decision = option.decision;
		else {
			out.treatment = option.treatment;
			if (option.limitations !== undefined) out.limitations = option.limitations;
			out.emits = option.emits;
		}
		if (status === 'rejected' || warning !== undefined) out.diagnostics = status === 'rejected' ? result.errors : result.warnings;
		options.push(out);
	}

	if (complete) {
		const seen = new Set();
		const check = (scope, name) => {
			const where = show(scope, name), review = repo.inventory[scope][name];
			if (seen.has(where)) problems.push(`${where} names two rows of the converter's table; one name, one part.`);
			else if (review === undefined) problems.push(`${where} is in the converter's table, but it is not a CircuiTikZ 1.8.7 name in support/inventory.json.`);
			else if (!SUPPORTED.has(review.status)) problems.push(`${where} is in the converter's table, but support/inventory.json says it is ${review.status}.`);
			seen.add(where);
		};
		for (const [names] of repo.definitions) for (const name of names) check('to', name);
		for (const name of Object.keys(repo.nodes)) check('node', name);
	}

	const counts = Object.fromEntries(STATUSES.map((status) => [status, entries.filter((e) => e.status === status).length]));
	const matrix = {
		format: 1, converter: repo.version, upstream: repo.inventory.upstream,
		core: { peer: repo.peer, contracts: contracts.map((c) => c.core).sort(compare) },
		counts, entries, options
	};
	return { matrix, problems };
}

/** support/matrix.json: one entry or option per line, so a release's diff shows what changed and nothing else. */
export function serialize(matrix) {
	const { entries, options, ...head } = matrix;
	const list = (items) => items.map((item) => `\t\t${JSON.stringify(item)}`).join(',\n');
	const top = Object.entries(head).map(([key, value]) => `\t${JSON.stringify(key)}: ${JSON.stringify(value)},`).join('\n');
	return `{\n${top}\n\t"entries": [\n${list(entries)}\n\t],\n\t"options": [\n${list(options)}\n\t]\n}\n`;
}

const code = (text) => `\`${text}\``;
const cell = (text) => text.replaceAll('|', '\\|');
/** `in`, `in 1`: `in1`; `out`: `out1`, for a node with pins. */
const reaches = (anchors) => [...new Set(Object.values(anchors))].map((terminal) => `${Object.keys(anchors).filter((anchor) => anchors[anchor] === terminal).map(code).join(', ')}: ${code(terminal)}`).join('; ');
const ends = (terminals) => terminals.length === 0 ? '—' : terminals.map(code).join(' → ');

/** The README block: what the matrix says, as tables a reader can scan. */
export function renderBlock(matrix) {
	const find = (scope, name) => matrix.entries.find((e) => e.scope === scope && e.name === name);
	const answer = (scope, name, form = '') => {
		const found = find(scope, name), written = code(show(scope, form ? `${name}, ${form}` : name));
		if (found === undefined) return `| ${written} | not in CircuiTikZ ${matrix.upstream.version} | No entry; the converter refuses it. |`;
		if (found.status === 'unassessed') return `| ${written} | unassessed | Not reviewed yet; the converter refuses it. |`;
		if (found.status === 'rejected') return `| ${written} | rejected (${found.decision}) | ${cell(found.diagnostics.join(' '))} |`;
		const d = found.with?.[form] ?? found;
		return `| ${written} | ${found.status} | ${code(d.target)}, ${ends(d.terminals)} |`;
	};
	const rule = (scope, example) => {
		const found = matrix.options.find((o) => o.scope === scope && o.example === example), written = code(show(scope, example));
		if (found === undefined) return `| ${written} | not in the matrix | No rule for it. |`;
		return `| ${written} | ${found.status === 'rejected' ? `rejected (${found.decision})` : found.status} | ${cell(found.status === 'rejected' ? found.diagnostics.join(' ') : found.treatment)} |`;
	};
	const rows = [];
	const grouped = new Map();
	for (const entry of matrix.entries) {
		if (entry.aliases === undefined) continue;
		const key = JSON.stringify([entry.scope, entry.status, entry.limitations, ...entry.aliases.concat(entry.name).sort()]);
		grouped.set(key, [...(grouped.get(key) ?? []), entry]);
	}
	for (const group of grouped.values()) {
		const [first] = group;
		const forms = first.with === undefined ? [['', first]] : Object.entries(first.with);
		const target = forms.map(([form, d]) => `${code(d.target)}${form ? ` with ${code(form)}` : ''}`).join('; ');
		const terminals = forms.map(([, d]) => d.anchors === undefined ? ends(d.terminals) : reaches(d.anchors)).filter((t, i, all) => all.indexOf(t) === i).join('; ');
		const environments = Object.entries(first.environments ?? {}).map(([env, change]) => `${code(env)}: ${[change.target && code(change.target), change.terminals && ends(change.terminals)].filter(Boolean).join(', ')}`).join('; ');
		const labels = forms.filter(([, d]) => d.label !== undefined).map(([form, { label: l }]) => [form, `${l.status === 'exact' ? 'kept' : l.status === 'rejected' ? 'refused' : 'reference'}${l.invert === 'refused' ? '; refused with `invert`' : ''}`]);
		const label = labels.length === 0 ? '—' : labels.every(([, text]) => text === labels[0][1]) ? labels[0][1] : labels.map(([form, text]) => `${text} with ${code(form)}`).join('; ');
		const names = group.map((e) => show(e.scope, e.name)).map(code).join(', ');
		rows.push(`| ${names} | ${first.status} | ${target} | ${terminals} | ${environments} | ${label} | ${cell((first.limitations ?? []).join(' '))} |`);
	}
	const byDecision = new Map();
	for (const entry of matrix.entries.filter((e) => e.status === 'rejected')) byDecision.set(entry.decision, [...(byDecision.get(entry.decision) ?? []), code(show(entry.scope, entry.name))]);
	const count = (status, scope) => matrix.entries.filter((e) => e.status === status && e.scope === scope).length;
	return [
		START,
		'<!-- Generated by `bun run support` from support/inventory.json and the converter; edit those, not this block. -->',
		'',
		`Every name CircuiTikZ ${matrix.upstream.version} (${code(matrix.upstream.revision)}) has, as this release converts it, checked against @schemd/core ${matrix.core.contracts.join(', ')}. **exact** converts and draws as CircuiTikZ does. **presentation** converts with the same connections, but something visible is drawn differently or not at all. **rejected** is refused by a decision in the issue named. **unassessed** is refused because nobody has reviewed it yet. The status is the part's own drawing without ${code('invert')}, whose own row says what can look different; what happens to ${code('NAME=text')} is in its own column, where **reference** means a separate voltage or current mark. Each name's ${code('invert')}, ${code('minCore')} and ${code('fixtures')} are in support/matrix.json only.`,
		'',
		'| Status | `to[...]` names | `node[...]` names |',
		'| --- | --- | --- |',
		...['exact', 'presentation', 'rejected', 'unassessed'].map((status) => `| ${status} | ${count(status, 'to')} | ${count(status, 'node')} |`),
		'',
		'| You write | Status | What the converter does |',
		'| --- | --- | --- |',
		answer('to', 'R'),
		answer('to', 'european resistor'),
		answer('to', 'rmeter', 't=A'),
		rule('environment', 'european'),
		answer('to', 'vR'),
		answer('to', 'thR'),
		answer('to', 'Resistor'),
		'',
		'| Names | Status | schemd | Start → end | Environment | `NAME=text` | Not drawn as in CircuiTikZ |',
		'| --- | --- | --- | --- | --- | --- | --- |',
		...rows,
		'',
		'| Rejected | Decision |',
		'| --- | --- |',
		...[...byDecision].map(([decision, names]) => `| ${names.join(', ')} | ${decision} |`),
		'',
		'| Option | Status | Treatment or decision |',
		'| --- | --- | --- |',
		...matrix.options.map((o) => `| ${code(show(o.scope, o.example))} | ${o.status} | ${cell(o.decision ?? [o.treatment, ...(o.limitations ?? [])].join(' '))} |`),
		END
	].join('\n');
}

/** Put `block` between the README's markers. */
export function replaceBlock(readme, block) {
	const start = readme.indexOf(START), end = readme.indexOf(END);
	if (start < 0 || end < start) throw new Error(`README.md has no ${START} … ${END} block.`);
	return readme.slice(0, start) + block + readme.slice(end + END.length);
}

/** Everything the generator reads from a checkout at `root`. */
export async function loadRepository(root) {
	const read = (path) => readFile(join(root, path), 'utf8');
	const folders = async (path) => (await readdir(join(root, path), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
	const versions = await folders('support/core');
	const contracts = await Promise.all(versions.map(async (version) => ({
		version, json: await read(`support/core/${version}/schemd-contract.json`), checksum: (await read(`support/core/${version}/schemd-contract.json.sha256`).catch(() => '')).split(/\s/)[0]
	})));
	const ids = await folders('tests/fixtures/conformance');
	const fixtures = fixtureUses(await Promise.all(ids.map(async (id) => ({ id, tex: await read(`tests/fixtures/conformance/${id}/input.tex`) }))));
	const manifest = JSON.parse(await read('package.json'));
	return {
		inventory: JSON.parse(await read('support/inventory.json')), contracts, fixtures, convert: convertCircuitikz,
		definitions: DEFINITIONS, nodes: Object.fromEntries(Object.entries(NODES).map(([name, { pins }]) => [name, Object.keys(pins ?? {})])), version: manifest.version, peer: manifest.peerDependencies['@schemd/core']
	};
}

/** Write or check support/matrix.json and the README block of the checkout at `root`; returns the exit status. */
export async function main(root, args, print) {
	if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) { print('Usage: bun scripts/support.mjs [--check]'); return 2; }
	const { matrix, problems } = buildMatrix(await loadRepository(root), { complete: true });
	if (problems.length > 0) { for (const problem of problems) print(problem); return 1; }
	const json = serialize(matrix), readme = await readFile(join(root, 'README.md'), 'utf8');
	const updated = replaceBlock(readme, renderBlock(matrix));
	if (args[0] === '--check') {
		const stale = [];
		if (json !== await readFile(join(root, 'support/matrix.json'), 'utf8').catch(() => '')) stale.push('support/matrix.json is stale; run bun run support.');
		if (updated !== readme) stale.push('The README block is stale; run bun run support.');
		for (const line of stale) print(line);
		if (stale.length === 0) print('support/matrix.json and the README block are up to date.');
		return stale.length === 0 ? 0 : 1;
	}
	await writeFile(join(root, 'support/matrix.json'), json);
	await writeFile(join(root, 'README.md'), updated);
	print('Wrote support/matrix.json and the README block.');
	return 0;
}

if (import.meta.main) process.exitCode = await main(fileURLToPath(new URL('..', import.meta.url)), process.argv.slice(2), (line) => console.log(line));
