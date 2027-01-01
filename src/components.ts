import type { Key, Point, Span } from './ast.js';
import { Diagnostics, limit, presentation, syntax, unsupported } from './diagnostics.js';
import { labelOf } from './labels.js';
import { textOf } from './lexer.js';

export type LabelSide = 'ccw' | 'cw';

/** What the environment's options set for the whole circuit (R-4.1.2). */
export interface Styles { readonly fixBatteries: boolean; readonly flipVoltages: boolean; readonly european: boolean; readonly europeanInductors: boolean }

export interface Definition {
	readonly kind: string;
	readonly prefix: string;
	readonly color: string;
	readonly first: string;
	readonly last: string;
	readonly canonical: string;
	readonly variant: string;
	/** Core's drawing standard, `iec` for CircuiTikZ's European resistor and inductor (R-4.4.1). Always an own property,
	 * so a `standard` on the host's Object.prototype is never read in its place (R-2.2.1). */
	readonly standard: 'iec' | undefined;
	/** `none` for a transistor with no circle round it, an own property for the same reason. */
	readonly enclosure: 'none' | undefined;
}
export interface Mark {
	readonly current: boolean;
	readonly shorthand: boolean;
	readonly backward: boolean;
	readonly label: string;
	readonly reverse: boolean;
	readonly below: boolean;
	readonly before: boolean;
	readonly span: Span;
}
export interface PartSpec extends Definition {
	readonly marks: readonly Mark[] | undefined;
	readonly label: string | undefined;
	readonly labelSide: LabelSide | undefined;
	readonly inverted: boolean;
}

const def = (kind: string, prefix: string, color: string, variant = '', first = 'in', last = 'out', canonical = 'in'): Definition =>
	({ kind, prefix, color, first, last, canonical, variant, standard: undefined, enclosure: undefined });

/** CircuiTikZ draws `R` and `resistor` American unless the environment's last resistor style is
 * `european resistors`; `american resistor` and `european resistor` always draw their own shape
 * (pgfcircbipoles.tex lines 113-114 and 881-882). Core draws the European one as `standard=iec`. */
const RESISTOR = def('resistor', 'R', 'amber');
const IEC: Definition = { ...RESISTOR, standard: 'iec' };

/** `variable resistor` and `vR` follow the same resistor style: the zigzag with an arrow, or the rectangle with one
 * (pgfcircbipoles.tex lines 885-889). The arrow's wiper anchor is refused, as core has no port for it (R-4.4.1). */
const VARIABLE = def('resistor', 'R', 'amber', 'variable');
const IEC_VARIABLE: Definition = { ...VARIABLE, standard: 'iec' };

/** CircuiTikZ draws `L` and `inductor` in the environment's last inductor style, cute with none; `american inductor`,
 * `cute inductor` and `european inductor` always draw their own shape (pgfcircbipoles.tex lines 1865-1885). Core draws
 * the European one, a filled rectangle, as `standard=iec` from 1.9.0 on, and both coils as its one inductor. */
const INDUCTOR = def('inductor', 'L', 'purple');
const IEC_INDUCTOR: Definition = { ...INDUCTOR, standard: 'iec' };

/** CircuiTikZ draws a diode's triangle from the start of its path to its end,
 * with the bar at the end (pgfcircbipoles.tex, \pgf@circ@basicdiodeshape), and
 * core draws one from its anode to its cathode. */
const DIODE = def('diode', 'D', 'rose', '', 'anode', 'cathode', 'anode');

/** Core draws every source from negative to positive. */
const source = (prefix: string, variant: string): Definition => def('source', prefix, 'blue', variant, 'positive', 'negative', 'negative');

/** CircuiTikZ pivots a switch's lever at the start of its path; a push button is symmetric (pgfcircbipoles.tex). */
const SWITCH = def('switch', 'S', 'emerald');

