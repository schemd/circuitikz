import type { Key, Span } from './ast.js';
import { Diagnostics, presentation, syntax, unsupported } from './diagnostics.js';
import { labelOf } from './labels.js';

export type LabelSide = 'ccw' | 'cw';

export interface Definition {
	readonly kind: string;
	readonly prefix: string;
	readonly color: string;
	readonly first: string;
	readonly last: string;
	readonly canonical: string;
	readonly variant: string;
}
export interface PartSpec extends Definition {
	readonly label: string | undefined;
	readonly labelSide: LabelSide | undefined;
	readonly inverted: boolean;
}

const def = (kind: string, prefix: string, color: string, variant = '', first = 'in', last = 'out', canonical = 'in'): Definition =>
	({ kind, prefix, color, first, last, canonical, variant });

/** CircuiTikZ draws a diode's triangle from the start of its path to its end,
 * with the bar at the end (pgfcircbipoles.tex, \pgf@circ@basicdiodeshape), and
 * core draws one from its anode to its cathode. */
const DIODE = def('diode', 'D', 'rose', '', 'anode', 'cathode', 'anode');

/** CircuiTikZ pivots a switch's lever at the start of its path; a push button is symmetric (pgfcircbipoles.tex). */
const SWITCH = def('switch', 'S', 'emerald');

/** CircuiTikZ pgfcircbipoles.tex: resistor/generic, capacitor, inductor,
 * the batteries (battery, battery1 and battery2 draw the long plate at the start unless
 * \ifpgf@circ@fixbatteries), the diodes and the switches drawn open, whose lever pivots at the start
 * of the path (shapes nos, ospst and cspst; `normal open switch` draws nos, `opening switch`
 * ospst, and `closing switch`, `switch` and `spst` cspst), ncs, whose lever rests on its contact, and the
 * push buttons pushbutton and ncpushbutton (core 1.7); pgfcircpath.tex's inverted xscale. Core ports, not
 * glyph pixels, determine terminal names. M3 extends this same table, never the parser. */
export const DEFINITIONS: readonly (readonly [readonly string[], Definition])[] = [
	[['R', 'resistor', 'american resistor', 'european resistor'], def('resistor', 'R', 'amber')],
	[['C', 'capacitor'], def('capacitor', 'C', 'cyan')],
	[['L', 'inductor', 'american inductor', 'cute inductor', 'european inductor'], def('inductor', 'L', 'purple')],
	[['battery1', 'battery', 'battery2'], def('source', 'B', 'blue', 'battery', 'positive', 'negative', 'negative')],
	[['D', 'diode', 'empty diode', 'full diode'], DIODE],
	[['zD'], { ...DIODE, variant: 'zener' }],
	[['leD'], { ...DIODE, variant: 'led' }],
	[['nos', 'normal open switch', 'ospst', 'opening switch', 'cspst', 'closing switch', 'switch', 'spst'], { ...SWITCH, variant: 'spst' }],
	[['ncs', 'normal closed switch'], { ...SWITCH, variant: 'spst-closed' }],
	[['push button', 'nopb', 'normally open push button'], { ...SWITCH, variant: 'pushbutton' }],
	[['ncpb', 'normally closed push button'], { ...SWITCH, variant: 'pushbutton-nc' }],
	[['short'], def('wire', '', '', '', '', '', '')]
];

const BY_NAME = new Map<string, Definition>();
for (const [names, definition] of DEFINITIONS) for (const name of names) BY_NAME.set(name, definition);

const BARE_PRESENTATION = new Set('mirror thick thin dashed -* *- *-* -o o- o-o'.split(' '));
const LABEL_SIDES: Readonly<Record<string, LabelSide | null>> = { l: null, 'l^': 'ccw', l_: 'cw', a: 'cw', 'a^': 'ccw', a_: 'cw' };

/** `node[ground]{}` (R-4.4.1): core's ground has one port, in, which hangs below the point (R-5.3.2). */
export const GROUND: PartSpec = { ...def('ground', 'G', 'slate', '', 'in', 'in', 'in'), label: undefined, labelSide: undefined, inverted: false };

/** Only explicitly enumerated presentation keys are ignored. */
export function presentationKey(key: Key, diagnostics: Diagnostics): boolean {
	if (key.value === undefined ? BARE_PRESENTATION.has(key.name) : key.name === 'color' || key.name === 'line width') {
		presentation(diagnostics, key.name, key.span); return true;
	}
	return false;
}

/** Resolve one explicit kind and one label; conflicts are errors, never precedence guesses. */
export function partOf(keys: readonly Key[], source: string, fixBatteries: boolean, span: Span, diagnostics: Diagnostics): PartSpec | undefined {
	let definition: Definition | undefined, label: string | undefined, labelSide: LabelSide | undefined;
	let labelled = false, invert = false;
	for (const key of keys) {
		const found = BY_NAME.get(key.name);
		let labelKey = false, side: LabelSide | undefined;
		if (found !== undefined) {
			// A refused second kind is reported once, not also as a second label.
			if (definition !== undefined) syntax(diagnostics, 'exactly one component kind in to[...]', key.span);
			else { definition = found; labelKey = key.value !== undefined; }
		} else if (key.value !== undefined && Object.hasOwn(LABEL_SIDES, key.name)) {
			labelKey = true;
			side = LABEL_SIDES[key.name] ?? undefined;
		} else if (key.name === 'invert' && key.value === undefined) invert = true;
		else if (!presentationKey(key, diagnostics)) unsupported(diagnostics, `Option ${key.name}`, key.span);
		if (labelKey) {
			if (labelled) syntax(diagnostics, 'exactly one label-bearing option', key.span);
			else {
				labelled = true; labelSide = side;
				if (key.value!.length === 0) syntax(diagnostics, 'a non-empty label', key.span);
				else label = labelOf(key.value!, source, diagnostics);
			}
		}
	}
	if (definition === undefined) { syntax(diagnostics, 'one supported component kind in to[...]', span); return undefined; }
	if (definition.kind === 'wire' && (labelled || invert)) unsupported(diagnostics, 'Labels or invert on short wires', span);
	return { ...definition, label, labelSide, inverted: invert !== (definition.kind === 'source' && fixBatteries) };
}
