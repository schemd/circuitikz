/**
 * The support matrix (#49): what this release does with every name CircuiTikZ 1.8.7 declares.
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
import { DEFINITIONS, GROUNDS } from '../src/components.ts';
import { convertCircuitikz } from '../src/index.ts';

const STATUSES = ['exact', 'presentation', 'rejected', 'unassessed'];
const SUPPORTED = new Set(['exact', 'presentation']);
const START = '<!-- support-matrix:start -->', END = '<!-- support-matrix:end -->';
const ARROWS = { v: 'voltage', i: 'current' };

const wrap = (options, body) => `\\begin{circuitikz}${options ? `[${options}]` : ''}\n${body}\n\\end{circuitikz}`;
const show = (scope, text) => scope === 'node' ? `node[${text}]` : scope === 'to' ? `to[${text}]` : scope === 'draw' ? `\\draw[${text}]` : `\\begin{circuitikz}[${text}]`;
const errorOf = (result) => result.diagnostics.find((d) => d.severity === 'error')?.message;
const messagesOf = (result, severity) => result.diagnostics.filter((d) => d.severity === severity).map((d) => d.message);

/** Split an option list at its top-level commas, as pgfkeys does: not inside braces or math. */
function keysOf(list) {
	const keys = [];
	let depth = 0, math = false, current = '';
	for (const char of `${list},`) {
		if (char === ',' && depth === 0 && !math) { keys.push(current.split('=')[0].trim()); current = ''; continue; }
		if (char === '{') depth += 1;
		else if (char === '}') depth -= 1;
		else if (char === '$') math = !math;
		current += char;
	}
	return keys.filter((key) => key.length > 0);
}

/** Each `to[...]` and `node[...]` option list of a TeX source, as [scope, list], skipping what `%` comments out and
 * reading past a `]` inside braces or math. */
function optionLists(tex) {
	const text = tex.replace(/(^|[^\\])%.*$/gm, '$1');
	const lists = [];
	for (const match of text.matchAll(/\b(to|node)\[/g)) {
		let depth = 0, math = false, end = match.index + match[0].length;
		for (; end < text.length; end += 1) {
			const char = text[end];
			if (char === ']' && depth === 0 && !math) break;
			if (char === '{') depth += 1;
			else if (char === '}') depth -= 1;
			else if (char === '$') math = !math;
		}
		lists.push([match[1], text.slice(match.index + match[0].length, end)]);
	}
	return lists;
}

/** Which fixtures use each `to[...]` and `node[...]` key, as `scope:key` → sorted fixture ids. */
export function fixtureUses(cases) {
	const uses = {};
	for (const { id, tex } of cases) {
		for (const [scope, list] of optionLists(tex)) {
			for (const key of keysOf(list)) {
				const found = (uses[`${scope}:${key}`] ??= []);
				if (!found.includes(id)) found.push(id);
			}
		}
	}
	return uses;
}

/** The parts of an emitted document, in order, and its connections. */
function documentOf(source) {
	const [declarations, connections = ''] = source.trimEnd().split('\n\n');
	const parts = declarations.split('\n').map((line) => {
		const [, kind, id, options = ''] = /^([a-z][a-z-]*):(\S+)(?: "(?:[^"\\]|\\.)*")? at \([^)]*\)(?: #[a-z]+)?(?: \[([^\]]*)\])?$/.exec(line);
		const kept = options.split(' ').filter((option) => option.length > 0 && !option.startsWith('orientation='));
		return { id, target: kept.length > 0 ? `${kind} [${kept.join(' ')}]` : kind };
	});
	const links = connections.split('\n').filter((line) => line.length > 0).map((line) => /^(\S+)\.(\S+) -> (\S+)\.(\S+)/.exec(line).slice(1));
	/** The port of `id` on the connection that joins it to `other`. */
	const port = (id, other) => {
		const link = links.find(([a, , b]) => (a === id && b === other) || (a === other && b === id));
		return link === undefined ? undefined : link[0] === id ? link[1] : link[3];
	};
	return { parts, port };
}

