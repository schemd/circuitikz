import { parseMathLabel } from '@schemd/core';
import { describe, expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';
import { stylesOf, segmentsOf } from '../src/convert.js';
import { resolveCoordinates } from '../src/coordinates.js';
import { Diagnostics } from '../src/diagnostics.js';
import { labelOf } from '../src/labels.js';
import { scan } from '../src/lexer.js';
import { parse } from '../src/parser.js';

/**
 * What to[...] means (R-4.4) and what its label becomes (R-4.5), one key at a
 * time and in every combination the requirements rule on.
 */

const wrap = (keys: string, env = '') => `\\begin{circuitikz}${env}\n\\draw (0,0) to[${keys}] (2,0);\n\\end{circuitikz}`;

/** The part one to[...] resolves to, with every diagnostic its keys raised. */
function specOf(keys: string, env = '', strict = false) {
	const source = wrap(keys, env), d = new Diagnostics(strict);
	const tree = parse(scan(source, d), d)!;
	const [segment] = segmentsOf(resolveCoordinates(tree, d), source, stylesOf(tree.keys), d);
	return { spec: segment!.spec, diagnostics: d.sorted() };
}
const messages = (keys: string) => specOf(keys).diagnostics.map((d) => d.message);
const unsupported = (what: string) => `${what} is not supported; use the documented CircuiTikZ subset instead.`;
const expected = (what: string) => `Expected ${what}; correct the statement before converting it.`;
const presentation = (key: string) => `Presentation option ${key} was ignored; schemd draws its own style.`;

const VOLTAGES = ['V', 'vsourceAM', 'american voltage source', 'vsource', 'voltage source', 'european voltage source', 'sV', 'vsourcesin', 'sinusoidal voltage source'];
const CURRENTS = ['I', 'isourceAM', 'american current source', 'isource', 'current source', 'european current source', 'sI', 'isourcesin', 'sinusoidal current source'];
const ALIASES: [string, string, string, string, string, string][] = [
	['R', 'resistor', 'R', 'amber', 'in', 'out'], ['resistor', 'resistor', 'R', 'amber', 'in', 'out'],
	['american resistor', 'resistor', 'R', 'amber', 'in', 'out'], ['european resistor', 'resistor', 'R', 'amber', 'in', 'out'],
	['C', 'capacitor', 'C', 'cyan', 'in', 'out'], ['capacitor', 'capacitor', 'C', 'cyan', 'in', 'out'],
	['L', 'inductor', 'L', 'purple', 'in', 'out'], ['inductor', 'inductor', 'L', 'purple', 'in', 'out'],
	['american inductor', 'inductor', 'L', 'purple', 'in', 'out'], ['cute inductor', 'inductor', 'L', 'purple', 'in', 'out'],
	['european inductor', 'inductor', 'L', 'purple', 'in', 'out'],
	['battery1', 'source', 'B', 'blue', 'positive', 'negative'],
	// pgfcircbipoles.tex draws battery (two cells) and battery2 (a thick negative plate) with battery1's polarity.
	['battery', 'source', 'B', 'blue', 'positive', 'negative'], ['battery2', 'source', 'B', 'blue', 'positive', 'negative'],
	['D', 'diode', 'D', 'rose', 'anode', 'cathode'], ['diode', 'diode', 'D', 'rose', 'anode', 'cathode'],
	['empty diode', 'diode', 'D', 'rose', 'anode', 'cathode'], ['full diode', 'diode', 'D', 'rose', 'anode', 'cathode'],
	['zD', 'diode', 'D', 'rose', 'anode', 'cathode'], ['leD', 'diode', 'D', 'rose', 'anode', 'cathode'],
	['nos', 'switch', 'S', 'emerald', 'in', 'out'], ['ospst', 'switch', 'S', 'emerald', 'in', 'out'],
	// CircuiTikZ's long names for nos and ospst, and cspst with its aliases: the same open lever, pivoted at the start.
	['normal open switch', 'switch', 'S', 'emerald', 'in', 'out'], ['opening switch', 'switch', 'S', 'emerald', 'in', 'out'],
	['cspst', 'switch', 'S', 'emerald', 'in', 'out'], ['closing switch', 'switch', 'S', 'emerald', 'in', 'out'],
	['switch', 'switch', 'S', 'emerald', 'in', 'out'], ['spst', 'switch', 'S', 'emerald', 'in', 'out'],
	// ncs rests its lever on the contact; the push buttons are symmetric, so their terminals follow the path too.
	...['ncs', 'normal closed switch', 'push button', 'nopb', 'normally open push button', 'ncpb', 'normally closed push button'].map((name): [string, string, string, string, string, string] => [name, 'switch', 'S', 'emerald', 'in', 'out']),
	// Symmetric glyphs, so their terminals follow the path; designators after IEC 81346-2 (E lamp, F fuse, P meter).
	['lamp', 'load', 'E', 'amber', 'in', 'out'], ['bulb', 'load', 'E', 'amber', 'in', 'out'], ['fuse', 'protection', 'F', 'rose', 'in', 'out'],
	['ammeter', 'meter', 'P', 'slate', 'in', 'out'], ['voltmeter', 'meter', 'P', 'slate', 'in', 'out'],
	// The European sources (pgfcircbipoles.tex lines 3939-3947, 3974-3978 and their current twins), positive at the start (#47).
	...[...VOLTAGES, ...CURRENTS].map((name): [string, string, string, string, string, string] => [name, 'source', VOLTAGES.includes(name) ? 'V' : 'I', 'blue', 'positive', 'negative'])
];
const LABEL_KEYS = ['NAME', 'l', 'l_', 'l^', 'a', 'a_', 'a^'];

describe('component kinds (R-4.4.1)', () => {
	it.each(ALIASES)('maps %s to %s, prefix %s, %s, from %s to %s', (alias, kind, prefix, color, first, last) => {
		expect(specOf(alias)).toEqual({ diagnostics: [], spec: expect.objectContaining({ kind, prefix, color, first, last, label: undefined, inverted: false }) });
	});

	// TeX reads a run of blanks, a line end among them, as one space, so pgfkeys sees the same long name.
	it.each(['closing   switch', 'normal  open   switch', 'opening\n  switch'])('reads to[%j] as the long name with single spaces', (name) => {
		expect(specOf(name)).toEqual({ diagnostics: [], spec: expect.objectContaining({ kind: 'switch', first: 'in', last: 'out' }) });
	});

	// tectonic: a single line break inside the name compiles as closing switch; a blank line stops
	// CircuiTikZ with “Paragraph ended before \tikz@to@or@edge@option was complete” (R-4.1.3).
	const ring = (name: string) => `\\begin{circuitikz}\n\\draw (0,0) to[battery1] (2,0) to[${name}] (4,0);\n\\end{circuitikz}`;
	it.each(['closing\nswitch', 'closing\r\nswitch', 'closing %\nswitch'])('converts to[%j] end to end as closing switch', (name) => {
		const result = convertCircuitikz(ring(name));
		expect(result.diagnostics).toEqual([]);
		expect(result.source).toContain('switch:S1 at (380, 80) #emerald [type=spst]');
	});

	it.each([
		['closing\n\nswitch', 1], ['closing\n \t\nswitch', 3], ['closing%\n\nswitch', 1], ['normal open\n\nswitch', 1]
	] as const)('refuses to[%j] at the blank line, as CircuiTikZ stops there', (name, endColumn) => {
		expect(convertCircuitikz(ring(name))).toEqual({ ok: false, source: undefined, fence: undefined, sourceMap: [], diagnostics: [
			{ code: 'syntax', severity: 'error', message: 'Expected a closing ] with balanced braces and math delimiters; correct the statement before converting it.', line: 3, column: 1, endColumn }
		] });
	});

	it.each(ALIASES)('keeps the text of %s in its own role', (alias, kind) => {
		const spec = specOf(`${alias}=100`).spec!;
		if (kind === 'source') expect(spec.marks?.[0]).toMatchObject({ label: '100', current: CURRENTS.includes(alias) });
		else expect(spec.label).toBe('100');
		expect(specOf(`${alias},l=100`).spec?.label).toBe('100');
		expect(specOf(`l=100,${alias}`).spec?.label).toBe('100');
	});

	it.each([
		['battery1', 'battery', 'negative'], ['battery', 'battery', 'negative'], ['battery2', 'battery', 'negative'], ['R', '', 'in'],
		...VOLTAGES.map((kind) => [kind, (kind.startsWith('s') || kind.endsWith('sin')) ? 'voltage-ac' : 'voltage-dc', 'negative']),
		...CURRENTS.map((kind) => [kind, (kind.startsWith('s') || kind.endsWith('sin')) ? 'current-ac' : 'current-dc', 'negative']),
		['D', '', 'anode'], ['diode', '', 'anode'], ['empty diode', '', 'anode'], ['full diode', '', 'anode'], ['zD', 'zener', 'anode'], ['leD', 'led', 'anode'],
		['nos', 'spst', 'in'], ['ospst', 'spst', 'in'],
		...['normal open switch', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst'].map((kind) => [kind, 'spst', 'in']),
		['ncs', 'spst-closed', 'in'], ['normal closed switch', 'spst-closed', 'in'],
		...['push button', 'nopb', 'normally open push button'].map((kind) => [kind, 'pushbutton', 'in']),
		['ncpb', 'pushbutton-nc', 'in'], ['normally closed push button', 'pushbutton-nc', 'in'],
		...['vR', 'variable resistor', 'variable american resistor', 'variable european resistor', 'vC', 'variable capacitor'].map((kind) => [kind, 'variable', 'in']),
		...['eC', 'ecapacitor', 'elko', 'cC', 'curved capacitor'].map((kind) => [kind, 'polarized', 'in']),
		['lamp', 'lamp', 'in'], ['bulb', 'lamp', 'in'], ['fuse', 'fuse', 'in'], ['ammeter', 'ammeter', 'in'], ['voltmeter', 'voltmeter', 'in']
	])('gives %s the variant %j core draws it with, from its %s port', (kind, variant, canonical) => {
		expect(specOf(kind).spec).toMatchObject({ variant, canonical });
	});

	// Every other diode CircuiTikZ draws stays out, its long name and its filled, empty or stroked short one alike (R-4.4.1).
	it.each([['v'], ['i'], ['r'], ['Resistor'], ['generic'],
		['d'], ['Diode'], ['zd'], ['ZD'], ['LED'], ['led'], ['Zener diode'], ['stroke diode'], ['empty Zener diode'], ['full led'],
		['D*'], ['Do'], ['D-'], ['zD*'], ['zDo'], ['leD*'], ['leDo'], ['zzD'], ['sD'], ['tD'], ['pD'], ['lasD'], ['VC'], ['tvsD'], ['shD'], ['biD'],
		['Schottky diode'], ['photodiode'], ['varcap'], ['Ty'], ['Tr'],
		// Battery names match exactly too; batteryone and batterytwo are CircuiTikZ's internal names, not keys (tectonic).
		['Battery'], ['Battery2'], ['battery 1'], ['battery3'], ['batteryone'], ['batterytwo'], ['solar'],
		// Every other switch name, long or short; names match exactly. The pressed buttons (nopbc, ncpbo) draw the
		// opposite of what they are, so they stay out (#42); pushbutton and ncpushbutton are shapes, not keys (tectonic).
		['NCS'], ['Push button'], ['pushbutton'], ['ncpushbutton'], ['nopbc'], ['ncpbo'], ['normally open push button closed'], ['normally closed push button open'], ['NOS'], ['Nos'], ['OSPST'], ['CSPST'], ['SPST'], ['Switch'], ['Closing switch'], ['closingswitch'], ['normal open'], ['switches'],
		['onos'], ['cnos'], ['oncs'], ['cncs'], ['spdt'], ['toggle switch'], ['ncib'], ['noib'], ['cute open switch'], ['cosw'], ['ccsw'], ['nos*'], ['ospst-'],
		// Controlled, DC-only and noise sources stay out (#47); vsourceEU is not one of the names #47 settled. afuse marks one end, which core's fuse cannot;
		// core has no ohmmeter, oscilloscope, probe or meter with an arrow (rmeterwa); names match exactly.
		['american controlled voltage source'], ['american controlled current source'], ['isourceam'], ['vsourceEU'], ['cV'], ['cI'], ['csV'], ['sqV'], ['dcvsource'], ['dcisource'], ['nV'], ['Voltage source'],
		['afuse'], ['asymmetric fuse'], ['ohmmeter'], ['rmeterwa'], ['oscope'], ['iloop'], ['qvprobe'],
		// #51: a potentiometer's wiper is a third terminal, polar capacitor curves the plate cC draws straight, and core has no
		// impedance. CircuiTikZ has no rheostat; vcapacitor and ccapacitor are shapes, not keys.
		...['pR', 'potentiometer', 'american potentiometer', 'european potentiometer', 'pC', 'polar capacitor', 'ageneric', 'tgeneric', 'xgeneric', 'sgeneric',
			'singeneric', 'fullgeneric', 'tfullgeneric', 'cpe', 'rheostat', 'vcapacitor', 'ccapacitor', 'vr', 'EC', 'Elko', 'vL', 'variable inductor', 'thR', 'phR', 'ldR', 'sR', 'sC'].map((kind) => [kind]),
		['Lamp'], ['Bulb'], ['Fuse'], ['Ammeter'], ['Voltmeter'], ['lamps'], ['volt meter']])('refuses the unknown kind %s, and names no kind for it', (kind) => {
		// Sorted by column: the to[ comes before the key inside it.
		expect(messages(kind)).toEqual([expected('one supported component kind in to[...]'), unsupported(`Option ${kind}`)]);
	});

	it('needs a kind even when every other key is valid', () => {
		expect(specOf('l=x').spec).toBeUndefined();
		expect(messages('l=x,invert')).toEqual([expected('one supported component kind in to[...]')]);
	});

	const kinds = ['R', 'resistor', 'C', 'L', 'battery1', 'battery', 'battery2', 'D', 'empty diode', 'zD', 'leD', 'nos', 'ospst', 'short', 'lamp', 'fuse', 'ammeter', 'V', 'sI', 'vR', 'vC', 'eC', 'cC'];
	it.each(kinds.flatMap((a) => kinds.map((b) => [a, b])))('refuses two kinds, %s then %s, at the second', (a, b) => {
		const { diagnostics } = specOf(`${a},${b}`);
		expect(diagnostics).toEqual([expect.objectContaining({ code: 'syntax', message: expected('exactly one component kind in to[...]'), column: 16 + a.length + 1 })]);
	});
});

// eXeLearning's AI prompt asks for rmeter with t=A or t=V (common_edition.js line 1135): the generic round meter,
// whose t sets the text it draws (pgfcircbipoles.tex shape rmeter, bipoles/twoport/text).
describe('rmeter with t=A or t=V (R-4.4.1, R-4.4.2)', () => {
	it.each([['rmeter,t=A', 'ammeter'], ['t=A,rmeter', 'ammeter'], ['rmeter,t=V', 'voltmeter'], ['rmeter,t=V,invert', 'voltmeter'], ['rmeter=x,t=A', 'ammeter']])('reads to[%s] as a meter of type %s', (keys, variant) => {
		expect(specOf(keys)).toEqual({ diagnostics: [], spec: expect.objectContaining({ kind: 'meter', prefix: 'P', color: 'slate', variant, first: 'in', last: 'out' }) });
	});

	it('keeps rmeter\'s label and invert', () => {
		expect(specOf('rmeter=$I_1$,t=A,invert').spec).toMatchObject({ label: 'I_1', inverted: true });
	});

	// t=constructor and the like must not reach Object.prototype (R-6.4).
	it.each(['rmeter', 'rmeter,t=W', 'rmeter,t=a', 'rmeter,t=$A$', 'rmeter,t=', 'rmeter,t=constructor', 'rmeter,t=toString',
		'rmeter,t=valueOf', 'rmeter,t=hasOwnProperty', 'rmeter,t=__proto__'])('refuses to[%s] over the whole to[...]', (keys) => {
		const { spec, diagnostics } = specOf(keys);
		expect(spec).toBeUndefined();
		expect(diagnostics).toEqual([{ code: 'unsupported', message: unsupported('rmeter without t=A or t=V'), line: 2, column: 13, endColumn: 17 + keys.length, severity: 'error' }]);
	});

	it('refuses t on to[R, rmeter, t=W], where R won the kind', () => {
		expect(messages('R,rmeter,t=W')).toEqual([expected('exactly one component kind in to[...]'), unsupported('Option t')]);
	});

	it.each(['R,t=A', 'ammeter,t=A', 'voltmeter,t=V', 'lamp,t=V'])('refuses t on to[%s], which is not an rmeter', (keys) => {
		expect(messages(keys)).toEqual([unsupported('Option t')]);
	});

	it('refuses a bare t, and the rmeter it leaves without text', () => {
		expect(messages('rmeter,t')).toEqual([unsupported('rmeter without t=A or t=V'), unsupported('Option t')]);
	});

	it('refuses a second t', () => {
		expect(messages('rmeter,t=A,t=V')).toEqual([unsupported('Option t')]);
	});

	it('converts eXe\'s prompt form end to end', () => {
		const result = convertCircuitikz('\\begin{circuitikz}\\draw (0,0) to[battery1] (2,0) to[rmeter, t=A] (2,2) -- (0,2) to[rmeter, t=V] (0,0);\\end{circuitikz}');
		expect(result.diagnostics).toEqual([]);
		expect(result.source).toContain('meter:P1 at (280, 180) #slate [type=ammeter orientation=up]');
		expect(result.source).toContain('meter:P2 at (80, 180) #slate [type=voltmeter orientation=down]');
	});
});

describe('labels in to[...] (R-4.4.2, R-4.4.5)', () => {
	const keyed = (key: string, text: string) => key === 'NAME' ? `R=${text}` : `R,${key}=${text}`;
	it.each(LABEL_KEYS.flatMap((a) => LABEL_KEYS.filter((b) => b !== 'NAME' || a !== 'NAME').map((b) => [a, b])))('refuses two label keys, %s then %s', (a, b) => {
		const keys = a === 'NAME' ? `R=one,${b}=two` : b === 'NAME' ? `${a}=one,R=two` : `R,${a}=one,${b}=two`;
		const found = messages(keys);
		expect(found.filter((m) => m === expected('exactly one label-bearing option'))).toHaveLength(1);
		// The first label key wins nothing: the part is still refused, and the first is kept for the warning only.
		expect(specOf(keys).spec?.label).toBe('one');
	});

	it.each([
		['NAME', undefined], ['l', undefined],
		['l^', 'ccw'], ['a^', 'ccw'],
		['l_', 'cw'], ['a', 'cw'], ['a_', 'cw']
	] as const)('takes %s=text with labelSide %s and no warning, even in strict mode', (key, labelSide) => {
		expect(specOf(keyed(key, 'x'))).toEqual({ spec: expect.objectContaining({ label: 'x', labelSide }), diagnostics: [] });
		expect(specOf(keyed(key, 'x'), '', true)).toEqual({ spec: expect.objectContaining({ label: 'x', labelSide }), diagnostics: [] });
	});

	it.each(['l', 'l_', 'a'])('refuses %s with no value, which carries no label', (key) => {
		expect(messages(`R,${key}`)).toEqual([unsupported(`Option ${key}`)]);
	});

	it.each(['R=', 'R,l=', 'R=$$', 'R={$$}'])('refuses the empty label %s', (keys) => {
		expect(messages(keys)).toContain(expected('a non-empty label'));
	});
});

describe('invert and voltage dir (R-4.4.3)', () => {
	it.each([
		['R', '', 'in', 'out'], ['R,invert', '', 'out', 'in'], ['R,invert,invert', '', 'out', 'in'], ['invert,R', '', 'out', 'in'],
		['R', '[voltage dir=RP]', 'in', 'out'], ['R,invert', '[voltage dir=RP]', 'out', 'in'], ['R', '[voltage dir=EF]', 'in', 'out'],
		// The three batteries alike, as tectonic draws their long plate under each choice (R-4.4.3).
		...['battery1', 'battery', 'battery2'].flatMap((kind) => [
			[kind, '', 'positive', 'negative'], [`${kind},invert`, '', 'negative', 'positive'], [`invert,${kind}`, '', 'negative', 'positive'],
			[`${kind},invert,invert`, '', 'negative', 'positive'],
			[kind, '[voltage dir=RP]', 'negative', 'positive'], [`${kind},invert`, '[voltage dir=RP]', 'positive', 'negative'],
			[`${kind},invert,invert`, '[voltage dir=RP]', 'positive', 'negative'], [kind, '[voltage dir=RP,thick]', 'negative', 'positive'],
			[kind, '[voltage dir=EF]', 'negative', 'positive'], [`${kind},invert`, '[voltage dir=EF]', 'positive', 'negative'],
			[kind, '[voltage dir=old]', 'positive', 'negative'], [`${kind},invert`, '[voltage dir=old]', 'negative', 'positive'],
			[kind, '[voltage dir=noold]', 'positive', 'negative'], [`${kind},invert`, '[voltage dir=noold]', 'negative', 'positive'],
			[kind, '[voltage dir=RP,voltage dir=old]', 'positive', 'negative'], [kind, '[voltage dir=old,voltage dir=EF]', 'negative', 'positive']
		]),
		// #47's table: the terminal at the start of V and sV under each voltage dir, the last one winning, and invert swapping it.
		...VOLTAGES.flatMap((kind) => [
			[kind, '', 'positive', 'negative'], [`${kind},invert`, '', 'negative', 'positive'], [`invert,${kind}`, '', 'negative', 'positive'],
			[kind, '[voltage dir=noold]', 'positive', 'negative'], [kind, '[voltage dir=old]', 'negative', 'positive'],
			[kind, '[voltage dir=RP]', 'negative', 'positive'], [kind, '[voltage dir=EF]', 'positive', 'negative'],
			[`${kind},invert`, '[voltage dir=old]', 'positive', 'negative'], [`${kind},invert`, '[voltage dir=EF]', 'negative', 'positive'],
			[kind, '[voltage dir=old,voltage dir=EF]', 'positive', 'negative'], [kind, '[voltage dir=EF,voltage dir=RP]', 'negative', 'positive']
		]),
		// I and sI point from start to end under every voltage dir.
		...CURRENTS.flatMap((kind) => ['', '[voltage dir=noold]', '[voltage dir=old]', '[voltage dir=RP]', '[voltage dir=EF]'].flatMap((env) => [
			[kind, env, 'positive', 'negative'], [`${kind},invert`, env, 'negative', 'positive']
		])),
		// voltage dir turns batteries round, and nothing else: not a diode, not a switch.
		...['D', 'diode', 'empty diode', 'full diode', 'zD', 'leD'].flatMap((kind) => [
			[kind, '', 'anode', 'cathode'], [`${kind},invert`, '', 'cathode', 'anode'], [`invert,${kind}`, '', 'cathode', 'anode'],
			[`${kind},invert,invert`, '', 'cathode', 'anode'], [kind, '[voltage dir=RP]', 'anode', 'cathode'], [`${kind},invert`, '[voltage dir=RP]', 'cathode', 'anode'],
			[kind, '[voltage dir=EF]', 'anode', 'cathode']
		]),
		...['nos', 'ospst', 'normal open switch', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst', 'ncs', 'normal closed switch', 'push button', 'nopb', 'normally open push button', 'ncpb', 'normally closed push button', 'lamp', 'bulb', 'fuse', 'ammeter', 'voltmeter'].flatMap((kind) => [
			[kind, '', 'in', 'out'], [`${kind},invert`, '', 'out', 'in'], [`invert,${kind}`, '', 'out', 'in'],
			[`${kind},invert,invert`, '', 'out', 'in'], [kind, '[voltage dir=RP]', 'in', 'out'], [`${kind},invert`, '[voltage dir=RP]', 'out', 'in'],
			[kind, '[voltage dir=EF]', 'in', 'out']
		])
	])('%s in %s starts at %s and ends at %s', (keys, env, start, end) => {
		const { spec } = specOf(keys, env);
		expect(spec!.inverted ? [spec!.last, spec!.first] : [spec!.first, spec!.last]).toEqual([start, end]);
	});

	it.each(['invert=true', 'invert=1', 'invert={}'])('refuses %s, which is not the bare invert flag', (keys) => {
		expect(messages(`R,${keys}`)).toEqual([unsupported('Option invert')]);
	});

	it('refuses fixbatteries as a to[...] key too', () => {
		expect(messages('battery1,fixbatteries')).toEqual([unsupported('Option fixbatteries')]);
	});
});

describe('voltage and current sources (#47, R-4.4.3)', () => {
	/** The terminal of each source that the resistor after it meets, in a chain V, R, I, R, battery1, R. */
	const ends = (env: string, v = 'V', i = 'I') => {
		const result = convertCircuitikz(`\\begin{circuitikz}${env}\n\\draw (0,0) to[${v}] (2,0) to[R] (4,0) to[${i}] (6,0) to[R] (8,0) to[battery1] (10,0) to[R] (12,0);\n\\end{circuitikz}`);
		expect(result.diagnostics, env).toEqual([]);
		return [1, 2, 3].map((n) => result.source!.split('\n').find((line) => line.includes(` -> R${n}.in `))!.split(' ')[0]);
	};

	// Sirneij's table on #47, written out by hand: the end of each source is the terminal opposite its start.
	it.each([
		['', ['V1.negative', 'I1.negative', 'B1.negative']],
		['[voltage dir=noold]', ['V1.negative', 'I1.negative', 'B1.negative']],
		['[voltage dir=old]', ['V1.positive', 'I1.negative', 'B1.negative']],
		['[voltage dir=RP]', ['V1.positive', 'I1.negative', 'B1.positive']],
		['[voltage dir=EF]', ['V1.negative', 'I1.negative', 'B1.positive']],
		['[voltage dir=RP,voltage dir=EF]', ['V1.negative', 'I1.negative', 'B1.positive']],
		['[voltage dir=EF,voltage dir=old]', ['V1.positive', 'I1.negative', 'B1.negative']]
	])('under %j V, I and battery1 meet the next resistor at %j', (env, terminals) => {
		expect(ends(env)).toEqual(terminals);
		expect(ends(env, 'american voltage source', 'isourceAM')).toEqual(terminals);
		expect(ends(env, 'vsourceAM', 'american current source')).toEqual(terminals);
		expect(ends(env, 'sV', 'sI')).toEqual(terminals);
	});

	it('gives V and I their own designators and core types', () => {
		const { source } = convertCircuitikz('\\begin{circuitikz}\n\\draw (0,0) to[V=$E$] (0,2) to[sI] (2,2) to[sV] (2,0) to[I, l=$J$] (0,0);\n\\end{circuitikz}');
		expect(source!.split('\n').filter((line) => line.startsWith('source:'))).toEqual([
			// Core draws each from negative to positive, so the orientation points back at the start of its path.
			'source:V1 at (80, 180) #blue [type=voltage-dc orientation=down]',
			'source:I1 at (180, 80) #blue [type=current-ac orientation=left]',
			'source:V2 at (280, 180) #blue [type=voltage-ac orientation=up]',
			'source:I2 "J" at (180, 280) #blue [type=current-dc]'
		]);
	});

	it.each(['V=$E$,invert', 'invert,V=$E$', 'I=$J$,invert', 'sV=x,invert', 'sI=x,invert', 'vsource=E,invert', 'european current source=J,invert'])('keeps the reference independent in to[%s]', (keys) => {
		const { spec, diagnostics } = specOf(keys);
		expect(diagnostics).toEqual([]);
		expect(spec).toMatchObject({ inverted: true, label: undefined, marks: [{ reverse: false }] });
	});

	it.each(['V,invert,l=$E$', 'I,invert,l=$J$', 'V=$E$', 'battery1=$B$,invert', 'R=x,invert'])('keeps to[%s], which has no reversed source arrow', (keys) => {
		expect(specOf(keys).diagnostics).toEqual([]);
	});
});

describe('voltage dir on the environment (R-4.1.2, R-4.4.3)', () => {
	/** The terminal of a battery drawn from (0,0) to (2,0) that the resistor after it meets. */
	const joined = (env: string, keys = 'battery1') => {
		const result = convertCircuitikz(`\\begin{circuitikz}${env}\n\\draw (0,0) to[${keys}] (2,0) to[R] (4,0);\n\\end{circuitikz}`);
		expect(result.diagnostics.filter((d) => d.severity === 'error'), env).toEqual([]);
		return result.source!.split('\n').find((line) => line.endsWith('-> R1.in #blue [ortho]'))!.split(' ')[0];
	};

	// CircuiTikZ pgfcirc.defines.tex: voltage dir is a choice key; RP and EF set \ifpgf@circ@fixbatteries,
	// old and noold clear it, and the tikz key of the same name forwards to it, so it works on the environment.
	it.each([
		['', 'B1.negative'],
		['[voltage dir=RP]', 'B1.positive'], ['[voltage dir=EF]', 'B1.positive'],
		['[voltage dir=old]', 'B1.negative'], ['[voltage dir=noold]', 'B1.negative'],
		['[voltage dir = RP]', 'B1.positive'], ['[voltage  dir=EF]', 'B1.positive'], ['[voltage dir=RP,]', 'B1.positive'],
		['[thick,voltage dir=RP]', 'B1.positive']
	])('%s puts %s at the end of the battery', (env, terminal) => {
		expect(joined(env)).toBe(terminal);
	});

	// tectonic, battery and battery2 under each choice: the long plate is where battery1 puts it.
	it.each(['battery', 'battery2'].flatMap((kind) => [
		['', 'B1.negative'], ['[voltage dir=RP]', 'B1.positive'], ['[voltage dir=EF]', 'B1.positive'],
		['[voltage dir=old]', 'B1.negative'], ['[voltage dir=noold]', 'B1.negative']
	].flatMap(([env, terminal]) => [[kind, env, terminal], [`${kind},invert`, env, terminal === 'B1.positive' ? 'B1.negative' : 'B1.positive']] as [string, string, string][])))(
		'to[%s] under %j meets the resistor at %s, as battery1 does', (keys, env, terminal) => {
			expect(joined(env, keys)).toBe(terminal);
			expect(joined(env, keys.replace(/^battery2?/, 'battery1'))).toBe(terminal);
		});

	// pgfkeys runs the keys in order, so the last voltage dir is the one in force.
	it.each([
		['[voltage dir=RP,voltage dir=old]', 'B1.negative'], ['[voltage dir=EF,voltage dir=noold]', 'B1.negative'],
		['[voltage dir=old,voltage dir=RP]', 'B1.positive'], ['[voltage dir=noold,voltage dir=EF]', 'B1.positive'],
		['[voltage dir=RP,voltage dir=EF]', 'B1.positive'], ['[voltage dir=old,voltage dir=noold]', 'B1.negative'],
		['[voltage dir=RP,thick,voltage dir=old,thin]', 'B1.negative']
	])('%s: the last one wins, %s', (env, terminal) => {
		expect(joined(env)).toBe(terminal);
	});

	it.each([
		['', 'B1.positive'], ['[voltage dir=RP]', 'B1.negative'], ['[voltage dir=EF]', 'B1.negative'],
		['[voltage dir=old]', 'B1.positive'], ['[voltage dir=noold]', 'B1.positive']
	])('invert turns the battery back again: %s puts %s at its end', (env, terminal) => {
		expect(joined(env, 'battery1,invert')).toBe(terminal);
	});

	/** The diagnostics of one document, as code, message and columns on its line. */
	const refused = (source: string) => convertCircuitikz(source).diagnostics.map((d) => [d.code, d.message, d.line, d.column, d.endColumn]);

	it('refuses fixbatteries, which is not a CircuiTikZ key: pgfkeys stops on it', () => {
		expect(refused('\\begin{circuitikz}[fixbatteries]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option fixbatteries'), 1, 20, 32]]);
	});

	// CircuiTikZ stops on each of these (tectonic): pgfkeys knows no such choice, or no key without a value.
	// A blank line inside the value is a paragraph break, refused by the parser (tests/frontend.test.ts).
	it.each(['voltage dir', 'voltage dir=', 'voltage dir=rp', 'voltage dir=Rp', 'voltage dir=ef', 'voltage dir=OLD', 'voltage dir=XY',
		'voltage dir=R P', 'voltage dir=RP EF', 'voltage dir=$RP$'])('refuses [%s] at the key, as CircuiTikZ refuses it', (key) => {
		expect(refused(`\\begin{circuitikz}[${key}]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}`))
			.toEqual([['unsupported', unsupported('Option voltage dir'), 1, 20, 31]]);
	});

	// CircuiTikZ reads each of these as RP: pgfkeys strips the braces, and splits only at the first =. They stay outside
	// the subset, which takes the choice as one bare word.
	it.each(['voltage dir={RP}', 'voltage dir={{RP}}', 'voltage dir=RP=EF'])('refuses [%s] at the key, outside the supported subset', (key) => {
		expect(refused(`\\begin{circuitikz}[${key}]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}`))
			.toEqual([['unsupported', unsupported('Option voltage dir'), 1, 20, 31]]);
	});

	// A comment joins the next line with no space, and the line end and leading blanks go with it (R-4.1.3), as in TeX:
	// compiled with tectonic, voltage dir=R%⏎P sets the flag as RP does.
	it.each([['R% a comment\nP', 'B1.positive'], ['E%\n   F', 'B1.positive'], ['no%\nold', 'B1.negative']])('reads [voltage dir=%j] across the comment: %s', (value, terminal) => {
		expect(joined(`[voltage dir=${value}]`)).toBe(terminal);
	});

	it('reads voltage dir by its name: another key with the value RP is no voltage dir', () => {
		expect(refused('\\begin{circuitikz}[scale=RP]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option scale'), 1, 20, 25]]);
		const warned = convertCircuitikz('\\begin{circuitikz}[color=EF]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}');
		expect(warned.diagnostics.map((d) => d.message)).toEqual([presentation('color')]);
		expect(warned.source).toContain('B1.negative -> R1.in');
	});

	it('takes voltage dir only on the environment, where it holds for the whole circuit', () => {
		expect(refused('\\begin{circuitikz}\n\\draw[voltage dir=RP] (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option voltage dir'), 2, 7, 18]]);
		expect(refused('\\begin{circuitikz}\n\\draw (0,0) to[battery1,voltage dir=RP] (2,0) to[R] (4,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option voltage dir'), 2, 25, 36]]);
	});

	it('reports a refused voltage dir once, wherever it is in the list', () => {
		expect(refused('\\begin{circuitikz}[voltage dir=RP,voltage dir=rp]\n\\draw (0,0) to[battery1] (2,0) to[R] (4,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option voltage dir'), 1, 35, 46]]);
	});
});