const AMMETER = def('meter', 'P', 'slate', 'ammeter'), VOLTMETER = def('meter', 'P', 'slate', 'voltmeter');
/** rmeter is CircuiTikZ's generic round meter, symmetric, drawing the text t sets (pgfcirc.defines.tex line 951);
 * only t=A and t=V name a meter core draws. eXeLearning's AI prompt writes meters this way. */
const RMETER = def('meter', 'P', 'slate');

/** CircuiTikZ pgfcircbipoles.tex: resistor/generic, capacitor, inductor,
 * the batteries (battery, battery1 and battery2 draw the long plate at the start unless
 * \ifpgf@circ@fixbatteries), the diodes and the switches drawn open, whose lever pivots at the start
 * of the path (shapes nos, ospst and cspst; `normal open switch` draws nos, `opening switch`
 * ospst, and `closing switch`, `switch` and `spst` cspst), ncs, whose lever rests on its contact, and the
 * push buttons pushbutton and ncpushbutton (core 1.7); pgfcircpath.tex's inverted xscale. Core ports, not
 * glyph pixels, determine terminal names. M3 extends this same table, never the parser. */
export const DEFINITIONS: readonly (readonly [readonly string[], Definition])[] = [
	[['R', 'resistor'], RESISTOR],
	// Its own object, so the environment's style never reaches it.
	[['american resistor'], { ...RESISTOR }],
	[['european resistor'], IEC],
	[['vR', 'variable resistor'], VARIABLE],
	// Its own object, so the environment's style never reaches it.
	[['variable american resistor'], { ...VARIABLE }],
	[['variable european resistor'], IEC_VARIABLE],
	[['C', 'capacitor'], def('capacitor', 'C', 'cyan')],
	[['vC', 'variable capacitor'], def('capacitor', 'C', 'cyan', 'variable')],
	// The + of ecapacitor and the straight plate of ccapacitor are at the start of the path (lines 1070-1134), and core
	// draws both at in. The deprecated polar capacitor curves the other plate and is refused (#51).
	[['eC', 'ecapacitor', 'elko', 'cC', 'curved capacitor'], def('capacitor', 'C', 'cyan', 'polarized')],
	[['L', 'inductor'], INDUCTOR],
	// Their own object, so the environment's style never reaches them.
	[['american inductor', 'cute inductor'], { ...INDUCTOR }],
	[['european inductor'], IEC_INDUCTOR],
	[['battery1', 'battery', 'battery2'], source('B', 'battery')],
	// American signs (2369-2388) and arrow (3457-3483) confirm #47 for the symmetric European sources at
	// the start, positive unless voltage dir=old or RP turns V and sV round; I and sI ignore voltage dir.
	[['V', 'vsourceAM', 'american voltage source', 'vsource', 'voltage source', 'european voltage source'], source('V', 'voltage-dc')],
	[['sV', 'vsourcesin', 'sinusoidal voltage source'], source('V', 'voltage-ac')],
	[['I', 'isourceAM', 'american current source', 'isource', 'current source', 'european current source'], source('I', 'current-dc')],
	[['sI', 'isourcesin', 'sinusoidal current source'], source('I', 'current-ac')],
	[['D', 'diode', 'empty diode', 'full diode'], DIODE],
	[['zD'], { ...DIODE, variant: 'zener' }],
	[['leD'], { ...DIODE, variant: 'led' }],
	[['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst'], { ...SWITCH, variant: 'spst' }],
	[['ncs', 'normal closed switch'], { ...SWITCH, variant: 'spst-closed' }],
	[['push button', 'nopb', 'normally open push button'], { ...SWITCH, variant: 'pushbutton' }],
	[['ncpb', 'normally closed push button'], { ...SWITCH, variant: 'pushbutton-nc' }],
	// Symmetric glyphs (shapes lamp, bulb, fuse, ammeter, voltmeter); designators after IEC 81346-2.
	[['lamp', 'bulb'], def('load', 'E', 'amber', 'lamp')],
	[['fuse'], def('protection', 'F', 'rose', 'fuse')],
	[['ammeter'], AMMETER],
	[['voltmeter'], VOLTMETER],
	[['rmeter'], RMETER],
	[['short'], def('wire', '', '', '', '', '', '')],
	// CircuiTikZ draws nothing between the two points of an open (pgfcircbipoles.tex, shape open), so neither does the converter.
	[['open'], def('open', '', '', '', '', '', '')]
];