/** Convert one form in a small circuit and read its part and its terminals at the start and end of the path. */
function probe(convert, scope, form, environment = '') {
	if (scope === 'node') {
		const result = convert(wrap(environment, `\\draw (0,0) node[${form}]{} to[R] (2,0);`));
		if (!result.ok) return { error: errorOf(result), errors: messagesOf(result, 'error') };
		const { parts, port } = documentOf(result.source);
		return { target: parts[0].target, terminals: [port(parts[0].id, parts[1].id)] };
	}
	const result = convert(wrap(environment, `\\draw (0,0) to[R] (0,2) to[${form}] (2,2) to[R] (2,0);`));
	if (!result.ok) return { error: errorOf(result), errors: messagesOf(result, 'error') };
	const { parts, port } = documentOf(result.source);
	if (parts.length === 2) return { target: port(parts[0].id, parts[1].id) === undefined ? 'nothing' : 'wire', terminals: [] };
	const [first, middle, last] = parts;
	return { target: middle.target, terminals: [port(middle.id, first.id), port(middle.id, last.id)] };
}

/** What one form converts to, under every environment option the inventory marks exact. */
function describe(repo, scope, name, form, labelKey) {
	const text = form ? `${name}, ${form}` : name;
	const base = probe(repo.convert, scope, text);
	if (base.error !== undefined) return base;
	const described = { target: base.target, terminals: base.terminals };
	const environments = {};
	for (const option of repo.inventory.options) {
		if (option.scope !== 'environment' || option.status !== 'exact') continue;
		const changed = probe(repo.convert, scope, text, option.example);
		const difference = {};
		if (changed.target !== base.target) difference.target = changed.target;
		if (JSON.stringify(changed.terminals) !== JSON.stringify(base.terminals)) difference.terminals = changed.terminals;
		if (Object.keys(difference).length > 0) environments[option.example] = difference;
	}
	if (Object.keys(environments).length > 0) described.environments = Object.fromEntries(Object.entries(environments).sort(([a], [b]) => a < b ? -1 : 1));
	if (scope === 'node') return described;
	const inverted = probe(repo.convert, scope, `${text}, invert`);
	described.invert = inverted.error !== undefined ? 'refused' : JSON.stringify(inverted.terminals) === JSON.stringify([...base.terminals].reverse()) ? 'swaps' : 'keeps';
	const labelled = repo.convert(wrap('', `\\draw (0,0) to[${name}=x${form ? `, ${form}` : ''}] (2,0);`));
	if (!labelled.ok) described.label = { key: labelKey, status: 'rejected', diagnostics: messagesOf(labelled, 'error') };
	else if (ARROWS[labelKey[0]] === undefined) described.label = { key: labelKey, status: 'exact' };
	else {
		described.label = { key: labelKey, status: 'presentation', note: `CircuiTikZ draws the text with a ${ARROWS[labelKey[0]]} arrow; only the text is kept.` };
		if (!repo.convert(wrap('', `\\draw (0,0) to[${name}=x, invert${form ? `, ${form}` : ''}] (2,0);`)).ok) described.label.invert = 'refused';
	}
	return described;
}

const versionOf = (text) => text.split('.').map(Number);
const atLeast = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i]; return true; };

/** Every problem a target has against one core contract. */
function targetProblems(where, target, terminals, contract) {
	if (target === 'wire' || target === 'nothing') return [];
	const [, kind, list = ''] = /^(\S+)(?: \[(.*)\])?$/.exec(target);
	const component = contract.language.components[kind];
	const against = `core ${contract.core}`;
	if (component === undefined) return [`${where} converts to ${target}, which ${against} does not have.`];
	const problems = [];
	const options = Object.fromEntries(list.split(' ').filter((o) => o.length > 0).map((o) => o.split('=')));
	for (const [name, value] of Object.entries(options)) {
		const option = component.options.find((o) => o.name === name);
		if (option === undefined || (option.type === 'enum' && !option.values.includes(value))) problems.push(`${where} converts to ${target}, whose ${name}=${value} ${against} does not accept.`);
	}
	const examples = contract.terminals.byKind[kind] ?? [];
	const keys = new Set(examples.flatMap((e) => Object.keys(e.options)));
	const wanted = JSON.stringify(Object.fromEntries(Object.entries(options).filter(([name]) => keys.has(name)).sort()));
	const example = examples.find((e) => JSON.stringify(Object.fromEntries(Object.entries(e.options).sort())) === wanted) ?? examples.find((e) => Object.keys(e.options).length === 0);
	for (const terminal of terminals) {
		if (example === undefined || !(example.ports.includes(terminal) || Object.hasOwn(example.aliases, terminal))) problems.push(`${where} converts to ${target}, whose terminal ${terminal} ${against} does not have.`);
	}
	return problems;
}