describe('european and american resistors (R-4.1.2, R-4.4.1)', () => {
	/** The resistor's line in the document converted from one to[...] under one environment option list. */
	const resistor = (keys: string, env = '') => {
		const result = convertCircuitikz(wrap(keys, env));
		expect(result.diagnostics.filter((d) => d.severity === 'error'), `${env} ${keys}`).toEqual([]);
		return result.source!.split('\n')[0];
	};
	const refused = (source: string) => convertCircuitikz(source).diagnostics.map((d) => [d.code, d.message, d.line, d.column, d.endColumn]);

	// tectonic: R and resistor draw what the last of the two styles set, american with neither; the explicit names
	// always draw their own shape (pgfcircbipoles.tex lines 113-114 and 881-882, pgfcirc.defines.tex line 1185).
	const ENVS: [string, boolean][] = [
		['', false], ['[european resistors]', true], ['[american resistors]', false],
		['[european resistors,american resistors]', false], ['[american resistors,european resistors]', true],
		['[european resistors,european resistors]', true], ['[american resistors,american resistors]', false],
		['[thick,european resistors]', true], ['[european resistors,]', true], ['[european  resistors]', true],
		['[european resistors,thin,american resistors]', false], ['[american resistors,voltage dir=RP,european resistors]', true]
	];
	it.each(ENVS.flatMap(([env, european]) => [
		['R', env, european], ['resistor', env, european], ['european resistor', env, true], ['american resistor', env, false]
	] as [string, string, boolean][]))('to[%s] under %j is IEC: %s', (keys, env, iec) => {
		expect(resistor(keys, env)).toBe(`resistor:R1 at (180, 80) #amber${iec ? ' [standard=iec]' : ''}`);
		// invert swaps the terminals, not the standard.
		const inverted = resistor(`${keys},invert`, env);
		expect(inverted).toBe(`resistor:R1 at (180, 80) #amber [${iec ? 'standard=iec ' : ''}orientation=left]`);
	});

	// pgfcircbipoles.tex lines 885-889: the variable resistors follow the same choice (#51).
	it.each(ENVS.flatMap(([env, european]) => [
		['vR', env, european], ['variable resistor', env, european], ['variable european resistor', env, true], ['variable american resistor', env, false]
	] as [string, string, boolean][]))('to[%s] under %j is a variable resistor, IEC: %s', (keys, env, iec) => {
		const options = `type=variable${iec ? ' standard=iec' : ''}`;
		expect(resistor(keys, env)).toBe(`resistor:R1 at (180, 80) #amber [${options}]`);
		expect(resistor(`${keys},invert`, env)).toBe(`resistor:R1 at (180, 80) #amber [${options} orientation=left]`);
	});

	it.each(['C', 'vC', 'eC', 'cC', 'L', 'battery1', 'D', 'nos'])('leaves to[%s] as it is under [european resistors]', (keys) => {
		const plain = convertCircuitikz(wrap(keys));
		expect(convertCircuitikz(wrap(keys, '[european resistors]'))).toEqual(plain);
		expect(plain.source).not.toContain('standard');
	});

	it('keeps no style from one conversion to the next', () => {
		expect(resistor('R', '[european resistors]')).toContain('standard=iec');
		expect(resistor('R')).toBe('resistor:R1 at (180, 80) #amber');
	});

	it('maps the IEC resistor to its own line, with its label', () => {
		const result = convertCircuitikz('\\begin{circuitikz}[european resistors]\n\n\\draw (0,0)\n  to[R=$R_1$] (2,0);\n\\end{circuitikz}');
		expect(result.source!.split('\n')[0]).toBe('resistor:R1 "R_1" at (180, 80) #amber [standard=iec]');
		expect(result.sourceMap[0]).toEqual({ schemdLine: 1, line: 4, column: 3, endColumn: 14 });
	});

	// [european] also sets logic ports and surge arresters, so it stays refused until every family it sets has a mapping (#52).
	it('refuses [european], pointing to [european resistors, european inductors]', () => {
		expect(refused('\\begin{circuitikz}[european]\n\\draw (0,0) to[R] (2,0);\n\\end{circuitikz}')).toEqual([['unsupported',
			'Option european is not supported, as it also sets styles schemd has no mapping for; use [european resistors, european inductors].', 1, 20, 28]]);
	});

	// CircuiTikZ ignores a value on these styles, and stops on any other spelling; the subset takes the bare key.
	it.each([['european resistors=x', 'european resistors', 38], ['american resistors={}', 'american resistors', 38], ['European resistors', 'European resistors', 38],
		['european resistor', 'european resistor', 37], ['american', 'american', 28], ['european inductor', 'european inductor', 37],
		['european=true', 'european', 28], ['european={}', 'european', 28]])(
		'refuses [%s] at the key', (key, name, end) => {
			expect(refused(`\\begin{circuitikz}[${key}]\n\\draw (0,0) to[R] (2,0);\n\\end{circuitikz}`)).toEqual([['unsupported', unsupported(`Option ${name}`), 1, 20, end]]);
		});

	it('takes the styles only on the environment', () => {
		expect(refused('\\begin{circuitikz}\n\\draw[european resistors] (0,0) to[R] (2,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option european resistors'), 2, 7, 25]]);
		expect(refused('\\begin{circuitikz}\n\\draw (0,0) to[R,european resistors] (2,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option european resistors'), 2, 18, 36]]);
	});

	// [european resistors] holds only on the environment, so off it the message points nowhere.
	it('refuses european on a \\draw as any other key', () => {
		expect(refused('\\begin{circuitikz}\n\\draw[european] (0,0) to[R] (2,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option european'), 2, 7, 15]]);
	});
});

