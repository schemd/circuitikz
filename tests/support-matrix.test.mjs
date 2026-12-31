import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFINITIONS } from '../src/components.ts';
import { buildMatrix, fixtureUses, loadRepository, main, renderBlock, replaceBlock, serialize } from '../scripts/support.mjs';

/*
 * The support matrix (#49): which CircuiTikZ 1.8.7 constructs this converter supports, derived from the converter itself, a
 * reviewed inventory of upstream names and the core contracts vendored under support/core. These tests hold each check the
 * generator makes, on small inventories run through the real converter, and that the committed matrix and README block are
 * the ones it writes.
 */

const repository = fileURLToPath(new URL('..', import.meta.url));
const real = await loadRepository(repository);

/** The real repository with `inventory` narrowed to the given names, every option rule kept unless `options` is given. */
function narrowed({ to = {}, node = {}, options = real.inventory.options, ...rest } = {}) {
	return { ...real, inventory: { upstream: real.inventory.upstream, to, node, options }, ...rest };
}
const pick = (scope, ...names) => Object.fromEntries(names.sort().map((name) => [name, real.inventory[scope][name]]));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const entry = (matrix, scope, name) => matrix.entries.find((e) => e.scope === scope && e.name === name);

const MALFORMED_LIMITATIONS = [
	['blank', ['   ']], ['empty', ['']], ['blank after a good one', ['x', '\t\n']], ['null', [null]], ['a number', ['x', 7]], ['a list in a list', [['x']]],
	['a bare text', 'flip'], ['an object', {}], ['an object with a length', { length: 1, 0: 'x' }], ['null, not a list', null], ['true', true]
];

// What the README prints as it is: no text, and no text to read.
const UNREADABLE = [undefined, null, 7, ['x'], '', '   ', '\t\n'];

