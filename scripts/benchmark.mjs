/**
 * The compatibility benchmark (#48): how often a whole circuit found outside this repository converts with the
 * connectivity a reviewer read on its CircuiTikZ render.
 *
 *   bun run benchmark           writes benchmark/baseline.json
 *   bun run benchmark --check   fails if it is stale, or on any problem below
 *
 * Each case is benchmark/<family>/<id>/ with `input.tex`, the environment exactly as found, and `meta.json`: where it
 * came from, its licence, the CircuiTikZ it was reviewed against, its family and split, what the reviewer read, and
 * `connectivity`, the nets written from the render with R-5.3.3's IDs. A case with parts unmapped in @schemd/circuitikz (no
 * agreed R-4.4.1 mapping yet) lists them in `unmapped` instead, and an input CircuiTikZ itself cannot draw says why in
 * `excluded`: one of the three, never two.
 *
 * A case passes only when it converts and core's netlist of the result has the reviewed nets. Refusals and geometry
 * errors stay in the denominator. Every case that passes gets a negative control, `invert` turned on one polar part, which
 * must not keep the reviewed nets. The split is the SHA-256 of the normalised input, one case in five held out, so no one
 * picks it and adding a case moves no other. The run fails on a malformed meta.json, a split that is not the hash's, a near
 * copy, a control that passes, or a case that converts without nets.
 *
 * It imports `src` directly, so it runs under Bun, and it is dev-only: nothing under benchmark/ or scripts/ reaches the
 * package (R-2.1.2, R-8.5).
 */
import { buildNetlist, compileSchematic } from '@schemd/core';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITIONS, NODES, isPole } from '../src/components.ts';
import { Diagnostics } from '../src/diagnostics.ts';
import { canonical, connectivityDifference, connectivityOf, convertCircuitikz } from '../src/index.ts';
import { scan, textOf } from '../src/lexer.ts';
import { parse } from '../src/parser.ts';
import inventory from '../support/inventory.json' with { type: 'json' };
import { blankComments, itemsOf, optionLists } from './support.mjs';

const HEADLINE = ['passive', 'source', 'analog', 'digital'];
const FAMILIES = [...HEADLINE, 'exe'];
const FIELDS = ['source', 'licence', 'upstream', 'family', 'split', 'reviewed'];
/** The parts the converter maps, written as `partsOf` writes them. */
const KNOWN = new Set([...DEFINITIONS.flatMap(([names]) => names.map((name) => `to[${name}]`)), ...Object.keys(NODES).map((name) => `node[${name}]`)]);
/** What draws no part: a wire, nothing at all (R-4.4.1), and the poles that `*-*`, `-o` and the like put at a point
 * (pgfcircpath.tex lines 351-375). */
const NO_PART = new Set(['to[short]', 'to[open]', ...['circ', 'ocirc', 'diamondpole', 'odiamondpole', 'squarepole', 'osquarepole', 'rectjoinfill'].map((name) => `node[${name}]`)]);
/** The parts whose two ends differ in kind, not only in name: turning one round is a different circuit. */
const POLAR = new Set(DEFINITIONS.filter(([, d]) => ['source', 'diode', 'meter'].includes(d.kind)).flatMap(([names]) => names));
/** The parts core draws with something on one side of the path: a lever, an arrow, the arcs of a coil or a plus sign. */
const ONE_SIDED = new Set(DEFINITIONS.filter(([, d]) => d.kind === 'switch' || (d.kind === 'inductor' && d.standard !== 'iec') || ['variable', 'led', 'polarized'].includes(d.variant)).flatMap(([names]) => names));
/** The name of a key. */
const keyOf = (item) => item.split('=')[0];
/** The name an item can give a part: its key, or in a node the value of `shape=`, without the braces and blanks around it. */
const nameOf = (scope, item) => scope === 'node' && keyOf(item) === 'shape' ? item.slice(item.indexOf('=') + 1).replace(/^[{ ]+|[} ]+$/g, '') : keyOf(item);
/** The name of the part an option list draws, by support/inventory.json or by the case's own `unmapped`. */
const drawnBy = ({ scope, items }, unmapped = []) => items.map((item) => nameOf(scope, item)).find((key) => Object.hasOwn(inventory[scope], key) || unmapped.includes(key));
/** What support/inventory.json says an option of `to[...]` draws otherwise than CircuiTikZ, by its key. */
const OPTION_LIMITATIONS = new Map(inventory.options.filter(({ scope, limitations }) => scope === 'to' && limitations !== undefined).map(({ example, limitations }) => [keyOf(itemsOf(example)[1]), limitations]));
/** The text without its comments and blanks, to find two copies of one input. */
const bare = (tex) => blankComments(tex).replace(/\s+/g, '');
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const round = (value) => Math.round(value * 10000) / 10000;