describe('european, american and cute inductors (R-4.1.2, R-4.4.1)', () => {
	const inductor = (keys: string, env = '') => {
		const result = convertCircuitikz(wrap(keys, env));
		expect(result.diagnostics.filter((d) => d.severity === 'error'), `${env} ${keys}`).toEqual([]);
		return result.source!.split('\n')[0];
	};
	const refused = (source: string) => convertCircuitikz(source).diagnostics.map((d) => [d.code, d.message, d.line, d.column, d.endColumn]);

	// tectonic: L and inductor draw what the last inductor style set, cute with none (circuitikz.sty line 360); the explicit
	// names always draw their own shape (pgfcircbipoles.tex lines 1403-1410 and 1865-1885).
	const ENVS: [string, boolean][] = [
		['', false], ['[european inductors]', true], ['[american inductors]', false], ['[cute inductors]', false],
		['[european inductors,american inductors]', false], ['[american inductors,european inductors]', true],
		['[european inductors,cute inductors]', false], ['[cute inductors,european inductors]', true],
		['[european inductors,european resistors]', true], ['[european resistors,american resistors,european inductors]', true],
		['[european inductors,thick,american resistors]', true], ['[european inductors,voltage dir=RP,american inductors]', false]
	];
	it.each(ENVS.flatMap(([env, european]) => [
		['L', env, european], ['inductor', env, european], ['european inductor', env, true], ['american inductor', env, false], ['cute inductor', env, false]
	] as [string, string, boolean][]))('to[%s] under %j is IEC: %s', (keys, env, iec) => {
		expect(inductor(keys, env)).toBe(`inductor:L1 at (180, 80) #purple${iec ? ' [standard=iec]' : ''}`);
		expect(inductor(`${keys},invert`, env)).toBe(`inductor:L1 at (180, 80) #purple [${iec ? 'standard=iec ' : ''}orientation=left]`);
	});

	it('keeps the resistor and inductor styles apart', () => {
		expect(convertCircuitikz(wrap('R', '[european inductors]')).source!.split('\n')[0]).toBe('resistor:R1 at (180, 80) #amber');
		expect(inductor('L', '[european resistors]')).toBe('inductor:L1 at (180, 80) #purple');
		expect(inductor('european inductor', '[european resistors]')).toBe('inductor:L1 at (180, 80) #purple [standard=iec]');
		expect(convertCircuitikz(wrap('european resistor', '[european inductors]')).source!.split('\n')[0]).toBe('resistor:R1 at (180, 80) #amber [standard=iec]');
	});

	it('keeps no style from one conversion to the next', () => {
		expect(inductor('L', '[european inductors]')).toContain('standard=iec');
		expect(inductor('L')).toBe('inductor:L1 at (180, 80) #purple');
	});

	it.each([['european inductors=x', 'european inductors', 38], ['american inductors=true', 'american inductors', 38], ['cute inductors={}', 'cute inductors', 34], ['European inductors', 'European inductors', 38]])(
		'refuses [%s] at the key', (key, name, end) => {
			expect(refused(`\\begin{circuitikz}[${key}]\n\\draw (0,0) to[L] (2,0);\n\\end{circuitikz}`)).toEqual([['unsupported', unsupported(`Option ${name}`), 1, 20, end]]);
		});

	it('takes the styles only on the environment', () => {
		expect(refused('\\begin{circuitikz}\n\\draw[european inductors] (0,0) to[L] (2,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option european inductors'), 2, 7, 25]]);
		expect(refused('\\begin{circuitikz}\n\\draw (0,0) to[L,american inductors] (2,0);\n\\end{circuitikz}'))
			.toEqual([['unsupported', unsupported('Option american inductors'), 2, 18, 36]]);
	});
});