const BY_NAME = new Map<string, Definition>();
for (const [names, definition] of DEFINITIONS) for (const name of names) BY_NAME.set(name, definition);

const BARE_PRESENTATION = new Set('mirror thick thin dashed'.split(' '));
const LABEL_SIDES: Readonly<Record<string, LabelSide | null>> = { l: null, 'l^': 'ccw', l_: 'cw', a: 'cw', 'a^': 'ccw', a_: 'cw' };

const plain = (definition: Definition, label?: string): PartSpec => ({ ...definition, marks: undefined, label, labelSide: undefined, inverted: false });

/** The pole keys of a to[...] that draw dots and open circles (pgfcircpath.tex lines 351-363). The other poles are refused. */
export const isPole = (key: Key): boolean => key.value === undefined && /^(?:[*o]-[*o]?|-[*o])$/.test(key.name);

/** What `*` and `o` draw at a point (#53). A dot is no part: it joins the wires through its point (R-5.1.4), and its label is
 * the key that drew it, for its warning. An open circle is a terminal, core's test point (R-5.1.1). */
export const poleOf = (dot: boolean, key: string): PartSpec =>
	plain(dot ? def('dot', '', '') : def('testpoint', 'X', 'slate', '', 'node', 'node', 'node'), dot ? key : undefined);

/** `node[ground]{}`, `node[sground]{}` and `node[cground]{}` (R-4.4.1), drawn as core's ground styles: its one port, in, hangs
 * below the point (R-5.3.2). All three hang from the same anchor (pgfcircmonopoles.tex lines 62-83). */
const groundOf = (style: string): NodeShape => ({ part: plain(def('ground', 'G', 'slate', style, 'in', 'in', 'in')), pins: undefined });

/** A pin, at its offset from the node's point in schemd units, y up, at CircuiTikZ's default size. What is drawn on its
 * line goes across to `inner`, the far side of the body there. Core draws the pin at `drawn`. */
export interface Pin extends Point { readonly port: string; readonly inner: Point; readonly drawn: Point }
/** A shape drawn as a node: its part, and its pins by CircuiTikZ anchor. With no pins it is drawn at its point. Core's drawing goes
 * from its first pin to its last, level with the point. Each one is a row here, with its fixtures, and no grammar (#56, #58). */
export interface NodeShape { readonly part: PartSpec; readonly pins: Readonly<Record<string, Pin>> | undefined }
const pin = (x: number, y: number, port: string, to: number, along: number, across = 0, toY = y): Pin => ({ x, y, port, inner: { x: to, y: toY }, drawn: { x: along, y: across } });
const gate = (kind: string, pins: NodeShape['pins']): NodeShape => ({ part: plain(def(kind, 'U', 'blue', '', 'in1', 'out1', 'in1')), pins });
// pgfcirctripoles.tex lines 798-832: `in 1` is `in`, and the shape is as wide as a resistor's Rlen, 1.4 units.
const INPUT = pin(-70, 0, 'in1', 70, -48), NOT = gate('not', { in: INPUT, 'in 1': INPUT, out: pin(70, 0, 'out1', 70, 48) });
/** CircuiTikZ has four names for each pin of any transistor (lines 3878-3985), so the base of an npn is its `G` too. */
const TRANSISTOR_PINS = ['B base G gate', 'C collector D drain', 'E emitter S source'];
/** A transistor whose control pin is at (x, y), 0.77 units from its other two, one above the other. Core draws the three in the same
 * order, 84 units long. Its control pin goes 24 units inside CircuiTikZ's, where half an open circle and a step of core's
 * 12-unit grid fit, so parts and circles can be right at the base. The line between the other two is all in the way. CircuiTikZ
 * draws a circle round a transistor only with `tr circle`. */