/** Line endings and trailing blanks never move a case. */
export const normalise = (tex) => `${tex.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').trimEnd()}\n`;

/** `holdout` for one input in five, by the first 32 bits of the SHA-256 of the normalised input. */
export function splitOf(tex) {
	return parseInt(createHash('sha256').update(normalise(tex)).digest('hex').slice(0, 8), 16) % 5 === 0 ? 'holdout' : 'dev';
}

/** The Wilson 95% score interval of `passed` out of `total`, to four places, or null with nothing to count. */
export function wilson(passed, total) {
	if (total === 0) return null;
	const z = 1.96, p = passed / total, d = 1 + z * z / total;
	const centre = (p + z * z / (2 * total)) / d, half = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / d;
	return [round(Math.max(0, centre - half)), round(Math.min(1, centre + half))];
}

/** The parts a circuit draws, as `to[NAME]` or `node[NAME]`: the CircuiTikZ name in each option list, by
 * support/inventory.json or by the case's own `unmapped`, for a style the circuit defines itself. They stay CircuiTikZ's names: folding them by the converter's table would let the
 * converter decide what the benchmark counts. */
export function partsOf(tex, unmapped = []) {
	return optionLists(tex).flatMap((list) => {
		const name = drawnBy(list, unmapped);
		return name === undefined || NO_PART.has(`${list.scope}[${name}]`) ? [] : [`${list.scope}[${name}]`];
	});
}

/** What a converted circuit shows otherwise than CircuiTikZ does, each thing once: what support/inventory.json says of its
 * parts and options, and the converter's `warnings`. The converter's own parser reads the circuit, which it accepted, so no
 * blank or comment changes the count. `L` and `inductor` are drawn in the environment's last inductor style, and its last
 * `voltage dir` can make both programs point a voltage at the positive terminal. The last poles of a path replace the others, a
 * dot has a warning when it is not drawn, and `invert` shows only on a part with something on one side. */
export function differencesOf(tex, warnings = []) {
	const diagnostics = new Diagnostics(false), { keys: environment, statements } = parse(scan(tex, diagnostics), diagnostics);
	const coil = environment.findLast(({ name }) => name.endsWith(' inductors'))?.name.slice(0, -1) ?? 'cute inductor';
	const dir = textOf(environment.findLast(({ name }) => name === 'voltage dir')?.value ?? []);
	const limitationsOf = ({ kind, shape, keys = [] }) => {
		if (kind === 'node') return shape === 'circ' ? [] : inventory.node[shape].limitations ?? [];
		const given = keys.find(({ name }) => Object.hasOwn(inventory.to, name))?.name, name = ['L', 'inductor'].includes(given) ? coil : given;
		const pole = keys.findLast(isPole);
		const same = { invert: !ONE_SIDED.has(name), v: (name?.startsWith('battery') ? ['RP', 'EF'] : ['RP', 'old']).includes(dir) };
		return [...inventory.to[name]?.limitations ?? [], ...keys.filter((key) => !isPole(key) || key === pole).flatMap((key) => {
			// The text on the name of a source is its reference, under the key the inventory has as its label. `v^<` and the like are `v`.
			const option = key.value !== undefined && key.name === given ? inventory.to[given].label : key.name.replace(/^([vi])[_^<>]+$/, '$1');
			return same[option] ? [] : OPTION_LIMITATIONS.get(option) ?? [];
		})];
	};
	const limitations = statements.flatMap((statement) => statement.kind === 'node' ? [statement.node] : statement.elements ?? []).flatMap(limitationsOf);
	return [...new Set([...limitations, ...warnings])].sort(compare);
}

/** The candidates for a negative control: the input with `invert` turned on each polar part in order, as it is written,
 * and then with a value on the name moved to `l=`, to check the same polarity without an external reference. */