describe('short (R-4.4.1)', () => {
	it('is a wire with nothing else to say', () => {
		expect(specOf('short')).toEqual({ spec: expect.objectContaining({ kind: 'wire', prefix: '' }), diagnostics: [] });
	});

	it.each(['short=x', 'short,l=x', 'short,invert', 'short,a=x'])('refuses a label or invert on %s', (keys) => {
		expect(messages(keys)).toContain(unsupported('Labels or invert on short wires'));
	});
});

// CircuiTikZ's open draws nothing between its two points (pgfcircbipoles.tex, shape open); eXeLearning's AI prompt lists it.
describe('open (R-4.4.1)', () => {
	it('leaves neither a part nor a wire', () => {
		const source = wrap('open'), d = new Diagnostics(false);
		const tree = parse(scan(source, d), d)!;
		expect(segmentsOf(resolveCoordinates(tree, d), source, stylesOf(tree.keys), d)).toEqual([]);
		expect(d.sorted()).toEqual([]);
	});

	it.each(['open=x', 'open,l=x', 'open,invert', 'open,a=x'])('refuses a label or invert on %s, which nothing would show', (keys) => {
		expect(convertCircuitikz(wrap(keys)).diagnostics).toEqual([{ code: 'unsupported', message: unsupported('Labels or invert on open'), line: 2, column: 13, endColumn: 17 + keys.length, severity: 'error' }]);
	});

	it('connects nothing: the parts on either side of it stay apart', () => {
		expect(convertCircuitikz(wrap('R', '').replace('to[R] (2,0);', 'to[R] (2,0) to[open] (2,2) to[C] (0,2);')).source).toBe(
			'resistor:R1 at (180, 280) #amber\ncapacitor:C1 at (180, 80) #cyan [orientation=left]\n'
		);
	});
});

