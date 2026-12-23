/**
 * The compatibility benchmark (#48): how often a whole circuit found outside this repository converts with the
 * connectivity a reviewer read on its CircuiTikZ render.
 *
 *   bun run benchmark           writes benchmark/baseline.json
 *   bun run benchmark --check   fails if it is stale, or on any problem below
 *
 * Each case is benchmark/<family>/<id>/ with `input.tex`, the environment exactly as found, and `meta.json`: where it
 * came from, its licence, the CircuiTikZ it was reviewed against, its family and split, what the reviewer read, and
 * `connectivity`, the nets written from the render with R-5.3.3's IDs. A case with parts unmapped in @schemd/circuitikz (no agreed R-4.4.1 mapping yet) lists them
 * in `unmapped` instead, and an input CircuiTikZ itself cannot draw says why in `excluded`.
 *
 * A case passes only when it converts and core's netlist of the result has the reviewed nets. Refusals and geometry
 * errors stay in the denominator. Every case that passes gets a negative control, `invert` turned on its first polar
 * part, which must not keep the reviewed nets. The split is the SHA-256 of the normalised input, one case in five held
 * out, so no one picks it and adding a case moves no other. The run fails on a split that is not the hash's, a near copy,
 * a control that passes, or a case that converts without nets.
 *
 * It imports `src` directly, so it runs under Bun, and it is dev-only: nothing under benchmark/ or scripts/ reaches the
 * package (R-2.1.2, R-8.5).
 */
import { buildNetlist, compileSchematic } from '@schemd/core';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITIONS } from '../src/components.ts';
import { canonical, connectivityDifference, connectivityOf, convertCircuitikz } from '../src/index.ts';
import { itemsOf, topLevel } from './support.mjs';

const HEADLINE = ['passive', 'source', 'analog', 'digital'];
const FAMILIES = [...HEADLINE, 'exe'];
const FIELDS = ['source', 'licence', 'upstream', 'family', 'split', 'reviewed'];
const KNOWN = new Set(DEFINITIONS.flatMap(([names]) => names));
/** The parts whose two ends differ in kind, not only in name: turning one round is a different circuit. */
const POLAR = new Set(DEFINITIONS.filter(([, d]) => ['source', 'diode', 'meter'].includes(d.kind)).flatMap(([names]) => names));
const keyOf = (item) => item.split('=')[0];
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

/** Each `to[...]` of a source as [start, end, items]; `start` and `end` bound the list inside the brackets.
 * ponytail: a `to[` inside a `%` comment counts too; the inputs are read whole, so none has been seen. */