export function controlsOf(tex) {
	const polar = optionLists(tex).filter(({ items }) => items.some((item) => POLAR.has(keyOf(item))));
	const labelled = polar.map((list) => ({ ...list, items: list.items.flatMap((item) => POLAR.has(keyOf(item)) && item.includes('=') ? [keyOf(item), `l${item.slice(item.indexOf('='))}`] : [item]) }));
	return [...new Set([...polar, ...labelled].map(({ start, end, items }) => {
		const turned = items.includes('invert') ? items.filter((item) => item !== 'invert') : [...items, 'invert'];
		return tex.slice(0, start) + turned.join(', ') + tex.slice(end);
	}))];
}

const DEPENDENCIES = {
	convert: (tex) => convertCircuitikz(tex),
	connectivity: (result) => connectivityOf(buildNetlist(compileSchematic(result.source, result.fence).document))
};
const errorsOf = (result) => result.diagnostics.filter((d) => d.severity === 'error');

/** A case's row, with the error messages that stopped it, and what it shows otherwise when it passes. */
function evaluate(benchCase, deps) {
	const { id, family, input, meta } = benchCase;
	const row = { id, family, split: meta.split };
	if (meta.excluded !== undefined) return { row: { ...row, status: 'excluded', reason: meta.excluded }, errors: [] };
	const result = deps.convert(input);
	const errors = errorsOf(result);
	if (!result.ok) return { row: { ...row, status: 'refused', code: errors[0]?.code, message: errors[0]?.message }, errors };
	if (meta.connectivity === null) return { row: { ...row, status: 'unreviewed' }, errors };
	const difference = connectivityDifference(meta.connectivity, deps.connectivity(result));
	if (difference !== undefined) return { row: { ...row, status: 'mismatch', difference }, errors };
	const pass = { ...row, status: 'pass' };
	// The first candidate the converter accepts is the control.
	for (const candidate of controlsOf(input)) {
		const turned = deps.convert(candidate);
		pass.control = !turned.ok ? 'refused' : connectivityDifference(meta.connectivity, deps.connectivity(turned)) === undefined ? 'passed' : 'caught';
		if (turned.ok) break;
	}
	return { row: pass, errors, differences: differencesOf(input, result.diagnostics.map((d) => d.message)) };
}

/** How one case scores: `pass` (with its control `caught`, `refused` or `passed`), `mismatch`, `refused`, `unreviewed`
 * when it converts but has no nets, or `excluded`. */
export const scoreCase = (benchCase, deps = DEPENDENCIES) => evaluate(benchCase, deps).row;

function rate(rows) {
	const passed = rows.filter((row) => row.status === 'pass').length, total = rows.length;
	return { passed, total, rate: total === 0 ? null : round(passed / total), wilson: wilson(passed, total) };
}

const isText = (value) => typeof value === 'string' && value.trim().length > 0;
/** Nets as a reviewer writes them: each a list of terminals such as `R1.in`, no terminal twice. */
const isNets = (nets) => Array.isArray(nets) && nets.length > 0 && nets.every((net) => Array.isArray(net) && net.length > 0)
	&& nets.flat().every((terminal) => /^[^\s.]+\.[^\s.]+$/.test(terminal)) && new Set(nets.flat()).size === nets.flat().length;

/** What is wrong with a case on its own, before it is scored. */
function caseProblems({ id, family, input, meta }) {
	if (!FAMILIES.includes(meta.family)) return [`${id} has family ${meta.family}; use one of ${FAMILIES.join(', ')}.`];
	if (family !== meta.family) return [`${id} is in benchmark/${family}, but its meta.json says family ${meta.family}.`];
	const missing = FIELDS.find((field) => !isText(meta[field]));
	if (missing !== undefined) return [`${id} has no ${missing} in its meta.json.`];
	if (meta.split !== splitOf(input)) return [`${id} says split ${meta.split}, but its input hashes to ${splitOf(input)}.`];
	const { connectivity, unmapped, excluded } = meta;
	if (connectivity !== null && !isNets(connectivity)) return [`${id} has no nets in its connectivity: write null, or each net as a list of terminals such as R1.in, none of them twice.`];
	if (unmapped !== undefined && !(Array.isArray(unmapped) && unmapped.length > 0 && unmapped.every(isText))) return [`${id} has an unmapped that is no list of names.`];
	if (excluded !== undefined && !isText(excluded)) return [`${id} is excluded without a reason.`];
	const given = Object.entries({ connectivity: connectivity ?? undefined, unmapped, excluded }).filter(([, value]) => value !== undefined).map(([field]) => field);
	if (given.length === 0) return [`${id} has no connectivity, so it must list its unmapped names or say why it is excluded.`];
	if (given.length > 1) return [`${id} gives ${given.join(', ').replace(/, (?=\w+$)/, ' and ')}; a case has only one of them.`];
	if (unmapped === undefined) return [];
	const parts = partsOf(input, unmapped);
	const absent = unmapped.find((name) => !parts.includes(`to[${name}]`) && !parts.includes(`node[${name}]`));
	if (absent !== undefined) return [`${id} lists ${absent} in unmapped, but draws no such part.`];
	const unlisted = parts.find((part) => !KNOWN.has(part) && !unmapped.some((name) => part.endsWith(`[${name}]`)));
	return unlisted === undefined ? [] : [`${id} draws ${unlisted}, which the converter does not map, so list it in unmapped.`];
}