describe('other keys in to[...] (R-4.4.2, R-5.4)', () => {
	const PRESENTATION = ['mirror', 'thick', 'thin', 'dashed'], POLES = ['-*', '*-', '*-*', '-o', 'o-', 'o-o', '*-o', 'o-*'];
	it.each(PRESENTATION)('ignores the bare %s with a warning', (key) => {
		expect(specOf(`R,${key}`)).toEqual({ spec: expect.objectContaining({ kind: 'resistor' }), diagnostics: [expect.objectContaining({ severity: 'warning', message: presentation(key) })] });
		expect(specOf(`R,${key}`, '', true).diagnostics.map((d) => d.severity)).toEqual(['error']);
	});

	it.each(POLES)('leaves the pole key %s to the graph, which knows what is at its point (#53)', (key) => {
		expect(specOf(`R,${key}`, '', true)).toEqual({ spec: expect.objectContaining({ kind: 'resistor' }), diagnostics: [] });
	});

	it.each([...PRESENTATION, ...POLES])('refuses %s=value, which is not the bare key', (key) => {
		expect(messages(`R,${key}=1`)).toEqual([unsupported(`Option ${key}`)]);
	});

	it.each(['color=red', 'line width=1pt'])('ignores %s with a warning', (keys) => {
		expect(specOf(`R,${keys}`).diagnostics.map((d) => d.severity)).toEqual(['warning']);
	});

	it.each(['color', 'line width'])('refuses a bare %s, which has no value to ignore', (key) => {
		expect(messages(`R,${key}`)).toEqual([unsupported(`Option ${key}`)]);
	});

	it.each(['v>^=2', 'i>>=1', 'nn=a', 'Name=a', '-', 'oo', 'scale=2', 'bipole nodes', 'european', 'f>'])('refuses %s', (keys) => {
		expect(messages(`R,${keys}`)).toEqual([unsupported(`Option ${keys.split('=')[0]}`)]);
	});

	it('reports every refused key, not just the first', () => {
		expect(messages('R,v>>=2,thick,i>>=1').map((m) => m.slice(0, 20))).toEqual([unsupported('Option v>>'), presentation('thick'), unsupported('Option i>>')].map((m) => m.slice(0, 20)));
	});
});