/**
 * Build the matrix from a repository: `inventory`, `contracts` ({version, json, checksum}), `fixtures` (from fixtureUses),
 * `convert`, `definitions` and `grounds` (the converter's table), `version` and `peer` (from package.json). With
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
		if (createHash('sha256').update(json).digest('hex') !== checksum) { problems.push(`${where}/schemd-contract.json does not match its .sha256; vendor both files unchanged from the core release.`); continue; }
		const contract = JSON.parse(json);
		if (contract.core !== version) { problems.push(`${where}/schemd-contract.json is the contract of core ${contract.core}; vendor it under support/core/${contract.core}.`); continue; }
		if (floor !== undefined && (versionOf(version)[0] !== versionOf(floor)[0] || !atLeast(versionOf(version), versionOf(floor)))) { problems.push(`${where} is outside the peer range ${repo.peer} of @schemd/core.`); continue; }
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
			if (status === 'presentation' && !(review.limitations?.length > 0)) { problems.push(`${said}, so it needs limitations naming what is not drawn.`); continue; }
			if (status === 'exact' && review.limitations !== undefined) { problems.push(`${said}, so it can have no limitations.`); continue; }
			if (status === 'rejected' && typeof review.decision !== 'string') { problems.push(`${said}, so it needs the decision that refused it.`); continue; }
			if (!SUPPORTED.has(status)) {
				const refused = probe(repo.convert, scope, name).errors;
				if (refused === undefined) { problems.push(`${said}, but the converter accepts it; review it.`); continue; }
				entries.push(status === 'rejected' ? { scope, name, status, decision: review.decision, diagnostics: refused } : { scope, name, status });
				continue;
			}
			const forms = review.with ?? [''];
			const described = forms.map((form) => describe(repo, scope, name, form, review.label));
			const refused = described.find((d) => d.error !== undefined);
			if (refused !== undefined) { problems.push(`${said}, but the converter refuses it: ${refused.error}`); continue; }
			const missing = new Set();
			for (const contract of contracts) {
				for (const d of described) {
					for (const problem of targetProblems(where, d.target, d.terminals, contract)) missing.add(problem);
					for (const changed of Object.values(d.environments ?? {})) for (const problem of targetProblems(where, changed.target ?? d.target, changed.terminals ?? d.terminals, contract)) missing.add(problem);
				}
			}
			problems.push(...missing);
			const fixtures = repo.fixtures[`${scope}:${name}`] ?? [];
			if (fixtures.length === 0) problems.push(`${where} is ${status}, but no conformance fixture uses it.`);
			const entry = { scope, name, status };
			if (review.limitations !== undefined) entry.limitations = review.limitations;
			entry.aliases = [];
			Object.assign(entry, review.with === undefined ? described[0] : { with: Object.fromEntries(forms.map((form, i) => [form, described[i]])) });
			entry.minCore = floor;
			entry.fixtures = fixtures;
			entries.push(entry);
		}
	}

	// Aliases: supported names whose every probe gave the same answer, with the same status and limitations.
	const behaviour = (e) => JSON.stringify([e.scope, e.status, e.limitations, e.target, e.terminals, e.environments, e.invert, e.label, e.with]);
	for (const entry of entries) if (entry.aliases !== undefined) entry.aliases = entries.filter((other) => other !== entry && other.aliases !== undefined && behaviour(other) === behaviour(entry)).map((other) => other.name);

	const options = [];
	for (const option of repo.inventory.options) {
		const { scope, example, status } = option;
		if (!['to', 'draw', 'environment'].includes(scope)) { problems.push(`Option ${example} has scope ${JSON.stringify(scope)} in support/inventory.json; use to, draw or environment.`); continue; }
		if (!['exact', 'presentation', 'rejected'].includes(status)) { problems.push(`Option ${show(scope, example)} has status ${JSON.stringify(status)} in support/inventory.json; use exact, presentation or rejected.`); continue; }
		const where = `Option ${show(scope, example)} is ${status} in support/inventory.json`;
		if (status === 'rejected' ? typeof option.decision !== 'string' : typeof option.treatment !== 'string') {
			problems.push(status === 'rejected' ? `${where}, so it needs the decision that refused it.` : `${where}, so it needs a treatment saying what the converter does.`);
			continue;
		}
		const input = scope === 'to' ? wrap('', `\\draw (0,0) to[${example}] (2,0);`) : scope === 'draw' ? wrap('', `\\draw[${example}] (0,0) to[R] (2,0);`) : wrap(example, '\\draw (0,0) to[R] (2,0);');
		const result = repo.convert(input);
		const warning = messagesOf(result, 'warning')[0];
		if (status === 'rejected' ? result.ok : !result.ok) { problems.push(result.ok ? `${where}, but the converter accepts it.` : `${where}, but the converter refuses it: ${errorOf(result)}`); continue; }
		if (status === 'exact' && warning !== undefined) { problems.push(`${where}, but the converter gives a warning: ${warning}`); continue; }
		if (status === 'presentation' && warning === undefined) { problems.push(`${where}, but the converter gives no warning.`); continue; }
		const out = { scope, example, status };
		if (status === 'rejected') out.decision = option.decision; else out.treatment = option.treatment;
		if (status !== 'exact') out.diagnostics = messagesOf(result, status === 'rejected' ? 'error' : 'warning');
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
		for (const name of repo.grounds) check('node', name);
	}

	const counts = Object.fromEntries(STATUSES.map((status) => [status, entries.filter((e) => e.status === status).length]));
	const matrix = {
		format: 1, converter: repo.version, upstream: repo.inventory.upstream,
		core: { peer: repo.peer, contracts: contracts.map((c) => c.core).sort((a, b) => atLeast(versionOf(a), versionOf(b)) ? 1 : -1) },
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
		const terminals = forms.map(([, d]) => ends(d.terminals)).filter((t, i, all) => all.indexOf(t) === i).join('; ');
		const environments = Object.entries(first.environments ?? {}).map(([env, change]) => `${code(env)}: ${[change.target && code(change.target), change.terminals && ends(change.terminals)].filter(Boolean).join(', ')}`).join('; ');
		const label = forms.map(([, d]) => d.label).filter(Boolean).map((l) => l.status === 'exact' ? 'kept' : l.status === 'rejected' ? 'refused' : `text only${l.invert === 'refused' ? '; refused with `invert`' : ''}`)[0] ?? '—';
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
		`Every name CircuiTikZ ${matrix.upstream.version} (${code(matrix.upstream.revision)}) declares, as this release converts it, checked against @schemd/core ${matrix.core.contracts.join(', ')}. **exact** converts and draws as CircuiTikZ does. **presentation** converts with the same connections, but something visible is drawn differently or not at all. **rejected** is refused by a decision in the issue named. **unassessed** is refused because nobody has reviewed it yet.`,
		'',
		'| Status | `to[...]` names | `node[...]` shapes |',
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
		...matrix.options.map((o) => `| ${code(show(o.scope, o.example))} | ${o.status} | ${cell(o.treatment ?? o.decision)} |`),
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
		definitions: DEFINITIONS, grounds: Object.keys(GROUNDS), version: manifest.version, peer: manifest.peerDependencies['@schemd/core']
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