/** The first name in a case's `unmapped` that the converter maps now, wherever the circuit draws it. A name such as `rmeter`
 * is mapped only with one of the options support/inventory.json gives in `with`. */
function staleOf({ input, meta: { unmapped = [] } }) {
	const mapped = ({ scope, items }, name) => KNOWN.has(`${scope}[${name}]`) && (inventory[scope][name].with?.some((option) => items.includes(option)) ?? true);
	const lists = optionLists(input);
	return unmapped.find((name) => lists.every((list) => !list.items.some((item) => nameOf(list.scope, item) === name) || mapped(list, name)));
}

/** The share of the parts `cases` draw that the converter maps, and the ones it does not, most used first. */
function coverageOf(cases) {
	const parts = cases.flatMap((c) => partsOf(c.input, c.meta.unmapped)), counts = new Map();
	for (const part of parts) if (!KNOWN.has(part)) counts.set(part, (counts.get(part) ?? 0) + 1);
	const total = parts.length, recognised = parts.filter((part) => KNOWN.has(part)).length;
	return {
		recognised, total, rate: total === 0 ? null : round(recognised / total),
		unrecognised: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || compare(a.name, b.name))
	};
}

/** Each text with the cases it is in, most of them first. */
const ranked = (found, field) => [...found].map(([text, ids]) => ({ [field]: text, count: ids.length, cases: ids.sort(compare) })).sort((a, b) => b.count - a.count || compare(a[field], b[field]));

/** How many of the cases that pass show nothing otherwise than CircuiTikZ, and what the others do. */
function visualOf(passed) {
	const found = new Map();
	for (const { id, differences } of passed) for (const text of differences) found.set(text, [...(found.get(text) ?? []), id]);
	const alike = passed.filter(({ differences }) => differences.length === 0).length;
	return { alike, different: passed.length - alike, differences: ranked(found, 'difference') };
}