describe('label text (R-4.5.1 to R-4.5.3)', () => {
	const TEXT = new Set([..."abcxyzABCXYZ0123456789 .,-+/():'"]);
	/* $ opens math, % a comment, \ a command, braces group; , ; [ ] end or break the option list. */
	const STRUCTURE = new Set([...'$%\\{},;[]']);
	const printable = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => !/[a-zA-Z0-9]/.test(c));

	it.each(printable.filter((c) => !STRUCTURE.has(c)))('text label a%sb is kept or refused by the R-4.5.3 list', (c) => {
		const result = convertCircuitikz(wrap(`R=a${c}b`));
		if (TEXT.has(c)) expect([result.ok, result.diagnostics]).toEqual([true, []]);
		else expect(result.diagnostics.map((d) => d.message)).toEqual([unsupported(`Label character ${c}`)]);
	});

	it.each(printable.filter((c) => !STRUCTURE.has(c) || c === ',' || c === ']'))('math label $a%sb$ adds only _ and ^ to the text list', (c) => {
		const result = convertCircuitikz(wrap(`R=$a${c}b$`));
		if (TEXT.has(c) || '_^'.includes(c)) expect([result.ok, result.diagnostics]).toEqual([true, []]);
		else expect(result.diagnostics.map((d) => d.message)).toEqual([unsupported(`Label character ${c}`)]);
	});

	it('refuses the double quote, which core\'s DSL cannot escape', () => {
		expect(messages('R="x"')).toEqual([unsupported('Label character "'), unsupported('Label character "')]);
	});

	it.each([
		['100', '100'], ['Bob\'s 100.5 / (2): +', "Bob's 100.5 / (2): +"], ['a  b', 'a b'], ['α', 'α'], ['Ω1', 'Ω1'], ['日本', '日本'],
		['$R_1$', 'R_1'], ['{$R_1$}', 'R_1'], ['$R_{1}^{2}$', 'R_{1}^{2}'], ['$R_{1}\\,\\Omega$', 'R_{1} \\Omega'],
		['$a\\;b\\ c$', 'a b c'], ['$\\mu$', '\\mu'], ['$2\\pi$', '2\\pi']
	])('transcribes %s as %s, adding no units', (text, label) => {
		expect(specOf(`R=${text}`)).toEqual({ spec: expect.objectContaining({ label }), diagnostics: [] });
	});

	const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho varsigma sigma tau upsilon phi chi psi omega'.split(' ');
	const COMMANDS = [
		...GREEK,
		...GREEK.filter((g) => g !== 'varsigma').map((g) => g[0]!.toUpperCase() + g.slice(1)),
		...'varepsilon varphi ohm cdot times div pm mp sqrt infty circ degree le leq ge geq ne neq approx propto equiv sim langle rangle oplus otimes dagger angle parallel perp partial nabla sum int prod neg land lor hbar ell to rightarrow leftarrow leftrightarrow Rightarrow dots ldots'.split(' ')
	];
	it.each(COMMANDS)('keeps \\%s in math, expands it in core, and refuses it in text', (name) => {
		expect(specOf(`R=$\\${name}$`).spec?.label).toBe(`\\${name}`);
		expect(parseMathLabel(`\\${name}`).map((x) => x.value).join('')).not.toContain('\\');
		expect(messages(`R=\\${name}`)).toEqual([unsupported(`Label command \\${name}`)]);
	});

	it.each(['frac', 'text', 'SI', 'textbf', 'si', 'vec'])('refuses \\%s, which core\'s math subset lacks', (name) => {
		expect(messages(`R=$\\${name}$`)).toEqual([unsupported(`Label command \\${name}`)]);
	});

	it('rewrites \\surd to \\sqrt in math and refuses it in text', () => {
		expect(specOf('R=$\\surd$').spec?.label).toBe('\\sqrt');
		expect(specOf('R=\\ensuremath{\\surd}x').spec?.label).toBe('\\sqrt{}x');
		expect(parseMathLabel(specOf('R=\\ensuremath{\\surd}2').spec!.label!).map((x) => x.value).join('')).toBe('√2');
		expect(messages('R=\\surd')).toEqual([unsupported('Label command \\surd')]);
	});

	it('keeps \\: as a math spacing escape and refuses it in text', () => {
		expect(specOf('R=$a\\:b$').spec?.label).toBe('a b');
		expect(messages('R=a\\:b')).toEqual([unsupported('Label command \\:')]);
	});

	// All 46 Unicode symbols rewritten by eXeLearning's normalizer (exelearning/exelearning#2908),
	// both in their normalized \ensuremath{...} forms and as direct Unicode characters.
	const EXE_SYMBOLS: readonly (readonly [string, string, string])[] = [
		['Ω', '\\Omega', 'Ω'], ['Γ', '\\Gamma', 'Γ'], ['Δ', '\\Delta', 'Δ'], ['Θ', '\\Theta', 'Θ'], ['Λ', '\\Lambda', 'Λ'],
		['Π', '\\Pi', 'Π'], ['Σ', '\\Sigma', 'Σ'], ['Φ', '\\Phi', 'Φ'], ['Ψ', '\\Psi', 'Ψ'],
		['α', '\\alpha', 'α'], ['β', '\\beta', 'β'], ['γ', '\\gamma', 'γ'], ['δ', '\\delta', 'δ'], ['ε', '\\varepsilon', 'ε'],
		['η', '\\eta', 'η'], ['θ', '\\theta', 'θ'], ['λ', '\\lambda', 'λ'], ['µ', '\\mu', 'μ'], ['μ', '\\mu', 'μ'],
		['ν', '\\nu', 'ν'], ['π', '\\pi', 'π'], ['ρ', '\\rho', 'ρ'], ['σ', '\\sigma', 'σ'], ['τ', '\\tau', 'τ'],
		['φ', '\\varphi', 'φ'], ['χ', '\\chi', 'χ'], ['ψ', '\\psi', 'ψ'], ['ω', '\\omega', 'ω'],
		['×', '\\times', '×'], ['÷', '\\div', '÷'], ['±', '\\pm', '±'], ['∓', '\\mp', '∓'], ['·', '\\cdot', '·'],
		['≤', '\\leq', '≤'], ['≥', '\\geq', '≥'], ['≠', '\\neq', '≠'], ['≈', '\\approx', '≈'], ['∞', '\\infty', '∞'],
		['√', '\\surd', '√'], ['∝', '\\propto', '∝'], ['∠', '\\angle', '∠'], ['°', '^\\circ', '∘'],
		['→', '\\rightarrow', '→'], ['←', '\\leftarrow', '←'], ['↔', '\\leftrightarrow', '↔'], ['⇒', '\\Rightarrow', '⇒']
	];
	it.each(EXE_SYMBOLS)('accepts eXeLearning %s both as \\ensuremath{%s} and directly', (unicode, tex, drawnFromTex) => {
		const normalized = specOf(`R=\\ensuremath{${tex}}`);
		expect(normalized.diagnostics).toEqual([]);
		expect(parseMathLabel(normalized.spec!.label!).map((x) => x.value).join('')).toBe(drawnFromTex);
		const direct = specOf(`R=${unicode}`);
		expect(direct).toEqual({ spec: expect.objectContaining({ label: unicode }), diagnostics: [] });
	});

	// What eXeLearning's normalizer stores (exelearning/exelearning#2908): core 1.4.0
	// prints \mathrm literally, so the converter drops it and keeps its group.
	it.each([
		['{$1\\,\\mathrm{k}\\Omega$}', '1 {k}\\Omega', '1 kΩ'], ['{$5\\,\\mathrm{V}$}', '5 {V}', '5 V'],
		['{$10\\,\\mu\\mathrm{F}$}', '10 \\mu{F}', '10 μF'], ['$\\mu\\mathrm F$', '\\mu{}F', 'μF'], ['$\\mathrm {k}$', '{k}', 'k'],
		['10 \\ensuremath{\\Omega}', '10 \\Omega', '10 Ω'], ['10\\ensuremath {\\Omega} x', '10\\Omega x', '10Ω x'],
		['\\ensuremath{\\mu}F', '\\mu{}F', 'μF'], ['a\\ensuremath{x_{1} y}b', 'ax_{1}yb', 'ax1yb'], ['$10\\,\\ensuremath{\\Omega}$', '10 {\\Omega}', '10 Ω'],
		['45\\ensuremath{^\\circ}', '45^\\circ', '45∘'], ['25 \\ensuremath{^\\circ}C', '25 ^\\circ{}C', '25 ∘C'],
		['Phase 45\\ensuremath{^\\circ} at 25 \\ensuremath{^\\circ}C', 'Phase 45^\\circ at 25 ^\\circ{}C', 'Phase 45∘ at 25 ∘C'],
		['Phase 45° at 25 °C', 'Phase 45° at 25 °C', 'Phase 45° at 25 °C']
	])('reads %s as %s, drawn %s', (text, label, drawn) => {
		expect(specOf(`R=${text}`)).toEqual({ spec: expect.objectContaining({ label }), diagnostics: [] });
		expect(parseMathLabel(label).map((x) => x.value).join('')).toBe(drawn);
	});

	it.each([
		['R=\\mathrm{k}', ['Label command \\mathrm', 'Label character {', 'Label character }']],
		['R=\\ensuremath{\\frac}', ['Label command \\frac']], ['R=\\ensuremath{\\mathrm{k}\\Omega}', []]
	])('in text, %s raises %j', (keys, refused) => {
		expect(messages(keys)).toEqual(refused.map(unsupported));
	});

	it.each([
		// Each reported at the command's own span (review of #32).
		['$V\\ensuremath$', '\\ensuremath', 'a braced argument after \\ensuremath', []],
		['$\\ensuremath$', '\\ensuremath', 'a braced argument after \\ensuremath', []],
		['$V\\ensuremath\\Omega$', '\\ensuremath', 'a braced argument after \\ensuremath', []],
		['\\ensuremath\\Omega', '\\ensuremath', 'a braced argument after \\ensuremath', [unsupported('Label command \\Omega')]],
		['$I\\mathrm$', '\\mathrm', 'an argument after \\mathrm', []],
		['$\\mathrm$', '\\mathrm', 'an argument after \\mathrm', []],
		['${\\mathrm}F$', '\\mathrm', 'an argument after \\mathrm', []],
		['\\ensuremath{\\mathrm}', '\\mathrm', 'an argument after \\mathrm', []]
	])('refuses %s, a command missing its argument, at the command', (label, command, what, others) => {
		const source = wrap(`R,l=${label}`), result = convertCircuitikz(source);
		const column = source.split('\n')[1]!.indexOf(command) + 1;
		expect(result.ok).toBe(false);
		expect(result.diagnostics).toEqual([
			{ code: 'syntax', severity: 'error', message: expected(what), line: 2, column, endColumn: column + command.length },
			...others.map((message) => expect.objectContaining({ message }))
		]);
	});

	it.each([['\\,'], ['\\;'], ['\\ ']])('refuses the math space %s outside math', (command) => {
		expect(messages(`R=a${command}b`)).toEqual([unsupported(`Label command ${command}`)]);
	});

	it.each([['a\nb', 'a b'], ['a\rb', 'a b'], ['a\r\nb', 'a b'], ['a\tb', 'a b'], ['a %gone\nb', 'a b'], ['a%gone\n  b', 'ab'], ['a\n\tb', 'a b'],
		['a \n b', 'a b'], ['a%one\n  %two\n  b', 'ab'], ['a%one\r\n b', 'ab'], ['a%one\rb', 'ab'], ['a \t \t b', 'a b']
	])('reads the gap in %j as TeX does, giving %j', (text, label) => {
		// Checked against CircuiTikZ with tectonic: x3a%gone<line end>   b prints x3ab.
		expect(specOf(`R=${text}`).spec?.label).toBe(label);
	});

	it.each([['R=\\alpha\\beta', ['\\alpha', '\\beta']], ['R=$\\frac$', ['\\frac']]])('reports only the refused commands of %s, not an empty label as well', (keys, commands) => {
		expect(messages(keys)).toEqual(commands.map((c) => unsupported(`Label command ${c}`)));
	});

	it('reports a label of refused characters once per character, not as empty', () => {
		expect(messages('R=*?')).toEqual([unsupported('Label character *'), unsupported('Label character ?')]);
	});

	it.each([
		['$R_ 1$', 'R_1', [['text', 'R'], ['subscript', '1']]],
		['$x^ 2$', 'x^2', [['text', 'x'], ['superscript', '2']]],
		['$V_ {out}$', 'V_{out}', [['text', 'V'], ['subscript', 'out']]],
		['$R 1$', 'R1', [['text', 'R1']]],
		['$R\n_1$', 'R_1', [['text', 'R'], ['subscript', '1']]]
	])('drops the blanks TeX ignores in math: %j becomes %j', (text, label, segments) => {
		expect(specOf(`R=${text}`).spec?.label).toBe(label);
		// What core draws from it, segment by segment.
		expect(parseMathLabel(label).map((x) => [x.kind, x.value])).toEqual(segments);
	});

	it.each([
		['$\\mu F$', '\\mu{}F', 'μF'], ['$\\Omega%c\nR$', '\\Omega{}R', 'ΩR'], ['$\\mu\\ F$', '\\mu F', 'μ F'],
		['$\\mu 2$', '\\mu2', 'μ2'], ['$\\mu_1$', '\\mu_1', 'μ1'], ['$\\mu α$', '\\muα', 'μα'], ['$\\pi\\mu$', '\\pi\\mu', 'πμ']
	])('keeps a control word apart from the letter after it: %j becomes %j, drawn %j', (text, label, drawn) => {
		expect(specOf(`R=${text}`).spec?.label).toBe(label);
		expect(parseMathLabel(label).map((x) => x.value).join('')).toBe(drawn);
	});

	it('keeps the blanks of a text label, which TeX prints', () => {
		expect(specOf('R=a b').spec?.label).toBe('a b');
	});

	it('reports a second kind written with a value once, not also as a second label', () => {
		expect(specOf('R=1,C=2').diagnostics).toEqual([expect.objectContaining({ message: expected('exactly one component kind in to[...]'), column: 20 })]);
	});

	it('reads a lone $ as a character, not as empty math', () => {
		const d = new Diagnostics(false), source = '$';
		expect(labelOf(scan(source, d).slice(0, -1), source, d)).toBeUndefined();
		expect(d.items.map((item) => item.message)).toEqual([unsupported('Label character $')]);
	});

	it('reports an empty math label at the dollar sign', () => {
		const d = new Diagnostics(false), source = '$$';
		expect(labelOf(scan(source, d).slice(0, -1), source, d)).toBeUndefined();
		expect(d.items).toEqual([{ code: 'syntax', severity: 'error', message: expected('a non-empty label'), line: 1, column: 1, endColumn: 2 }]);
	});
});