function toLists(tex) {
	const lists = [], pattern = /\bto\s*\[/g;
	for (let match; (match = pattern.exec(tex)) !== null;) {
		const start = match.index + match[0].length, end = topLevel(tex, start, ']');
		lists.push([start, end, itemsOf(tex.slice(start, end))]);
		pattern.lastIndex = end;
	}
	return lists;
}

/** The component name of each `to[...]`: its first key the converter knows, or its first key. */
export const namesOf = (tex) => toLists(tex).map(([, , items]) => keyOf(items.find((item) => KNOWN.has(keyOf(item))) ?? items[0] ?? ''));

/** The input with `invert` turned on its first polar part, or undefined when it has none. */
export function controlOf(tex) {
	const found = toLists(tex).find(([, , items]) => items.some((item) => POLAR.has(keyOf(item))));
	if (found === undefined) return undefined;
	const [start, end, items] = found;
	const turned = items.includes('invert') ? items.filter((item) => item !== 'invert') : [...items, 'invert'];
	return tex.slice(0, start) + turned.join(', ') + tex.slice(end);
}

const DEPENDENCIES = {
	convert: (tex) => convertCircuitikz(tex),
	connectivity: (result) => connectivityOf(buildNetlist(compileSchematic(result.source, result.fence).document))
};
const errorsOf = (result) => result.diagnostics.filter((d) => d.severity === 'error');

/** A case's row, with the error messages that stopped it. */
function evaluate(benchCase, deps) {
	const { id, family, input, meta } = benchCase;
	const row = { id, family, split: meta.split };
	if (meta.excluded !== undefined) return { row: { ...row, status: 'excluded', reason: meta.excluded }, errors: [] };
	const result = deps.convert(input);
	const errors = errorsOf(result);
	if (!result.ok) return { row: { ...row, status: 'refused', code: errors[0].code, message: errors[0].message }, errors };
	if (meta.connectivity === null) return { row: { ...row, status: 'unreviewed' }, errors };
	const difference = connectivityDifference(meta.connectivity, deps.connectivity(result));
	if (difference !== undefined) return { row: { ...row, status: 'mismatch', difference }, errors };
	const control = controlOf(input);
	if (control === undefined) return { row: { ...row, status: 'pass' }, errors };
	const turned = deps.convert(control);
	const outcome = !turned.ok ? 'refused' : connectivityDifference(meta.connectivity, deps.connectivity(turned)) === undefined ? 'passed' : 'caught';
	return { row: { ...row, status: 'pass', control: outcome }, errors };
}

/** How one case scores: `pass` (with its control `caught`, `refused` or `passed`), `mismatch`, `refused`, `unreviewed`
 * when it converts but has no nets, or `excluded`. */
export const scoreCase = (benchCase, deps = DEPENDENCIES) => evaluate(benchCase, deps).row;

function rate(rows) {
	const passed = rows.filter((row) => row.status === 'pass').length, total = rows.length;
	return { passed, total, rate: total === 0 ? null : round(passed / total), wilson: wilson(passed, total) };
}

/** What is wrong with a case on its own, before it is scored. */
function caseProblems({ id, family, input, meta }) {
	if (!FAMILIES.includes(meta.family)) return [`${id} has family ${meta.family}; use one of ${FAMILIES.join(', ')}.`];
	if (family !== meta.family) return [`${id} is in benchmark/${family}, but its meta.json says family ${meta.family}.`];
	const missing = FIELDS.find((field) => typeof meta[field] !== 'string' || meta[field].length === 0);
	if (missing !== undefined) return [`${id} has no ${missing} in its meta.json.`];
	if (meta.split !== splitOf(input)) return [`${id} says split ${meta.split}, but its input hashes to ${splitOf(input)}.`];
	if (meta.connectivity === null && meta.excluded === undefined && !(meta.unmapped?.length > 0)) {
		return [`${id} has no connectivity, so it must list its unmapped names or say why it is excluded.`];
	}
	return [];
}

/** The report of every case, and the problems that fail the run. */
export function buildReport(cases, deps = DEPENDENCIES) {
	const problems = [], rows = [], blockers = new Map(), seen = new Map();
	for (const benchCase of cases) {
		const own = caseProblems(benchCase);
		problems.push(...own);
		if (own.length > 0) continue;
		const { row, errors } = evaluate(benchCase, deps);
		rows.push(row);
		if (row.status === 'unreviewed') problems.push(`${row.id} converts, so write the connectivity read on its render in place of unmapped.`);
		if (row.control === 'passed') problems.push(`${row.id}: its negative control, with invert turned on its first polar part, still has the reviewed nets.`);
		if (row.split === 'dev') for (const message of new Set(errors.map((error) => error.message))) blockers.set(message, [...(blockers.get(message) ?? []), row.id]);
		if (benchCase.meta.connectivity !== null && row.status !== 'excluded') {
			// to[short] is the wire -- draws, so it is no name of its own. The names stay CircuiTikZ's: folding them by the
			// converter's table would let the converter decide what the benchmark counts.
			const key = `${namesOf(benchCase.input).filter((name) => name !== 'short').sort(compare).join('\n')}\n\n${JSON.stringify(canonical(benchCase.meta.connectivity))}`;
			if (seen.has(key)) problems.push(`${row.id} repeats ${seen.get(key)}: the same to[...] names, wires aside, and the same nets.`);
			else seen.set(key, row.id);
		}
	}
	const counted = rows.filter((row) => row.status !== 'excluded');
	// The holdout is counted, never listed: no id, error or difference of it reaches the report.
	const dev = rows.filter((row) => row.split === 'dev');
	const bySplit = (split, families) => rate(counted.filter((row) => row.split === split && families.includes(row.family)));
	const unknownIn = (list) => list.filter((c) => c.meta.excluded === undefined).flatMap((c) => namesOf(c.input)).filter((name) => !KNOWN.has(name));
	const names = cases.filter((c) => c.meta.excluded === undefined).flatMap((c) => namesOf(c.input)), unknown = unknownIn(cases).length;
	const unrecognised = new Map();
	for (const name of unknownIn(cases.filter((c) => c.meta.split === 'dev'))) unrecognised.set(name, (unrecognised.get(name) ?? 0) + 1);
	const report = {
		headline: { families: HEADLINE, dev: bySplit('dev', HEADLINE), holdout: bySplit('holdout', HEADLINE) },
		families: Object.fromEntries(FAMILIES.map((family) => [family, { dev: bySplit('dev', [family]), holdout: bySplit('holdout', [family]) }])),
		coverage: {
			names: { recognised: names.length - unknown, total: names.length, rate: names.length === 0 ? null : round(1 - unknown / names.length) },
			unrecognised: [...unrecognised].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || compare(a.name, b.name))
		},
		mismatches: dev.filter((row) => row.status === 'mismatch').map(({ id, difference }) => ({ id, difference })).sort((a, b) => compare(a.id, b.id)),
		controls: {
			caught: dev.filter((row) => row.control === 'caught').length,
			refused: dev.filter((row) => row.control === 'refused').map((row) => row.id).sort(compare),
			passed: dev.filter((row) => row.control === 'passed').map((row) => row.id).sort(compare)
		},
		blockers: [...blockers].map(([message, ids]) => ({ message, count: ids.length, cases: ids.sort(compare) })).sort((a, b) => b.count - a.count || compare(a.message, b.message)),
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