const transistor = (type: string, x: number, y = 0, ports = ['gate', 'drain', 'source']): NodeShape => {
	const near = x + 24, far = near + 84, pins = [pin(x, y, ports[0]!, 0, near), pin(0, 77, ports[1]!, 0, far, 22, -77), pin(0, -77, ports[2]!, 0, far, -22)];
	return {
		part: plain({ ...def('transistor', 'Q', 'rose', type, ports[0], ports[2], ports[0]), enclosure: 'none' }),
		pins: Object.fromEntries(TRANSISTOR_PINS.flatMap((names, i) => names.split(' ').map((name) => [name, pins[i]!])))
	};
};
export const NODES: Readonly<Record<string, NodeShape>> = {
	ground: groundOf('earth'), sground: groundOf('signal'), cground: groundOf('chassis'),
	circ: { part: poleOf(true, 'circ'), pins: undefined }, ocirc: { part: poleOf(false, 'ocirc'), pins: undefined },
	'not port': NOT, 'american not port': NOT,
	// The gates of two inputs, which the default style draws as the American one. Their point is 0.154 units before the output,
	// and the largest body, that of and, goes from 1.157 units before the point to 0.246 on the lines of its inputs. Core's gate is 96
	// units long, with its inputs 8 from its axis, and its middle is the middle of CircuiTikZ's.
	...Object.fromEntries(['and', 'or', 'nand', 'nor', 'xor', 'xnor'].flatMap((kind) => {
		const row = gate(kind, { 'in 1': pin(-139, 28, 'in1', -25, -110, 8), 'in 2': pin(-139, -28, 'in2', -25, -110, -8), out: pin(15, 0, 'out1', -116, -14) });
		return [[`${kind} port`, row], [`american ${kind} port`, row]];
	})),
	// pgfcirctripoles.tex, shapes npn, nmos, njfet and nigbt. The p ones have the emitter or the source above, which core cannot draw
	// yet (schemd/core#55). An IGBT has a collector and an emitter, and core calls them drain and source.
	npn: transistor('npn', -84, 0, ['base', 'collector', 'emitter']),
	nmos: transistor('nmos', -98), njfet: transistor('njfet', -98, -27), nigbt: transistor('nigbt', -84)
};

/** `name=` and `n=` are one key (pgfcircpath.tex lines 24-33). */
export const isNameKey = (key: Key): boolean => (key.name === 'name' || key.name === 'n') && key.value !== undefined;

/** Only explicitly enumerated presentation keys are ignored. */
export function presentationKey(key: Key, diagnostics: Diagnostics): boolean {
	if (key.value === undefined ? BARE_PRESENTATION.has(key.name) : key.name === 'color' || key.name === 'line width') {
		presentation(diagnostics, key.name, key.span); return true;
	}
	return false;
}

/** pgfcircvoltage.tex:56–89 and pgfcirccurrent.tex:83–116. On a source the
 * other quantity can depend on a preceding arrow. Inversion never enters here. */
function markOf(part: Definition, styles: Styles, key: string, label: string, span: Span, current: boolean, shorthand: boolean, prior: Mark | undefined): Mark {
	const old = styles.flipVoltages;
	const voltageSource = part.kind === 'source' && part.prefix !== 'I';
	const currentSource = part.prefix === 'I';
	const opposite = !old && (current ? voltageSource : currentSource);
	const automatic = opposite ? !prior?.backward : !current && !voltageSource && old && !(currentSource && styles.fixBatteries);
	const backward = key.includes('<') || !key.includes('>') && automatic;
	const below = key.includes('_') || !key.includes('^') && (current ? opposite && !automatic : !voltageSource);
	const before = key.length === 3 ? '<>'.includes(key[1]!) : opposite && automatic || key === 'i<';
	// Core names the positive terminal first. Battery signs follow fixbatteries
	// (pgfcircvoltage.tex:411–431). The next key still reads the raw arrow.
	const rise = part.variant === 'battery' ? styles.fixBatteries : old;
	return { current, shorthand, label, below, before, backward, reverse: current ? backward : backward !== rise, span };
}