/** The report of every case, and the problems that fail the run. */
export function buildReport(cases, deps = DEPENDENCIES) {
	const problems = [], rows = [], scored = [], passed = [], blockers = new Map(), seen = new Map();
	for (const benchCase of cases) {
		const own = caseProblems(benchCase);
		problems.push(...own);
		if (own.length > 0) continue;
		const { row, errors, differences } = evaluate(benchCase, deps);
		rows.push(row);
		if (row.status === 'pass') passed.push({ ...row, differences });
		const stale = staleOf(benchCase);
		if (row.status === 'unreviewed') problems.push(`${row.id} converts, so write the connectivity read on its render in place of unmapped.`);
		else if (stale !== undefined) problems.push(`${row.id} lists ${stale} in unmapped, but the converter maps it; take it out, and write the nets when no other is left.`);
		if (row.status === 'refused' && errors.length === 0) problems.push(`${row.id} is refused, but no diagnostic is an error.`);
		if (row.control === 'passed') problems.push(`${row.id}: its negative control, with invert turned on one polar part, still has the reviewed nets.`);
		if (row.split === 'dev') for (const message of new Set(errors.map((error) => error.message))) blockers.set(message, [...(blockers.get(message) ?? []), row.id]);
		if (row.status !== 'excluded') scored.push(benchCase);
		const [key, same] = benchCase.meta.connectivity === null
			? [bare(benchCase.input), 'the same text, but for blanks and comments']
			: [JSON.stringify([partsOf(benchCase.input).sort(compare), canonical(benchCase.meta.connectivity)]), 'the same parts and the same nets'];
		if (seen.has(key)) problems.push(`${row.id} repeats ${seen.get(key)}: ${same}.`);
		else seen.set(key, row.id);
	}
	const counted = rows.filter((row) => row.status !== 'excluded');
	// The holdout is counted, never listed: no id, error or difference of it reaches the report.
	const dev = rows.filter((row) => row.split === 'dev'), holdout = rows.filter((row) => row.split === 'holdout');
	const bySplit = (split, families) => rate(counted.filter((row) => row.split === split && families.includes(row.family)));
	const controlled = (list, outcome) => list.filter((row) => row.control === outcome).map((row) => row.id).sort(compare);
	const coverage = (families) => {
		const of = (split) => coverageOf(scored.filter((c) => c.meta.split === split && families.includes(c.family)));
		const { unrecognised, ...counts } = of('holdout');
		return { dev: of('dev'), holdout: counts };
	};
	const visual = (families) => {
		const of = (split) => visualOf(passed.filter((row) => row.split === split && families.includes(row.family)));
		const { differences, ...counts } = of('holdout');
		return { dev: of('dev'), holdout: counts };
	};
	const report = {
		headline: { families: HEADLINE, dev: bySplit('dev', HEADLINE), holdout: bySplit('holdout', HEADLINE) },
		families: Object.fromEntries(FAMILIES.map((family) => [family, { dev: bySplit('dev', [family]), holdout: bySplit('holdout', [family]) }])),
		coverage: { headline: coverage(HEADLINE), exe: coverage(['exe']) },
		visual: { headline: visual(HEADLINE), exe: visual(['exe']) },
		mismatches: dev.filter((row) => row.status === 'mismatch').map(({ id, difference }) => ({ id, difference })).sort((a, b) => compare(a.id, b.id)),
		controls: {
			dev: { caught: controlled(dev, 'caught').length, refused: controlled(dev, 'refused'), passed: controlled(dev, 'passed') },
			holdout: { caught: controlled(holdout, 'caught').length, refused: controlled(holdout, 'refused').length, passed: controlled(holdout, 'passed').length }
		},
		blockers: ranked(blockers, 'message'),
		excluded: dev.filter((row) => row.status === 'excluded').map(({ id, reason }) => ({ id, reason })).sort((a, b) => compare(a.id, b.id)),
		cases: dev.filter((row) => row.status !== 'excluded').map(({ reason, ...row }) => row).sort((a, b) => compare(a.id, b.id))
	};
	return { report, problems };
}

/** Every case under benchmark/ of the checkout at `root`, by family and then by id. */
export async function loadBenchmark(root) {
	const folders = async (path) => (await readdir(join(root, path), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort(compare);
	const cases = [];
	for (const family of await folders('benchmark')) {
		for (const id of await folders(`benchmark/${family}`)) {
			const read = (file) => readFile(join(root, 'benchmark', family, id, file), 'utf8');
			cases.push({ id, family, input: await read('input.tex'), meta: JSON.parse(await read('meta.json')) });
		}
	}
	return cases;
}

/** Write or check benchmark/baseline.json of the checkout at `root`; returns the exit status. */
export async function main(root, args, print) {
	if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) { print('Usage: bun scripts/benchmark.mjs [--check]'); return 2; }
	const { report, problems } = buildReport(await loadBenchmark(root));
	if (problems.length > 0) { for (const problem of problems) print(problem); return 1; }
	const json = `${JSON.stringify(report, null, '\t')}\n`, path = join(root, 'benchmark/baseline.json');
	if (args[0] === '--check') {
		const fresh = json === await readFile(path, 'utf8').catch(() => '');
		print(fresh ? 'benchmark/baseline.json is up to date.' : 'benchmark/baseline.json is stale; run bun run benchmark and commit the difference.');
		return fresh ? 0 : 1;
	}
	await writeFile(path, json);
	print('Wrote benchmark/baseline.json.');
	return 0;
}

if (import.meta.main) process.exitCode = await main(fileURLToPath(new URL('..', import.meta.url)), process.argv.slice(2), (line) => console.log(line));