describe('the support matrix', () => {
	describe('reading the fixtures', () => {
		it('finds each kind and key of to[...] and node[...], ignoring commas inside a label', () => {
			const uses = fixtureUses([
				{ id: 'a', tex: '\\draw (0,0) to[R=$a,b$, l^={x,y}] (2,0) to[battery1, invert] (2,2) node[ground]{};' },
				{ id: 'b', tex: '\\draw (0,0) node[sground]{} to[ R ] (2,0);' }
			]);
			expect(uses).toEqual({ 'to:R': ['a', 'b'], 'to:l^': ['a'], 'to:battery1': ['a'], 'to:invert': ['a'], 'node:ground': ['a'], 'node:sground': ['b'] });
		});

		it('skips what a % comment hides, and reads past a ] inside braces', () => {
			const uses = fixtureUses([{ id: 'c', tex: '% \\draw (0,0) to[zD] (2,0);\n\\draw (0,0) to[R, l={[x]}, invert] (2,0); % to[leD]\n\\draw (0,0) to[C, l=50\\%] (2,0);' }]);
			expect(uses).toEqual({ 'to:R': ['c'], 'to:l': ['c'], 'to:invert': ['c'], 'to:C': ['c'], 'to:R, l={[x]}': ['c'], 'to:invert, l={[x]}': ['c'], 'to:C, l=50\\%': ['c'] });
		});
	});

	describe('a supported name', () => {
		const { matrix, problems } = buildMatrix(narrowed({ to: pick('to', 'R', 'resistor', 'american resistor', 'battery1', 'V', 'rmeter', 'short', 'open'), node: pick('node', 'ground') }), { complete: false });

		it('raises no problem', () => expect(problems).toEqual([]));

		it('gives the target, the terminals at the start and end of the path, invert, the label and where it is tested', () => {
			expect(entry(matrix, 'to', 'R')).toEqual({
				scope: 'to', name: 'R', status: 'exact', aliases: ['resistor'], target: 'resistor', terminals: ['in', 'out'],
				environments: { 'european resistors': { target: 'resistor [standard=iec]' } }, invert: 'swaps', label: { key: 'l', status: 'exact' },
				minCore: '1.9.0', fixtures: real.fixtures['to:R']
			});
		});

		it('calls names aliases only when they convert and draw alike', () => {
			const { matrix: inductors } = buildMatrix(narrowed({ to: pick('to', 'L', 'american inductor', 'cute inductor', 'european inductor', 'inductor') }), { complete: false });
			expect(entry(inductors, 'to', 'american inductor').aliases).toEqual([]);
			expect(entry(inductors, 'to', 'L').aliases).toEqual(['inductor']);
			expect(entry(inductors, 'to', 'european inductor').aliases).toEqual([]);
		});

		it('keeps apart a name whose part changes in a different environment', () => {
			expect(entry(matrix, 'to', 'american resistor')).toMatchObject({ aliases: [], target: 'resistor' });
			expect(entry(matrix, 'to', 'american resistor')).not.toHaveProperty('environments');
		});

		it('gives the terminals each voltage dir sets', () => {
			expect(entry(matrix, 'to', 'battery1')).toMatchObject({
				target: 'source [type=battery]', terminals: ['positive', 'negative'],
				environments: { 'voltage dir=EF': { terminals: ['negative', 'positive'] }, 'voltage dir=RP': { terminals: ['negative', 'positive'] } },
				label: { key: 'v', status: 'presentation' }
			});
			expect(entry(matrix, 'to', 'V').environments).toEqual({ 'voltage dir=RP': { terminals: ['negative', 'positive'] }, 'voltage dir=old': { terminals: ['negative', 'positive'] } });
		});

		it('says what a label keeps, and that invert with it is refused, from the kind of label CircuiTikZ draws', () => {
			expect(entry(matrix, 'to', 'V')).toMatchObject({
				status: 'presentation', limitations: real.inventory.to.V.limitations,
				label: { key: 'v', status: 'presentation', note: 'CircuiTikZ draws the text with a voltage arrow; only the text is kept.', invert: 'refused' }
			});
			expect(entry(matrix, 'to', 'battery1').label).toEqual({ key: 'v', status: 'presentation', note: 'CircuiTikZ draws the text with a voltage arrow; only the text is kept.' });
		});

		it.each(['v_', 'v^>', 'i<'])('reads a %s label as an arrow too', (key) => {
			const { matrix: one } = buildMatrix(narrowed({ to: { V: { ...real.inventory.to.V, label: key } } }), { complete: false });
			expect(entry(one, 'to', 'V').label).toMatchObject({ key, status: 'presentation' });
		});

		it('gives each form of a name that needs a key', () => {
			expect(entry(matrix, 'to', 'rmeter')).toMatchObject({
				with: {
					't=A': { target: 'meter [type=ammeter]', terminals: ['in', 'out'], invert: 'swaps', label: { key: 'l', status: 'exact' } },
					't=V': { target: 'meter [type=voltmeter]', terminals: ['in', 'out'], invert: 'swaps', label: { key: 'l', status: 'exact' } }
				}
			});
			expect(entry(matrix, 'to', 'rmeter')).not.toHaveProperty('target');
		});

		it('draws short as a wire and open as nothing, and refuses a label or invert on either', () => {
			for (const [name, target] of [['short', 'wire'], ['open', 'nothing']]) {
				const found = entry(matrix, 'to', name);
				expect(found).toMatchObject({ target, terminals: [], invert: 'refused', label: { key: 'l', status: 'rejected' } });
				expect(found.label.diagnostics).toEqual([expect.stringMatching(/^Labels or invert on /)]);
			}
		});

		it('gives a ground node its part and its one terminal', () => {
			expect(entry(matrix, 'node', 'ground')).toEqual({
				scope: 'node', name: 'ground', status: 'exact', aliases: [], target: 'ground [style=earth label-pos=right]', terminals: ['in'],
				minCore: '1.9.0', fixtures: real.fixtures['node:ground']
			});
		});

		it('gives a node with pins the terminal each of its anchors reaches, read from the converter', () => {
			const { matrix: gates, problems: found } = buildMatrix(narrowed({ node: pick('node', 'not port') }), { complete: false });
			expect(found).toEqual([]);
			expect(entry(gates, 'node', 'not port')).toEqual({
				scope: 'node', name: 'not port', status: 'exact', aliases: [], target: 'not', terminals: ['in1', 'out1'],
				anchors: { in: 'in1', 'in 1': 'in1', out: 'out1' }, minCore: '1.9.0', fixtures: real.fixtures['node:not port']
			});
			expect(renderBlock(gates)).toContain('| `node[not port]` | exact | `not` | `in`, `in 1`: `in1`; `out`: `out1` |');
		});

		it('gives a dot the junction it makes, and an open circle its test point', () => {
			const { matrix: poles, problems: found } = buildMatrix(narrowed({ node: pick('node', 'circ', 'ocirc') }), { complete: false });
			expect(found).toEqual([]);
			expect(entry(poles, 'node', 'circ')).toMatchObject({ status: 'presentation', target: 'junction', terminals: ['node'] });
			expect(entry(poles, 'node', 'ocirc')).toMatchObject({ status: 'presentation', target: 'testpoint', terminals: ['node'] });
		});
	});

	// The value of to[inline not=x] is the text inside the symbol, so the inventory gives such a name no label key (#76).
	describe('a supported name with no label key', () => {
		const to = { R: { status: 'exact' } };
		const built = (convert) => buildMatrix(narrowed({ to, convert }), { complete: false });

		it('has no label, and is otherwise as usual', () => {
			const { matrix, problems } = built(real.convert);
			expect(problems).toEqual([]);
			expect(entry(matrix, 'to', 'R')).toMatchObject({ status: 'exact', target: 'resistor', terminals: ['in', 'out'], invert: 'swaps' });
			expect(entry(matrix, 'to', 'R')).not.toHaveProperty('label');
		});

		it('has no label either when the converter refuses its text', () => {
			const { matrix, problems } = built((tex) => tex.includes('R=x') ? { ok: false, diagnostics: [{ severity: 'error', message: 'boom' }] } : real.convert(tex));
			expect(problems).toEqual([]);
			expect(entry(matrix, 'to', 'R')).not.toHaveProperty('label');
		});

		it('is still a problem when the converter drops its text', () => {
			const { problems } = built((tex) => real.convert(tex.replace('R=x', 'R')));
			expect(problems).toEqual(['to[R=x] is accepted, but the converter drops the text x.']);
		});
	});

	describe('a name that is not supported', () => {
		const { matrix, problems } = buildMatrix(narrowed({ to: pick('to', 'nopbc', 'thR'), node: pick('node', 'rground', 'pmos') }), { complete: false });

		it('is rejected with the decision and the diagnostic, or unassessed with neither', () => {
			expect(problems).toEqual([]);
			expect(entry(matrix, 'to', 'nopbc')).toEqual({ scope: 'to', name: 'nopbc', status: 'rejected', decision: '#42', diagnostics: ['Expected one supported component kind in to[...]; correct the statement before converting it.', 'Option nopbc is not supported; use the documented CircuiTikZ subset instead.'] });
			expect(entry(matrix, 'to', 'thR')).toEqual({ scope: 'to', name: 'thR', status: 'unassessed' });
			expect(entry(matrix, 'node', 'rground')).toMatchObject({ status: 'rejected', decision: '#64' });
			expect(entry(matrix, 'node', 'pmos')).toEqual({ scope: 'node', name: 'pmos', status: 'unassessed' });
		});

		it('is counted', () => {
			expect(matrix.counts).toEqual({ exact: 0, presentation: 0, rejected: 2, unassessed: 2 });
		});
	});

	it('has no key without a value: it is what support/matrix.json says, key by key', () => {
		const { matrix } = buildMatrix(real, { complete: true });
		expect(matrix).toStrictEqual(JSON.parse(serialize(matrix)));
	});

	describe('the option rules', () => {
		const { matrix, problems } = buildMatrix(narrowed(), { complete: false });

		it('are each checked against the converter', () => {
			expect(problems).toEqual([]);
			expect(matrix.options.find((o) => o.scope === 'to' && o.example === 'R, thick')).toEqual({
				scope: 'to', example: 'R, thick', status: 'presentation', treatment: real.inventory.options.find((o) => o.example === 'R, thick').treatment,
				emits: 'resistor, in → out', diagnostics: [expect.stringMatching(/thick/)]
			});
			expect(matrix.options.find((o) => o.scope === 'environment' && o.example === 'european')).toMatchObject({
				status: 'rejected', decision: '#52', diagnostics: ['Option european is not supported, as it also sets styles schemd has no mapping for; use [european resistors, european inductors].']
			});
			expect(matrix.options.find((o) => o.example === 'R, l^=x')).toEqual({ scope: 'to', example: 'R, l^=x', status: 'exact', treatment: expect.any(String), emits: 'resistor "x" [label-pos=top], in → out' });
			expect(matrix.options.find((o) => o.example === 'voltage dir=old')).toMatchObject({ on: 'V', emits: 'source [type=voltage-dc], negative → positive' });
		});

		// CircuiTikZ mirrors an inverted symbol (tex/pgfcircpath.tex lines 214-216) and core turns it round (#82).
		it('say that invert keeps the connections and can draw the symbol another way, in the matrix and in the README', () => {
			const limitations = ['CircuiTikZ mirrors the symbol and core turns it round, so what is drawn on one side of the path, such as an arrow or a lever, changes side.'];
			expect(matrix.options.find((o) => o.example === 'D, invert')).toEqual({
				scope: 'to', example: 'D, invert', status: 'presentation', treatment: 'Swaps the part\'s terminals (R-4.4.2).', limitations, emits: 'diode, cathode → anode'
			});
			expect(renderBlock(matrix)).toContain(`| \`to[D, invert]\` | presentation | Swaps the part's terminals (R-4.4.2). ${limitations[0]} |`);
		});

		// core draws a test point as a larger circle with a dot in it, whichever way the circle is written (#53).
		it('say that an open circle is drawn another way, as node[ocirc] does', () => {
			const { limitations } = real.inventory.node.ocirc;
			const poles = matrix.options.filter(({ emits }) => emits?.includes('testpoint'));
			expect(poles.map(({ example }) => example)).toEqual(['R, -o', 'R, o-', 'R, o-o', 'R, *-o', 'R, o-*']);
			for (const pole of poles) expect(pole, pole.example).toMatchObject({ status: 'presentation', limitations });
			expect(renderBlock(matrix)).toContain(`| \`to[R, -o]\` | presentation | An open circle at the end of the path is an external terminal, core's test point (R-4.4.1). ${limitations[0]} |`);
		});

		it.each([
			[{ scope: 'to', example: 'R, l=y', status: 'exactt', treatment: 't' }, 'Option to[R, l=y] has status "exactt" in support/inventory.json; use exact, presentation or rejected.'],
			[{ scope: 'to', example: 'R, l=y', status: 'unassessed', treatment: 't' }, 'Option to[R, l=y] has status "unassessed" in support/inventory.json; use exact, presentation or rejected.'],
			[{ scope: 'nod', example: 'R, l=y', status: 'exact', treatment: 't' }, 'Option R, l=y has scope "nod" in support/inventory.json; use to, node, draw or environment.'],
			[{ scope: 'to', example: 'R, l=y', status: 'exact' }, 'Option to[R, l=y] is exact in support/inventory.json, so it needs a treatment saying what the converter does.'],
			[{ scope: 'to', example: 'D, invert', status: 'presentation', treatment: 't', emits: 'diode, cathode → anode', limitations: [] }, 'Option to[D, invert] is presentation in support/inventory.json, but the converter gives no warning and it names no limitation.'],
			[{ scope: 'to', example: 'D, invert', status: 'exact', treatment: 't', emits: 'diode, cathode → anode', limitations: ['x'] }, 'Option to[D, invert] is exact in support/inventory.json, so it can have no limitations.'],
			[{ scope: 'to', example: 'R, v=y', status: 'rejected', decision: '#59', limitations: ['x'] }, 'Option to[R, v=y] is rejected in support/inventory.json, so it can have no limitations.'],
			[{ scope: 'to', example: 'R, v=y', status: 'rejected' }, 'Option to[R, v=y] is rejected in support/inventory.json, so it needs the decision that refused it.']
		])('fail on a malformed rule %o', (rule, problem) => {
			expect(buildMatrix(narrowed({ options: [rule] }), { complete: false }).problems).toEqual([problem]);
		});

		it.each(UNREADABLE)('fail on a treatment or a decision that is %j', (text) => {
			for (const [example, key, need] of [
				['R, l=y', 'treatment', 'exact in support/inventory.json, so it needs a treatment saying what the converter does.'],
				['R, mirror', 'treatment', 'presentation in support/inventory.json, so it needs a treatment saying what the converter does.'],
				['R, v=y', 'decision', 'rejected in support/inventory.json, so it needs the decision that refused it.']
			]) {
				const status = need.split(' ')[0];
				expect(buildMatrix(narrowed({ options: [{ scope: 'to', example, status, emits: 'e', treatment: 't', decision: '#1', [key]: text }] }), { complete: false }).problems).toEqual([`Option to[${example}] is ${need}`]);
			}
		});

		// Whatever is there gets into the matrix and the README, so a warning excuses none of it (#84).
		it.each(MALFORMED_LIMITATIONS)('fail on limitations that are %s, with a warning or without', (_, limitations) => {
			const problem = (example) => `Option to[${example}] is presentation in support/inventory.json, but has limitations ${JSON.stringify(limitations)}; use a list of texts, none of them blank.`;
			for (const example of ['R, a_=x', 'D, invert', 'R, mirror']) {
				const options = real.inventory.options.map((o) => o.scope === 'to' && o.example === example ? { ...o, status: 'presentation', limitations } : o);
				expect(buildMatrix(narrowed({ options }), { complete: false }).problems).toEqual([problem(example)]);
			}
		});

		it('may name what a warning leaves out, or name nothing beside it', () => {
			const rule = real.inventory.options.find((o) => o.example === 'R, mirror');
			for (const limitations of [undefined, [], ['x'], ['x', 'y z']]) {
				const { problems, matrix } = buildMatrix(narrowed({ options: [{ ...rule, limitations }] }), { complete: false });
				expect([problems, matrix.options[0].limitations]).toEqual([[], limitations]);
				expect(matrix.options[0].diagnostics).toHaveLength(1);
				expect(renderBlock(matrix)).toContain(`| \`to[R, mirror]\` | presentation | ${[rule.treatment, ...(limitations ?? [])].join(' ')} |`);
			}
		});

		it.each([
			['to', 'R, thick', 'exact', /^Option to\[R, thick\] is exact in support\/inventory\.json, but the converter gives a warning: /],
			['environment', 'european', 'exact', /^Option \\begin\{circuitikz\}\[european\] is exact in support\/inventory\.json, but the converter refuses it: /],
			['to', 'R, l=x', 'rejected', /^Option to\[R, l=x\] is rejected in support\/inventory\.json, but the converter accepts it\.$/],
			['draw', 'thick', 'exact', /^Option \\draw\[thick\] is exact in support\/inventory\.json, but the converter gives a warning: /],
			['to', 'R, l=x', 'presentation', /^Option to\[R, l=x\] is presentation in support\/inventory\.json, but the converter gives no warning and it names no limitation\.$/]
		])('fail when %s %s is said to be %s', (scope, example, status, message) => {
			const options = real.inventory.options.map((o) => o.scope === scope && o.example === example ? { scope, example, status, ...(status === 'rejected' ? { decision: '#1' } : { treatment: 'x', emits: o.emits ?? 'x' }) } : o);
			expect(buildMatrix(narrowed({ options }), { complete: false }).problems).toEqual([expect.stringMatching(message)]);
		});
	});

	describe('the inventory', () => {
		// CircuiTikZ gives a part its name in more ways than by declaring a shape or a bipole (#76).
		it.each([
			['a style over a gate\'s shape', 'node', ['and port', 'blank not port', 'blank port', 'buffer port', 'invschmitt port', 'nand port', 'nor port', 'not port', 'or port', 'schmitt port', 'xnor port', 'xor port', 'tgate', 'double tgate']],
			['a style that also sets the shape\'s pins', 'node', ['latch', 'flipflop D', 'flipflop JK', 'flipflop SR', 'flipflop T', 'demux', 'one bit adder', 'ALU', 'GaN hemt']],
			['a style that takes a value', 'node', ['rotary switch', 'rotary switch -', 'rotary switch ->', 'rotary switch <-', 'rotary switch <->', 'seven segment bits', 'seven segment val']],
			['a node\'s shape put on a path', 'to', ['inline buffer', 'inline double tgate', 'inline invschmitt', 'inline not', 'inline proximeter', 'inline schmitt', 'inline tgate']],
			['T before a transistor\'s name', 'to', ['TLnigbt', 'TLpigbt', 'Telmech', 'Themt', 'Tnfet', 'Tnigbt', 'Tnigfetd', 'Tnigfete', 'Tnigfetebulk', 'Tnjfet', 'Tnmos', 'Tnmosd', 'Tnpn', 'Tpfet', 'Tpigbt', 'Tpigfetd', 'Tpigfete', 'Tpigfetebulk', 'Tpjfet', 'Tpmos', 'Tpmosd', 'Tpnp']]
		])('has the names CircuiTikZ defines as %s', (_, scope, names) => {
			expect(names.filter((name) => !Object.hasOwn(real.inventory[scope], name))).toEqual([]);
		});

		it('gives every to name a label but the seven whose text goes inside the symbol', () => {
			const unlabelled = Object.entries(real.inventory.to).filter(([, review]) => typeof review.label !== 'string').map(([name]) => name);
			expect(unlabelled).toEqual(['inline buffer', 'inline double tgate', 'inline invschmitt', 'inline not', 'inline proximeter', 'inline schmitt', 'inline tgate']);
		});

		it.each(['box', 'no leads', 'dot on notQ', 'add async SR', 'bodydiode', 'solderdot'])('has no %s, which only changes a part', (name) => {
			expect([Object.hasOwn(real.inventory.to, name), Object.hasOwn(real.inventory.node, name)]).toEqual([false, false]);
		});
	});

	describe('fails', () => {
		const problemsOf = (repo, complete = false) => buildMatrix(repo, { complete }).problems;

		it.each([
			['a presentation entry with no limitation', { R: { label: 'l', status: 'presentation' } }, 'to[R] is presentation in support/inventory.json, so it needs limitations naming what is not drawn.'],
			['an exact entry with a limitation', { R: { label: 'l', status: 'exact', limitations: ['x'] } }, 'to[R] is exact in support/inventory.json, so it can have no limitations.'],
			['a rejected entry with no decision', { nopbc: { label: 'l', status: 'rejected' } }, 'to[nopbc] is rejected in support/inventory.json, so it needs the decision that refused it.'],
			['an unknown status', { R: { label: 'l', status: 'partial' } }, 'to[R] has status "partial" in support/inventory.json; use exact, presentation, rejected or unassessed.'],
			['an exact entry the converter refuses', { thR: { label: 'l', status: 'exact' } }, expect.stringMatching(/^to\[thR\] is exact in support\/inventory\.json, but the converter refuses it: /)],
			['an unassessed entry the converter accepts', { C: { label: 'l', status: 'unassessed' } }, 'to[C] is unassessed in support/inventory.json, but the converter accepts it; review it.'],
			['a rejected entry the converter accepts', { C: { label: 'l', status: 'rejected', decision: '#1' } }, 'to[C] is rejected in support/inventory.json, but the converter accepts it; review it.']
		])('on %s', (_, to, problem) => {
			expect(problemsOf(narrowed({ to }))).toEqual([problem]);
		});

		it.each(MALFORMED_LIMITATIONS)('on a presentation entry whose limitations are %s', (_, limitations) => {
			expect(problemsOf(narrowed({ to: { V: { ...real.inventory.to.V, limitations } } }))).toEqual([
				`to[V] is presentation in support/inventory.json, but has limitations ${JSON.stringify(limitations)}; use a list of texts, none of them blank.`
			]);
		});

		it.each(UNREADABLE)('on a rejected entry whose decision is %j', (decision) => {
			expect(problemsOf(narrowed({ to: { nopbc: { label: 'l', status: 'rejected', decision } } }))).toEqual(['to[nopbc] is rejected in support/inventory.json, so it needs the decision that refused it.']);
		});

		it('on names out of order, so the inventory diffs cleanly', () => {
			expect(problemsOf(narrowed({ to: { thR: real.inventory.to.thR, R: real.inventory.to.R } }))).toEqual(['support/inventory.json lists to[R] after to[thR]; keep each scope sorted.']);
		});

		it('on a supported name no conformance fixture uses', () => {
			expect(problemsOf(narrowed({ to: pick('to', 'R'), fixtures: {} }))).toEqual(['to[R] is exact, but no conformance fixture uses it.']);
		});

		describe('against the converter\'s own table, once the inventory is complete', () => {
			it('passes on the real inventory', () => expect(problemsOf(real, true)).toEqual([]));

			it('on a name in two rows', () => {
				const definitions = [...DEFINITIONS, [['R'], DEFINITIONS[2][1]]];
				expect(problemsOf({ ...real, definitions }, true)).toEqual(['to[R] names two rows of the converter\'s table; one name, one part.']);
			});

			it('on a converted name CircuiTikZ 1.8.7 does not have', () => {
				const definitions = [...DEFINITIONS, [['Resistor'], DEFINITIONS[0][1]]];
				expect(problemsOf({ ...real, definitions }, true)).toEqual(['to[Resistor] is in the converter\'s table, but it is not a CircuiTikZ 1.8.7 name in support/inventory.json.']);
			});

			it('on a node the inventory does not support', () => {
				const node = { ...real.inventory.node, sground: { status: 'unassessed' } };
				expect(problemsOf({ ...real, inventory: { ...real.inventory, node } }, true)).toEqual([
					'node[sground] is unassessed in support/inventory.json, but the converter accepts it; review it.',
					'node[sground] is in the converter\'s table, but support/inventory.json says it is unassessed.'
				]);
			});
		});

		describe('on a core contract', () => {
			const contract = real.contracts[0];
			const withContract = (changes) => narrowed({ to: pick('to', 'R', 'V'), contracts: [{ ...contract, ...changes }] });
			const json = JSON.parse(contract.json);

			it('whose checksum does not match', () => {
				expect(problemsOf(withContract({ json: `${contract.json} ` }))).toEqual(['support/core/1.9.0/schemd-contract.json does not match its .sha256; vendor both files unchanged from the core release.']);
			});

			it('that names another core', () => {
				const text = JSON.stringify({ ...json, core: '1.8.2' });
				expect(problemsOf(withContract({ json: text, checksum: sha(text) }))).toEqual(['support/core/1.9.0/schemd-contract.json is the contract of core 1.8.2; vendor it under support/core/1.8.2.']);
			});

			it.each(['1.6.9', '2.0.0'])('outside the peer range, %s', (version) => {
				const text = JSON.stringify({ ...json, core: version });
				expect(problemsOf(withContract({ version, json: text, checksum: sha(text) }))).toEqual([`support/core/${version} is outside the peer range ^1.9.0 of @schemd/core.`]);
			});

			it('without the target kind', () => {
				const { resistor: _, ...components } = json.language.components;
				const text = JSON.stringify({ ...json, language: { ...json.language, components } });
				expect(problemsOf(withContract({ json: text, checksum: sha(text) }))).toEqual(['to[R] converts to resistor, which core 1.9.0 does not have.', 'to[R] converts to resistor [standard=iec], which core 1.9.0 does not have.']);
			});

			it('without the target type', () => {
				const source = json.language.components.source;
				const options = source.options.map((o) => o.name === 'type' ? { ...o, values: o.values.filter((v) => v !== 'voltage-dc') } : o);
				const text = JSON.stringify({ ...json, language: { ...json.language, components: { ...json.language.components, source: { ...source, options } } } });
				expect(problemsOf(withContract({ json: text, checksum: sha(text) }))).toEqual(['to[V] converts to source [type=voltage-dc], whose type=voltage-dc core 1.9.0 does not accept.']);
			});

			it('without the terminal', () => {
				const byKind = { ...json.terminals.byKind, resistor: json.terminals.byKind.resistor.map((t) => ({ ...t, ports: ['in'], aliases: {} })) };
				const text = JSON.stringify({ ...json, terminals: { ...json.terminals, byKind } });
				expect(problemsOf(withContract({ json: text, checksum: sha(text) }))).toEqual(['to[R] converts to resistor, whose terminal out core 1.9.0 does not have.', 'to[R] converts to resistor [standard=iec], whose terminal out core 1.9.0 does not have.']);
			});

			it('when there is none', () => {
				expect(problemsOf(narrowed({ to: pick('to', 'R'), contracts: [] }))).toEqual(['support/core holds no core contract; vendor the one of the core in bun.lock.']);
			});

			it('when the peer range is not a caret range', () => {
				expect(problemsOf(narrowed({ to: pick('to', 'R'), peer: '>=1.7.0' }))).toEqual(['The peer range of @schemd/core is ">=1.7.0"; the support matrix reads its floor from ^major.minor.patch alone.']);
			});
		});
	});

	describe('edge cases', () => {
		const problemsOf = (repo, complete = false) => buildMatrix(repo, { complete }).problems;
		/** The real converter, except that `fails(tex)` makes it refuse a source with error `boom`, and `rewrite` edits its output. */
		const converter = ({ fails = () => false, rewrite = (source) => source } = {}) => (tex) => {
			if (fails(tex)) return { ok: false, diagnostics: [{ severity: 'error', message: 'boom' }] };
			const result = real.convert(tex);
			return result.ok ? { ...result, source: rewrite(result.source) } : result;
		};
		const json = JSON.parse(real.contracts[0].json);
		const contractOf = (version, change = (c) => c) => {
			const text = JSON.stringify(change(structuredClone({ ...json, core: version })));
			return { version, json: text, checksum: sha(text) };
		};

		describe('reading the fixtures', () => {
			it('reads \\\\% as a line break before a comment, and \\$ as a dollar sign', () => {
				expect(fixtureUses([{ id: 'a', tex: '\\draw (0,0) -- (1,0)\\\\% to[zD]\n;' }])).toEqual({});
				expect(fixtureUses([{ id: 'b', tex: '\\draw (0,0) to[R, l=\\$10, invert] (2,0);' }])).toMatchObject({ 'to:R': ['b'], 'to:l': ['b'], 'to:invert': ['b'] });
				expect(fixtureUses([{ id: 'c', tex: '\\draw (0,0) to[R, l=50\\\\\\%] (2,0); to[zD]' }])).toHaveProperty('to:zD');
			});

			it('reads a list after a space, and a node\'s wherever it stands, but no \\to', () => {
				expect(fixtureUses([{ id: 'e', tex: '\\draw (0,0) to [zD] (2,0); \\node (G) at (2,0) [ground] {}; $a \\to[leD]$' }])).toEqual({ 'to:zD': ['e'], 'node:ground': ['e'] });
				expect(fixtureUses([{ id: 'f', tex: '\\draw (0,0) to[R] (2,0) [zD] -- (3,0) node[left] (leD) {};' }])).toEqual({ 'to:R': ['f'], 'node:left': ['f'] });
			});

			it('records each name with each key=value of its list', () => {
				expect(fixtureUses([{ id: 'd', tex: '\\draw (0,0) to[rmeter, t = V, l=x] (2,0);' }])).toMatchObject({ 'to:rmeter, t=V': ['d'], 'to:rmeter, l=x': ['d'] });
			});
		});

		it('fails when an environment option makes the converter refuse a supported name', () => {
			const convert = converter({ fails: (tex) => tex.includes('[voltage dir=RP]') && tex.includes('to[V]') });
			expect(problemsOf(narrowed({ to: pick('to', 'V'), convert }))).toEqual([
				'to[V] is presentation in support/inventory.json, but under \\begin{circuitikz}[voltage dir=RP] the converter refuses it: boom',
				'Option \\begin{circuitikz}[voltage dir=RP] is exact in support/inventory.json, but the converter refuses it: boom'
			]);
		});

		it('fails when the converter drops the text of NAME=text', () => {
			const convert = converter({ rewrite: (source) => source.replace(' "x"', '') });
			expect(problemsOf(narrowed({ to: pick('to', 'R'), convert, options: [] }))).toEqual(['to[R=x] is accepted, but the converter drops the text x.']);
		});

		it('records that NAME=text with invert is refused for a plain label too, and invert under each environment', () => {
			const convert = converter({ fails: (tex) => tex.includes('R=x, invert') });
			expect(entry(buildMatrix(narrowed({ to: pick('to', 'R'), convert }), { complete: false }).matrix, 'to', 'R').label).toEqual({ key: 'l', status: 'exact', invert: 'refused' });
			const refusing = converter({ fails: (tex) => tex.includes('[european resistors]') && tex.includes('R, invert') });
			expect(entry(buildMatrix(narrowed({ to: pick('to', 'R'), convert: refusing }), { complete: false }).matrix, 'to', 'R').environments).toEqual({ 'european resistors': { target: 'resistor [standard=iec]', invert: 'refused' } });
		});

		describe('on a core contract', () => {
			const withContracts = (contracts, to = pick('to', 'R', 'V')) => narrowed({ to, contracts });

			it('checks integer, number and text values, values allowed per type, and options it cannot read', () => {
				const contract = contractOf('1.9.0', (c) => {
					c.language.components.resistor.options.push({ name: 'count', type: 'integer', min: 1, max: 3 }, { name: 'gain', type: 'number', min: 0, max: 1 }, { name: 'tag', type: 'text', minLength: 2, maxLength: 3 }, { name: 'pins', type: 'pins', maxItems: 2 });
					c.language.components.resistor.options.find((o) => o.name === 'standard').valuesByType = { potentiometer: ['ieee'] };
					return c;
				});
				const convert = converter({ rewrite: (source) => source.replace(/^capacitor:C1 (at \([^)]*\)(?: #[a-z]+)?).*$/m, 'resistor:C1 $1 [type=potentiometer standard=iec count=0 gain=0.5 tag=x pins=1]') });
				expect(problemsOf(narrowed({ to: pick('to', 'C'), contracts: [contract], convert }))).toEqual([
					'to[C] converts to resistor [type=potentiometer standard=iec count=0 gain=0.5 tag=x pins=1], whose standard=iec core 1.9.0 does not accept.',
					'to[C] converts to resistor [type=potentiometer standard=iec count=0 gain=0.5 tag=x pins=1], whose count=0 core 1.9.0 does not accept.',
					'to[C] converts to resistor [type=potentiometer standard=iec count=0 gain=0.5 tag=x pins=1], whose tag=x core 1.9.0 does not accept.',
					'to[C] converts to resistor [type=potentiometer standard=iec count=0 gain=0.5 tag=x pins=1], whose pins=1 the support matrix cannot check (type pins).'
				]);
			});

			it('fails when no terminal example matches the options the target sets', () => {
				const contract = contractOf('1.9.0', (c) => {
					c.terminals.byKind.source = c.terminals.byKind.source.filter((e) => e.options.type !== 'voltage-dc');
					return c;
				});
				expect(problemsOf(withContracts([contract], pick('to', 'V')))).toEqual(['to[V] converts to source [type=voltage-dc], for which core 1.9.0 gives no terminal example.']);
				const noIec = contractOf('1.9.0', (c) => {
					c.terminals.byKind.resistor = c.terminals.byKind.resistor.filter((e) => e.options.standard !== 'iec');
					return c;
				});
				const convert = converter({ rewrite: (source) => source.replace(/^capacitor:C1 (at \([^)]*\)(?: #[a-z]+)?).*$/m, 'resistor:C1 $1 [type=potentiometer standard=iec]') });
				expect(problemsOf(narrowed({ to: pick('to', 'C'), contracts: [noIec], convert }))).toEqual(['to[C] converts to resistor [type=potentiometer standard=iec], for which core 1.9.0 gives no terminal example.']);
			});

			it('fails on a folder that is not a release version, and sorts the versions', () => {
				expect(problemsOf(withContracts([contractOf('1.9.0-alpha.1')]))).toEqual(['support/core/1.9.0-alpha.1 is not a release version; name each folder major.minor.patch.']);
				expect(buildMatrix(withContracts([contractOf('1.9.10'), contractOf('1.9.0'), contractOf('1.9.2')]), { complete: false }).matrix.core.contracts).toEqual(['1.9.0', '1.9.2', '1.9.10']);
			});

			it('checks an entry only against the contracts from its own minCore on', () => {
				const old = contractOf('1.9.0', (c) => { delete c.language.components.resistor; return c; }), newer = contractOf('1.9.1');
				const to = { R: { ...real.inventory.to.R, minCore: '1.9.1' } };
				const { matrix, problems } = buildMatrix(withContracts([old, newer], to), { complete: false });
				expect(problems).toEqual([]);
				expect(entry(matrix, 'to', 'R').minCore).toBe('1.9.1');
				expect(problemsOf(withContracts([old, newer], pick('to', 'R')))).toEqual(['to[R] converts to resistor, which core 1.9.0 does not have.', 'to[R] converts to resistor [standard=iec], which core 1.9.0 does not have.']);
			});

			it.each([
				['1.6.0', 'to[R] has minCore 1.6.0 in support/inventory.json, below the peer floor 1.9.0.'],
				['1.9', 'to[R] has minCore "1.9" in support/inventory.json; use major.minor.patch.'],
				['1.10.0', 'to[R] has minCore 1.10.0 in support/inventory.json, but support/core vendors no contract from 1.10.0 on to check it.']
			])('fails on a minCore of %s', (minCore, problem) => {
				expect(problemsOf(withContracts([real.contracts[0]], { R: { ...real.inventory.to.R, minCore } }))).toEqual([problem]);
			});
		});

		it('fails on an empty with, and on a form no fixture uses', () => {
			expect(problemsOf(narrowed({ to: { rmeter: { ...real.inventory.to.rmeter, with: [] } } }))).toEqual(['to[rmeter] has an empty with in support/inventory.json; list its forms or drop with.']);
			const { 'to:rmeter, t=V': _, ...fixtures } = real.fixtures;
			expect(problemsOf(narrowed({ to: pick('to', 'rmeter'), fixtures }))).toEqual(['to[rmeter, t=V] is exact, but no conformance fixture uses it.']);
		});

		describe('on the option rules', () => {
			const rule = (scope, example) => real.inventory.options.find((o) => o.scope === scope && o.example === example);

			it('fails when the converter emits something other than what a rule says', () => {
				const convert = converter({ rewrite: (source) => source.replace(' [label-pos=top]', '') });
				expect(problemsOf(narrowed({ options: [rule('to', 'R, l^=x')], convert }))).toEqual(['Option to[R, l^=x] is exact in support/inventory.json, which says it emits resistor "x" [label-pos=top], in → out, but the converter emits resistor "x", in → out.']);
			});

			it('needs what an accepted rule emits', () => {
				const { emits: _, ...bare } = rule('to', 'R, l^=x');
				expect(problemsOf(narrowed({ options: [bare] }))).toEqual(['Option to[R, l^=x] is exact in support/inventory.json, so it needs emits, the part the converter writes for it.']);
			});

			it('runs draw and environment rules on the part they name', () => {
				expect(rule('environment', 'voltage dir=noold')).toMatchObject({ on: 'V', emits: 'source [type=voltage-dc], positive → negative' });
				expect(rule('environment', 'european resistors, american resistors')).toMatchObject({ status: 'exact', emits: 'resistor, in → out' });
				expect(problemsOf(narrowed({ options: [{ ...rule('environment', 'voltage dir=noold'), on: 'R' }] }))).toEqual(['Option \\begin{circuitikz}[voltage dir=noold] is exact in support/inventory.json, which says it emits source [type=voltage-dc], positive → negative, but the converter emits resistor, in → out.']);
			});

			it('fails on a rule listed twice', () => {
				expect(problemsOf(narrowed({ options: [rule('to', 'R, l=x'), rule('to', 'R, l=x')] }))).toEqual(['Option to[R, l=x] is listed twice in support/inventory.json.']);
			});

			it('says how many test points the pole keys of a part add, and finds its terminals through them', () => {
				const wanted = [['R, name=x', 'resistor, in → out'], ['R, *-', 'resistor, in → out'], ['R, o-', 'resistor, in → out, 1 testpoint'], ['R, -o', 'resistor, in → out, 1 testpoint'], ['R, o-o', 'resistor, in → out, 2 testpoints']];
				for (const [example, emits] of wanted) expect(rule('to', example), example).toMatchObject({ emits });
				expect(problemsOf(narrowed({ options: wanted.map(([example]) => rule('to', example)) }))).toEqual([]);
				expect(problemsOf(narrowed({ options: [{ ...rule('to', 'R, o-o'), emits: 'resistor, in → out' }] }))).toEqual(['Option to[R, o-o] is presentation in support/inventory.json, which says it emits resistor, in → out, but the converter emits resistor, in → out, 2 testpoints.']);
			});

			it('runs a node option with the anchors of the shape it names', () => {
				const options = ['not port, anchor=in', 'not port, rotate=90', 'not port, xscale=-1'].map((example) => rule('node', example));
				expect(options.map(({ status, emits, decision }) => [status, emits ?? decision])).toEqual([['exact', 'not, in1 → out1'], ['exact', 'not, in1 → out1'], ['rejected', '#56']]);
				expect(problemsOf(narrowed({ options }))).toEqual([]);
			});

			it('covers node options the converter refuses', () => {
				const { matrix, problems } = buildMatrix(narrowed({ options: [rule('node', 'ground, mirror')] }), { complete: false });
				expect(problems).toEqual([]);
				expect(matrix.options).toEqual([{ scope: 'node', example: 'ground, mirror', status: 'rejected', decision: 'R-4.3.2', diagnostics: [expect.stringMatching(/^Node option mirror is not supported/)] }]);
			});
		});

		describe('after approval', () => {
			it('catches a converter that ignores voltage dir=noold, through the old, noold rule', () => {
				const convert = converter();
				const ignoring = (tex) => convert(tex.replace(/,? ?voltage dir=noold/, ''));
				const rules = real.inventory.options.filter((o) => o.scope === 'environment' && o.example.includes('voltage dir='));
				expect(problemsOf(narrowed({ options: rules, convert: ignoring }))).toEqual(['Option \\begin{circuitikz}[voltage dir=old, voltage dir=noold] is exact in support/inventory.json, which says it emits source [type=voltage-dc], positive → negative, but the converter emits source [type=voltage-dc], negative → positive.']);
			});

			it('reads no to[...] inside the text of another option list', () => {
				expect(fixtureUses([{ id: 'a', tex: '\\draw (0,0) to[R, l=a\\\\\\% to[zD]] (2,0) to[C, l={50\\% to[leD]}] (4,0);' }])).toEqual({ 'to:R': ['a'], 'to:l': ['a'], 'to:R, l=a\\\\\\% to[zD': ['a'], 'to:C': ['a'], 'to:C, l={50\\% to[leD]}': ['a'] });
			});

			it('reads a quoted option value with a space as one value', () => {
				const contract = contractOf('1.9.0', (c) => {
					c.language.components.resistor.options.push({ name: 'tag', type: 'text', minLength: 1, maxLength: 3 });
					return c;
				});
				const convert = converter({ rewrite: (source) => source.replace(/^capacitor:C1 (at \([^)]*\)(?: #[a-z]+)?).*$/m, 'resistor:C1 $1 [tag="a b"]') });
				const { matrix, problems } = buildMatrix(narrowed({ to: pick('to', 'C'), contracts: [contract], convert, options: [] }), { complete: false });
				expect(problems).toEqual([]);
				expect(entry(matrix, 'to', 'C').target).toBe('resistor [tag="a b"]');
			});

			it('takes a terminal any matching example has, as examples vary one option at a time', () => {
				const contract = contractOf('1.9.0', (c) => {
					c.terminals.byKind.resistor = c.terminals.byKind.resistor.map((e) => e.options.type === 'potentiometer' ? { ...e, ports: [...e.ports, 'wiper'] } : e);
					return c;
				});
				const convert = converter({ rewrite: (source) => source.replace(/^capacitor:C1 (at \([^)]*\)(?: #[a-z]+)?).*$/m, 'resistor:C1 $1 [type=potentiometer standard=iec]').replace('C1.out', 'C1.wiper') });
				expect(problemsOf(narrowed({ to: pick('to', 'C'), contracts: [contract], convert, options: [] }))).toEqual([]);
			});
		});

		it('shows the label of each form in the README when the forms differ', () => {
			const convert = converter({ fails: (tex) => tex.includes('rmeter=x, t=V') });
			const block = renderBlock(buildMatrix(narrowed({ to: pick('to', 'rmeter'), convert }), { complete: false }).matrix);
			expect(block).toContain('| kept with `t=A`; refused with `t=V` |');
		});
	});

	describe('the README block', () => {
		const block = renderBlock(buildMatrix(real, { complete: true }).matrix);

		it('is delimited, and says where it comes from', () => {
			expect(block.startsWith('<!-- support-matrix:start -->\n')).toBe(true);
			expect(block.endsWith('\n<!-- support-matrix:end -->')).toBe(true);
			expect(block).toContain('`bun run support`');
		});

		it('answers the four forms #49 asks about, and one name that is not CircuiTikZ at all', () => {
			expect(block).toContain('| `to[R]` | exact | `resistor`, `in` → `out` |');
			expect(block).toContain('| `to[european resistor]` | exact | `resistor [standard=iec]`, `in` → `out` |');
			expect(block).toContain('| `\\begin{circuitikz}[european]` | rejected (#52) | Option european is not supported, as it also sets styles schemd has no mapping for; use [european resistors, european inductors]. |');
			expect(block).toContain('| `to[vR]` | exact | `resistor [type=variable]`, `in` → `out` |');
			expect(block).toContain('| `to[thR]` | unassessed | Not reviewed yet; the converter refuses it. |');
			expect(block).toContain('| `to[Resistor]` | not in CircuiTikZ 1.8.7 | No entry; the converter refuses it. |');
			expect(block).toContain('| `to[rmeter, t=A]` | exact | `meter [type=ammeter]`, `in` → `out` |');
		});

		it('counts every status', () => {
			expect(block).toMatch(/\| exact \| \d+ \| \d+ \|/);
			expect(block).toMatch(/\| unassessed \| \d+ \| \d+ \|/);
		});

		it('answers whatever status each form has', () => {
			const to = { ...real.inventory.to, thR: { label: 'l', status: 'rejected', decision: '#51' }, R: { ...real.inventory.to.R, status: 'presentation', limitations: ['x'] } };
			const options = real.inventory.options.map((o) => o.scope === 'environment' && o.example === 'european' ? { scope: 'environment', example: 'european resistors', status: 'exact', treatment: 'IEC.' } : o);
			const changed = renderBlock(buildMatrix({ ...real, inventory: { ...real.inventory, to, options } }, { complete: false }).matrix);
			expect(changed).toContain('| `to[thR]` | rejected (#51) | Expected one supported component kind in to[...]; correct the statement before converting it. Option thR is not supported; use the documented CircuiTikZ subset instead. |');
			expect(changed).toContain('| `to[R]` | presentation | `resistor`, `in` → `out` |');
			expect(changed).toContain('| `to[rmeter, t=A]` | exact | `meter [type=ammeter]`, `in` → `out` |');
			expect(changed).toContain('| `\\begin{circuitikz}[european]` | not in the matrix | No rule for it. |');
		});

		it('replaces only what lies between its markers', () => {
			const readme = 'before\n<!-- support-matrix:start -->\nold\n<!-- support-matrix:end -->\nafter\n';
			expect(replaceBlock(readme, '<!-- support-matrix:start -->\nnew\n<!-- support-matrix:end -->')).toBe('before\n<!-- support-matrix:start -->\nnew\n<!-- support-matrix:end -->\nafter\n');
			expect(() => replaceBlock('no markers\n', block)).toThrow('README.md has no <!-- support-matrix:start --> … <!-- support-matrix:end --> block.');
		});
	});

	describe('as committed', () => {
		const { matrix, problems } = buildMatrix(real, { complete: true });

		it('raises no problem', () => expect(problems).toEqual([]));

		it('lists every name of the inventory once', () => {
			expect(matrix.entries.length).toBe(Object.keys(real.inventory.to).length + Object.keys(real.inventory.node).length);
			expect(matrix.upstream).toEqual({ package: 'circuitikz', version: '1.8.7', revision: 'be9cedb' });
			expect(matrix.core).toEqual({ peer: '^1.9.0', contracts: ['1.9.0'] });
		});

		it('is support/matrix.json, so that file is never stale; run bun run support after a change', async () => {
			expect(serialize(matrix)).toBe(await readFile(join(repository, 'support/matrix.json'), 'utf8'));
		});

		it('is the README block, so that block is never stale; run bun run support after a change', async () => {
			const readme = await readFile(join(repository, 'README.md'), 'utf8');
			expect(replaceBlock(readme, renderBlock(matrix))).toBe(readme);
		});
	});

	it('is attached to each GitHub release with its checksum, from the commit Verify tested', async () => {
		const workflow = await readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
		const publish = workflow.slice(workflow.indexOf('\n  publish:'));
		expect(publish).toContain('cp support/matrix.json "$RUNNER_TEMP/support-matrix.json"');
		expect(publish).toContain('sha256sum support-matrix.json > support-matrix.json.sha256');
		expect(publish).toContain('files: |\n            ${{ runner.temp }}/support-matrix.json\n            ${{ runner.temp }}/support-matrix.json.sha256\n          fail_on_unmatched_files: true');
		expect(publish.indexOf('support-matrix.json.sha256')).toBeLessThan(publish.indexOf('softprops/action-gh-release'));
	});

	it('drafts a prerelease until its assets are up, since this repository\'s releases are immutable', async () => {
		const workflow = await readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
		const publish = workflow.slice(workflow.indexOf('\n  publish:'));
		expect(publish).toContain("draft: ${{ contains(github.ref_name, '-') }}");
		const step = publish.slice(publish.indexOf('- name: Publish the drafted prerelease'));
		expect(step).toContain("if: contains(github.ref_name, '-')");
		expect(step).toContain('gh release edit "$GITHUB_REF_NAME" --draft=false --repo "$GITHUB_REPOSITORY"');
		expect(publish.indexOf('Publish the drafted prerelease')).toBeGreaterThan(publish.indexOf('softprops/action-gh-release'));
	});

	describe('the command', () => {
		/** A scratch copy of what the generator reads, so the command can write without touching the repository. */
		async function scratch() {
			const directory = await mkdtemp(join(tmpdir(), 'circuitikz-support-'));
			for (const path of ['support', 'tests/fixtures/conformance', 'package.json', 'README.md']) await cp(join(repository, path), join(directory, path), { recursive: true });
			return directory;
		}

		it('passes --check on a fresh copy, and writes nothing', async () => {
			const directory = await scratch();
			try {
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(0);
				expect(lines).toEqual(['support/matrix.json and the README block are up to date.']);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('fails --check on a stale matrix or README, and writes both otherwise', async () => {
			const directory = await scratch();
			try {
				await writeFile(join(directory, 'support/matrix.json'), '{}\n');
				const readme = await readFile(join(directory, 'README.md'), 'utf8');
				await writeFile(join(directory, 'README.md'), readme.replace(/\| exact \|/, '| exact! |'));
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual(['support/matrix.json is stale; run bun run support.', 'The README block is stale; run bun run support.']);
				lines.length = 0;
				expect(await main(directory, [], (line) => lines.push(line))).toBe(0);
				expect(lines).toEqual(['Wrote support/matrix.json and the README block.']);
				expect(await readFile(join(directory, 'support/matrix.json'), 'utf8')).toBe(await readFile(join(repository, 'support/matrix.json'), 'utf8'));
				expect(await readFile(join(directory, 'README.md'), 'utf8')).toBe(await readFile(join(repository, 'README.md'), 'utf8'));
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('fails on a problem, and writes nothing', async () => {
			const directory = await scratch();
			try {
				const inventory = JSON.parse(await readFile(join(directory, 'support/inventory.json'), 'utf8'));
				inventory.to.C.status = 'unassessed';
				await writeFile(join(directory, 'support/inventory.json'), JSON.stringify(inventory));
				const before = await readFile(join(directory, 'support/matrix.json'), 'utf8');
				const lines = [];
				expect(await main(directory, [], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual([
					'to[C] is unassessed in support/inventory.json, but the converter accepts it; review it.',
					'to[C] is in the converter\'s table, but support/inventory.json says it is unassessed.'
				]);
				expect(await readFile(join(directory, 'support/matrix.json'), 'utf8')).toBe(before);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('skips a stray file such as .DS_Store beside the versions and the fixtures', async () => {
			const directory = await scratch();
			try {
				await writeFile(join(directory, 'support/core/.DS_Store'), '');
				await writeFile(join(directory, 'tests/fixtures/conformance/.DS_Store'), '');
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(0);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('fails --check when the matrix is missing, as a stale one', async () => {
			const directory = await scratch();
			try {
				await rm(join(directory, 'support/matrix.json'));
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual(['support/matrix.json is stale; run bun run support.']);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('reports a contract without its .sha256 as a problem', async () => {
			const directory = await scratch();
			try {
				await rm(join(directory, 'support/core/1.9.0/schemd-contract.json.sha256'));
				const lines = [];
				expect(await main(directory, ['--check'], (line) => lines.push(line))).toBe(1);
				expect(lines).toEqual(['support/core/1.9.0/schemd-contract.json does not match its .sha256; vendor both files unchanged from the core release.']);
			} finally { await rm(directory, { force: true, recursive: true }); }
		});

		it('refuses an unknown argument', async () => {
			const lines = [];
			expect(await main(repository, ['--write'], (line) => lines.push(line))).toBe(2);
			expect(lines).toEqual(['Usage: bun scripts/support.mjs [--check]']);
		});
	});
});