/** Resolve one explicit kind, its label and its references; conflicts are errors, never precedence guesses. */
export function partOf(keys: readonly Key[], source: string, styles: Styles, span: Span, diagnostics: Diagnostics): PartSpec | undefined {
	let definition: Definition | undefined, label: string | undefined, labelSide: LabelSide | undefined;
	let labelled = false, invert = false, named = false, t: Key | undefined;
	let marks: Mark[] | undefined;
	for (const key of keys) {
		const found = BY_NAME.get(key.name);
		let labelKey = false, side: LabelSide | undefined, reference: string | undefined;
		if (found !== undefined) {
			// A refused second kind is reported once, not also as a second label.
			if (definition !== undefined) syntax(diagnostics, 'exactly one component kind in to[...]', key.span);
			else {
				definition = found;
				labelKey = key.value !== undefined;
				if (found.kind === 'source') reference = found.prefix === 'I' ? 'i' : 'v';
			}
		} else if (key.value !== undefined && Object.hasOwn(LABEL_SIDES, key.name)) {
			labelKey = true;
			side = LABEL_SIDES[key.name] ?? undefined;
		} else if (definition && key.value !== undefined && /^(?:[vi][_^]?[<>]?|i[<>][_^])$/.test(key.name)) {
			labelKey = true;
			reference = key.name;
		} else if (key.name === 'invert' && key.value === undefined) invert = true;
		else if (isNameKey(key) && !named) named = true;
		else if (isPole(key)) continue;
		else if (key.name === 't' && key.value !== undefined && t === undefined) t = key;
		else if (!presentationKey(key, diagnostics)) unsupported(diagnostics, `Option ${key.name}`, key.span);
		if (labelKey) {
			if (reference !== undefined) {
				const current = reference[0] === 'i';
				const prior = marks?.[0];
				if (definition!.kind === (current ? 'open' : 'wire')) unsupported(diagnostics, current ? 'Current through an open' : 'Voltage across a short', key.span);
				else if (prior && (prior.current === current || marks!.length === 2)) syntax(diagnostics, 'one reference per quantity', key.span);
				else if (!key.value!.length) syntax(diagnostics, 'a non-empty label', key.span);
				else {
					const text = labelOf(key.value!, source, diagnostics);
					if (text !== undefined) {
						if (text.length > 256) limit(diagnostics, 'reference label length', 256, 'shorten the label', key.span);
						else (marks ??= []).push(markOf(definition!, styles, reference, text, key.span, current, found !== undefined, prior));
					}
				}
			} else if (labelled) syntax(diagnostics, 'exactly one label-bearing option', key.span);
			else {
				labelled = true; labelSide = side;
				if (key.value!.length === 0) syntax(diagnostics, 'a non-empty label', key.span);
				else label = labelOf(key.value!, source, diagnostics);
			}
		}
	}
	if (t !== undefined && definition !== RMETER) unsupported(diagnostics, 'Option t', t.span);
	if (definition === undefined) { syntax(diagnostics, 'one supported component kind in to[...]', span); return undefined; }
	if (definition === RMETER) {
		const text = t && textOf(t.value!);
		definition = text === 'A' ? AMMETER : text === 'V' ? VOLTMETER : undefined;
		if (definition === undefined) { unsupported(diagnostics, 'rmeter without t=A or t=V', span); return undefined; }
	}
	const { variant } = definition;
	if ((definition.kind === 'wire' || definition.kind === 'open') && (labelled || invert)) unsupported(diagnostics, `Labels or invert on ${definition.kind === 'wire' ? 'short wires' : 'open'}`, span);
	const styled = definition === RESISTOR && styles.european ? IEC : definition === VARIABLE && styles.european ? IEC_VARIABLE : definition === INDUCTOR && styles.europeanInductors ? IEC_INDUCTOR : definition;
	return { ...styled, marks, label, labelSide, inverted: invert !== (variant === 'battery' ? styles.fixBatteries : variant.startsWith('voltage') && styles.flipVoltages) };
}
