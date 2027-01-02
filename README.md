# @schemd/circuitikz

Convert a strict subset of [CircuiTikZ](https://ctan.org/pkg/circuitikz) into
[schemd](https://schemd.johnowolabiidogun.dev) source, preserving circuit topology.

[CircuiTikZ converter and supported syntax](https://schemd.johnowolabiidogun.dev/packages/circuitikz) · [Circuit connectivity](https://schemd.johnowolabiidogun.dev/docs/latest/netlist) · [Circuit playground](https://schemd.johnowolabiidogun.dev/playground)

- **Topology, not pixels:** every successful conversion is compiled with `@schemd/core` and checked
  against the TeX's netlist before returning.
- **No silent drops:** anything outside the documented subset is rejected with a diagnostic at its
  exact TeX line and column.
- **Zero runtime dependencies:** peers on `@schemd/core` `^1.12.0` and runs unchanged in Node.js 24+,
  browsers, and Web Workers.

## Install

```sh
npm install @schemd/circuitikz @schemd/core
```

This branch requires `@schemd/core` 1.12.0 or later in the 1.x series, the first that draws a transistor without its circle.
Version 0.4.0 supports `@schemd/core` from 1.9.0 up to, but excluding, 2.0.0.
See the [release notes](https://github.com/schemd/circuitikz/blob/main/CHANGELOG.md#040---2026-12-25)
for European inductors, the support matrix, and the compatibility benchmark.

## Worked example

```tex
\begin{circuitikz}
\draw (0,0) to[battery1] (0,2)
  to[R=100] (2,2)
  to[R=200] (4,2)
  -- (4,0) -- (0,0);
\end{circuitikz}
```

converts to:

```text
source:B1 at (80, 180) #blue [type=battery orientation=down]
resistor:R1 "100" at (180, 80) #amber
resistor:R2 "200" at (380, 80) #amber

B1.negative -> R1.in #blue [ortho]
R1.out -> R2.in #amber [ortho]
R2.out -> B1.positive #amber [ortho]
```

One TikZ unit maps to 100 schemd units (`y` flipped, origin shifted to `(80, 80)`). Points where
three or more segment ends meet become junctions; corners are dropped because `@schemd/core` routes
its own orthogonal wires. The emitted fence uses `{ bounds: 'auto', title }`, so `@schemd/core`
measures the sheet from the drawing and labels.

## Usage

```ts
import { convertCircuitikz } from '@schemd/circuitikz';
import { compileSchematic } from '@schemd/core';

export function renderCircuit(tex: string) {
	const result = convertCircuitikz(tex, { title: 'Series circuit' });
	if (result.ok && result.source !== undefined && result.fence !== undefined) {
		return compileSchematic(result.source, result.fence);
	}
	for (const d of result.diagnostics) {
		console.error(`${d.line}:${d.column} [${d.code}] ${d.message}`);
	}
	return undefined;
}
```

A result is either `ok: true` (with `source`, `fence` and `sourceMap`) or `ok: false` (`source` and
`fence` are `undefined` and `sourceMap` is empty — there is no partial output). Presentation
warnings stay alongside an `ok` result unless `{ strict: true }` is passed.

### Options (`ConvertCircuitikzOptions`)

Invalid option keys, types, or ranges throw `TypeError`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `title` | non-empty string, ≤ 120 code units | `'Converted CircuiTikZ circuit'` | Fence title |
| `strict` | boolean | `false` | Promote presentation warnings to errors |
| `maxSourceLength` | integer `1`…`1_000_000` | `100_000` | Maximum TeX input length (UTF-16 code units) |
| `labels` | `'both' \| 'value' \| 'id' \| 'none'` | `'both'` | `id` and `none` hide values, including source shorthand such as `V=E`. Arrows and explicit `v=` and `i=` labels remain visible. `fence.labels` is omitted for `both`. |

### Exports

| Export | What it does |
| --- | --- |
| `convertCircuitikz(tex, options?)` | Convert one `circuitikz` environment into schemd `source`, `fence` and `sourceMap`, or return diagnostics |
| `connectivityOf(netlist)` | Canonical connectivity of a schemd netlist: sorted nets of `ID.port`, omitting junctions and listing open terminals as singleton nets |
| `connectivityDifference(expected, actual)` | First difference between two connectivities as a sentence, or `undefined` |
| `canonical(nets)` | Drop empty nets, remove duplicate terminals within each net, and sort terminals and nets by UTF-16 code unit. Equal nets remain separate. |

Type-only exports are also available from `@schemd/circuitikz/types`.

## Supported subset

Input must be a single `\begin{circuitikz}[options] ... \end{circuitikz}` environment (surrounding
whitespace and `%` comments are allowed). Supported statements are `\draw[options] path;`,
`\coordinate (name) at (x,y);` and `\node[SHAPE] (name) at (x,y) {text};`.

### Components

| CircuiTikZ syntax | schemd emission | Terminals (start → end) |
| --- | --- | --- |
| `R`, `resistor`, `american resistor` | `resistor` (`#amber`) | `in` → `out` |
| `european resistor`; `R` and `resistor` under `[european resistors]` | `resistor [standard=iec]` (`#amber`) | `in` → `out` |
| `variable american resistor`; `vR` and `variable resistor` | `resistor [type=variable]` (`#amber`) | `in` → `out` |
| `variable european resistor`; `vR` and `variable resistor` under `[european resistors]` | `resistor [type=variable standard=iec]` (`#amber`) | `in` → `out` |
| `C`, `capacitor` | `capacitor` (`#cyan`) | `in` → `out` |
| `vC`, `variable capacitor` | `capacitor [type=variable]` (`#cyan`) | `in` → `out` |
| `eC`, `ecapacitor`, `elko`, `cC`, `curved capacitor` | `capacitor [type=polarized]` (`#cyan`) | `in` (marked `+`) → `out` |
| `L`, `inductor`, `american inductor`, `cute inductor` | `inductor` (`#purple`) | `in` → `out` |
| `european inductor`; `L` and `inductor` under `[european inductors]` | `inductor [standard=iec]` (`#purple`) | `in` → `out` |
| `battery`, `battery1`, `battery2` | `source [type=battery]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=RP\|EF`) |
| `V`, `vsourceAM`, `american voltage source`, `vsource`, `voltage source`, `european voltage source` | `source [type=voltage-dc]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=old\|RP`) |
| `sV`, `vsourcesin`, `sinusoidal voltage source` | `source [type=voltage-ac]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=old\|RP`) |
| `I`, `isourceAM`, `american current source`, `isource`, `current source`, `european current source` | `source [type=current-dc]` (`#blue`) | `positive` → `negative` |
| `sI`, `isourcesin`, `sinusoidal current source` | `source [type=current-ac]` (`#blue`) | `positive` → `negative` |
| `D`, `diode`, `empty diode`, `full diode` | `diode` (`#rose`) | `anode` → `cathode` |
| `zD` | `diode [type=zener]` (`#rose`) | `anode` → `cathode` |
| `leD` | `diode [type=led]` (`#rose`) | `anode` → `cathode` |
| `nos`, `normal open switch`, `ospst`, `opening switch`, `cspst`, `closing switch`, `switch`, `spst` | `switch [type=spst]` (`#emerald`) | `in` → `out` |
| `ncs`, `normal closed switch` | `switch [type=spst-closed]` (`#emerald`) | `in` → `out` |
| `push button`, `nopb`, `normally open push button` | `switch [type=pushbutton]` (`#emerald`) | `in` → `out` |
| `ncpb`, `normally closed push button` | `switch [type=pushbutton-nc]` (`#emerald`) | `in` → `out` |
| `lamp`, `bulb` | `load [type=lamp]` (`#amber`) | `in` → `out` |
| `fuse` | `protection [type=fuse]` (`#rose`) | `in` → `out` |
| `ammeter` | `meter [type=ammeter]` (`#slate`) | `in` → `out` |
| `voltmeter` | `meter [type=voltmeter]` (`#slate`) | `in` → `out` |
| `rmeter` with `t=A` / `t=V` | `meter [type=ammeter]` / `meter [type=voltmeter]` (`#slate`) | `in` → `out` |
| `short` | wire | — |
| `open` | nothing: the parts on either side stay apart | — |
| `node[ground]{}` | `ground [style=earth label-pos=right]` (`#slate`) | `in` (0.84 units below the point) |
| `node[sground]{}`, `node[cground]{}` | `ground [style=signal …]`, `ground [style=chassis …]` (`#slate`) | as `node[ground]{}` |
| `node[not port]{}` | `not` (`#blue`) | `in1` → `out1` (anchors `in` or `in 1`, and `out`) |
| `node[and port]{}`, `node[or port]{}`, `node[nand port]{}`, `node[nor port]{}`, `node[xor port]{}`, `node[xnor port]{}` | `and`, `or`, `nand`, `nor`, `xor`, `xnor` (`#blue`) | `in1`, `in2` → `out1` (anchors `in 1`, `in 2` and `out`) |
| `node[npn]{}` | `transistor [type=npn enclosure=none]` (`#rose`) | `base`, `collector`, `emitter` (anchors `B`, `C`, `E`) |
| `node[nmos]{}`, `node[njfet]{}` | `transistor [type=nmos enclosure=none]`, `[type=njfet enclosure=none]` (`#rose`) | `gate`, `drain`, `source` (anchors `G`, `D`, `S`) |
| `node[nigbt]{}` | `transistor [type=nigbt enclosure=none]` (`#rose`) | `gate`, `drain`, `source` (anchors `G`, `C`, `E`) |
| `node[ocirc]{}`, and the `o` of `o-`, `-o`, `o-o`, `o-*` and `*-o` | `testpoint` (`#slate`), one for each point | `node`, at the point |
| `node[circ]{}`, and the `*` of `*-`, `-*`, `*-*`, `*-o` and `o-*` | a junction of every wire through its point | — |

- **Nodes:** `node[SHAPE] (name) {}` goes right after a point of a `\draw` path, and `\node[SHAPE] (name) at (x,y) {};`
  anywhere a statement can. A gate or a transistor has its pins where CircuiTikZ draws them, or the pin that `anchor=` names at the
  point, and `rotate=` turns it by quarters. The text of its braces is its label. `american and port` and the other
  `american` names are the same gates. Grounds take no name. Any transistor takes the names of every kind, so `(Q.G)` is the
  base of an `npn`, and `tr circle` draws the circle round it.
- **Dots and open circles:** a dot joins the wires that cross or end at its point. Without one, wires that cross
  stay apart, and a wire that ends inside another is an error. An open circle is an external terminal. It needs
  more room than the other marks: up to 1.32 units for a part with one at an end, 1.32 for each of two parts with
  one between them, and 0.12 of wire between one and a pin of a gate. With less, the circuit is a `geometry` error.
- **Room at a transistor:** a part fits straight out from any pin at the usual 0.84 units. To one side of the base or the gate it
  can need up to 1.10, and a source, a battery or an LED 1.60. From the gate of an `njfet` towards its drain, they can need 1.64 and 2.14.
  With a resistor to each side, each can need 1.28, or 1.38 on an `njfet`. A label can add to these. A part from the collector to the
  emitter fits 0.70 units from the line between them on `npn` and `nigbt`, and 0.56 on `nmos` and `njfet`. With less, the circuit can be a
  `geometry` error.
- **Polarity:** batteries place their positive plate at the start of the segment by default (or at
  the end under `\begin{circuitikz}[voltage dir=RP]` / `[voltage dir=EF]`; `old`/`noold` clear the
  flag; last option wins). Voltage sources (`V`, `sV`) are positive at the start too, except under
  `voltage dir=old` or `RP`; current sources (`I`, `sI`) always are, their reference direction running
  from start to end. A polarized capacitor has its positive plate at the start. Bare `invert` inside
  `to[...]` swaps a component's two terminals. CircuiTikZ mirrors the symbol and core turns it round, so
  what is drawn on one side of the path, such as the arrow of `vR`, can point another way.
- **American sources** use the explicit names or AM aliases above. The last `voltage dir`
  selects the convention. Global `american voltages`, `american currents` and `american` also
  affect other drawings and remain unsupported. Core chooses the sign size and the spacing
  between the source and its [references](#voltage-and-current-references).
- **European resistors and inductors:** `\begin{circuitikz}[european resistors]` draws `R`,
  `resistor`, `vR` and `variable resistor` as IEC rectangles and `[american resistors]` as zigzags; of
  several, the last wins, and with neither they are American. `[european inductors]` draws `L` and `inductor` as core's IEC
  inductor, a filled rectangle, and `[american inductors]` or `[cute inductors]` as its coil; with
  none they are cute. The explicit names (`european resistor`, `european inductor` and the rest)
  always draw their own shape. `[european]` is refused, pointing to
  `[european resistors, european inductors]`: it also sets styles schemd has no mapping for.
- **Arrows on `ospst`/`cspst`:** action arrows are dropped without warning because schemd's `spst`
  switch carries none and terminal connectivity is unchanged.
- **Excluded:** potentiometers (`pR`), whose wiper core has no port for, and the `wiper` anchor of `vR`
  and `vC`, the deprecated `polar capacitor` (`pC`; write `cC` or `eC` with the positive plate at the
  start), impedances such as `generic` and `cpe`, the pressed push buttons `nopbc` and `ncpbo`, controlled sources, `dcvsource`, `dcisource` and noise sources, `afuse`, meters other than `ammeter`, `voltmeter` and `rmeter` with `t=A` or `t=V`, ground shapes other than `ground`, `sground` and `cground`, transistors other than `npn`, `nmos`, `njfet` and `nigbt`,
  op-amps, gates with more than two inputs (`number inputs=`) or of another standard (`european and port`, `ieeestd and port`), flip-flops, mirrored nodes, nodes that are only text, `f=` flow arrows, `fixbatteries`, `[european]`, and
  preamble options (`RPvoltages`/`EFvoltages`, `[european]`/`[american]` on the package).

### Support matrix

Generated from the converter, the reviewed inventory in `support/inventory.json` and the core contracts
vendored under `support/core/`. Each release after 0.3.0 also attaches it as `support-matrix.json` with
its `.sha256`, at a stable path:

```text
https://github.com/schemd/circuitikz/releases/download/v<version>/support-matrix.json
```

`entries` holds one object per `scope` (`to` or `node`) and `name`, one per line; `options` holds the
keys, also one per line. To check two releases and see every change to an entry or an option:

```sh
base=https://github.com/schemd/circuitikz/releases/download
for v in v0.4.0 v0.5.0; do
  mkdir -p "$v" && (cd "$v" &&
    curl -fsSLO "$base/$v/support-matrix.json" -O "$base/$v/support-matrix.json.sha256" &&
    sha256sum -c support-matrix.json.sha256)   # shasum -a 256 -c on macOS
done
diff v0.4.0/support-matrix.json v0.5.0/support-matrix.json
```

<!-- support-matrix:start -->
<!-- Generated by `bun run support` from support/inventory.json and the converter; edit those, not this block. -->

Every name CircuiTikZ 1.8.7 (`be9cedb`) has, as this release converts it, checked against @schemd/core 1.12.0. **exact** converts and draws as CircuiTikZ does. **presentation** converts with the same connections, but something visible is drawn differently or not at all. **rejected** is refused by a decision in the issue named. **unassessed** is refused because nobody has reviewed it yet. The status is the part's own drawing without `invert`, whose own row says what can look different; what happens to `NAME=text` is in its own column, where **reference** means a separate voltage or current mark. Each name's `invert`, `minCore` and `fixtures` are in support/matrix.json only.

| Status | `to[...]` names | `node[...]` names |
| --- | --- | --- |
| exact | 34 | 17 |
| presentation | 38 | 6 |
| rejected | 45 | 10 |
| unassessed | 463 | 408 |

| You write | Status | What the converter does |
| --- | --- | --- |
| `to[R]` | exact | `resistor`, `in` → `out` |
| `to[european resistor]` | exact | `resistor [standard=iec]`, `in` → `out` |
| `to[rmeter, t=A]` | exact | `meter [type=ammeter]`, `in` → `out` |
| `\begin{circuitikz}[european]` | rejected (#52) | Option european is not supported, as it also sets styles schemd has no mapping for; use [european resistors, european inductors]. |
| `to[vR]` | exact | `resistor [type=variable]`, `in` → `out` |
| `to[thR]` | unassessed | Not reviewed yet; the converter refuses it. |
| `to[Resistor]` | not in CircuiTikZ 1.8.7 | No entry; the converter refuses it. |

| Names | Status | schemd | Start → end | Environment | `NAME=text` | Not drawn as in CircuiTikZ |
| --- | --- | --- | --- | --- | --- | --- |
| `to[C]`, `to[capacitor]` | exact | `capacitor` | `in` → `out` |  | kept |  |
| `to[D]`, `to[diode]`, `to[empty diode]` | exact | `diode` | `anode` → `cathode` |  | kept |  |
| `to[I]`, `to[current source]`, `to[european current source]`, `to[isource]` | presentation | `source [type=current-dc]` | `positive` → `negative` |  | reference | CircuiTikZ's European current source is a circle crossed across the path; core draws its circle with an arrow. |
| `to[L]`, `to[inductor]` | presentation | `inductor` | `in` → `out` | `european inductors`: `inductor [standard=iec]` | kept | With no inductor style or under [cute inductors], CircuiTikZ draws the cute inductor's looped coil; core draws plain arcs. |
| `to[R]`, `to[resistor]` | exact | `resistor` | `in` → `out` | `european resistors`: `resistor [standard=iec]` | kept |  |
| `to[V]`, `to[european voltage source]`, `to[voltage source]`, `to[vsource]` | presentation | `source [type=voltage-dc]` | `positive` → `negative` | `voltage dir=RP`: `negative` → `positive`; `voltage dir=old`: `negative` → `positive` | reference | CircuiTikZ's European voltage source is a circle crossed along the path; core draws its circle with + and −. |
| `to[american current source]`, `to[isourceAM]` | exact | `source [type=current-dc]` | `positive` → `negative` |  | reference |  |
| `to[american inductor]` | exact | `inductor` | `in` → `out` |  | kept |  |
| `to[american resistor]` | exact | `resistor` | `in` → `out` |  | kept |  |
| `to[american voltage source]`, `to[vsourceAM]` | exact | `source [type=voltage-dc]` | `positive` → `negative` | `voltage dir=RP`: `negative` → `positive`; `voltage dir=old`: `negative` → `positive` | reference |  |
| `to[ammeter]` | presentation | `meter [type=ammeter]` | `in` → `out` |  | kept | CircuiTikZ draws a diagonal arrow through the meter; core draws none. |
| `to[battery]` | presentation | `source [type=battery]` | `positive` → `negative` | `voltage dir=EF`: `negative` → `positive`; `voltage dir=RP`: `negative` → `positive` | reference | CircuiTikZ draws two cells; core draws one. |
| `to[battery1]` | exact | `source [type=battery]` | `positive` → `negative` | `voltage dir=EF`: `negative` → `positive`; `voltage dir=RP`: `negative` → `positive` | reference |  |
| `to[battery2]` | presentation | `source [type=battery]` | `positive` → `negative` | `voltage dir=EF`: `negative` → `positive`; `voltage dir=RP`: `negative` → `positive` | reference | CircuiTikZ draws the short plate thick; core draws both plates thin. |
| `to[bulb]` | presentation | `load [type=lamp]` | `in` → `out` |  | kept | CircuiTikZ draws a bulb; core draws its lamp, a crossed circle. |
| `to[cC]`, `to[curved capacitor]` | presentation | `capacitor [type=polarized]` | `in` → `out` |  | kept | CircuiTikZ marks no plate with a sign; core adds a + at the straight plate. |
| `to[closing switch]`, `to[cspst]`, `to[opening switch]`, `to[ospst]`, `to[spst]`, `to[switch]` | presentation | `switch [type=spst]` | `in` → `out` |  | kept | CircuiTikZ draws an arrow showing how the switch is worked; core's spst draws none (R-4.4.1). |
| `to[cute inductor]` | presentation | `inductor` | `in` → `out` |  | kept | CircuiTikZ draws a looped coil; core draws plain arcs. |
| `to[eC]`, `to[ecapacitor]`, `to[elko]` | presentation | `capacitor [type=polarized]` | `in` → `out` |  | kept | CircuiTikZ draws two boxes, the negative one filled; core draws a straight and a curved plate. |
| `to[european inductor]` | exact | `inductor [standard=iec]` | `in` → `out` |  | kept |  |
| `to[european resistor]` | exact | `resistor [standard=iec]` | `in` → `out` |  | kept |  |
| `to[full diode]` | presentation | `diode` | `anode` → `cathode` |  | kept | CircuiTikZ fills the triangle; core draws it empty. |
| `to[fuse]` | presentation | `protection [type=fuse]` | `in` → `out` |  | kept | CircuiTikZ draws the wire through the fuse; core draws an empty box with round corners. |
| `to[isourcesin]`, `to[sI]`, `to[sinusoidal current source]` | presentation | `source [type=current-ac]` | `positive` → `negative` |  | reference | CircuiTikZ draws only the wave; core adds a current arrow alongside it. |
| `to[lamp]` | exact | `load [type=lamp]` | `in` → `out` |  | kept |  |
| `to[leD]` | exact | `diode [type=led]` | `anode` → `cathode` |  | kept |  |
| `to[ncpb]`, `to[normally closed push button]` | presentation | `switch [type=pushbutton-nc]` | `in` → `out` |  | kept | CircuiTikZ draws the button's two round contacts; core draws none. |
| `to[ncs]`, `to[normal closed switch]` | exact | `switch [type=spst-closed]` | `in` → `out` |  | kept |  |
| `to[nopb]`, `to[normally open push button]`, `to[push button]` | presentation | `switch [type=pushbutton]` | `in` → `out` |  | kept | CircuiTikZ draws the button's two round contacts; core draws none. |
| `to[normal open switch]`, `to[nos]` | exact | `switch [type=spst]` | `in` → `out` |  | kept |  |
| `to[open]` | exact | `nothing` | — |  | refused |  |
| `to[rmeter]` | exact | `meter [type=ammeter]` with `t=A`; `meter [type=voltmeter]` with `t=V` | `in` → `out` |  | kept |  |
| `to[sV]`, `to[sinusoidal voltage source]`, `to[vsourcesin]` | exact | `source [type=voltage-ac]` | `positive` → `negative` | `voltage dir=RP`: `negative` → `positive`; `voltage dir=old`: `negative` → `positive` | reference |  |
| `to[short]` | exact | `wire` | — |  | refused |  |
| `to[vC]`, `to[variable capacitor]` | exact | `capacitor [type=variable]` | `in` → `out` |  | kept |  |
| `to[vR]`, `to[variable resistor]` | exact | `resistor [type=variable]` | `in` → `out` | `european resistors`: `resistor [type=variable standard=iec]` | kept |  |
| `to[variable american resistor]` | exact | `resistor [type=variable]` | `in` → `out` |  | kept |  |
| `to[variable european resistor]` | exact | `resistor [type=variable standard=iec]` | `in` → `out` |  | kept |  |
| `to[voltmeter]` | presentation | `meter [type=voltmeter]` | `in` → `out` |  | kept | CircuiTikZ draws a diagonal arrow through the meter; core draws none. |
| `to[zD]` | presentation | `diode [type=zener]` | `anode` → `cathode` |  | kept | CircuiTikZ bends the bar at one end, square; core bends both ends at a slant. |
| `node[american and port]`, `node[and port]` | exact | `and` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[american nand port]`, `node[nand port]` | exact | `nand` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[american nor port]`, `node[nor port]` | exact | `nor` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[american not port]`, `node[not port]` | exact | `not` | `in`, `in 1`: `in1`; `out`: `out1` |  | — |  |
| `node[american or port]`, `node[or port]` | exact | `or` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[american xnor port]`, `node[xnor port]` | exact | `xnor` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[american xor port]`, `node[xor port]` | exact | `xor` | `in 1`: `in1`; `in 2`: `in2`; `out`: `out1` |  | — |  |
| `node[cground]` | exact | `ground [style=chassis label-pos=right]` | `in` |  | — |  |
| `node[circ]` | presentation | `junction` | `node` |  | — | A dot joins every wire through its point; where fewer than three ends meet it joins nothing, and is ignored with a warning. |
| `node[ground]` | exact | `ground [style=earth label-pos=right]` | `in` |  | — |  |
| `node[nigbt]` | presentation | `transistor [type=nigbt enclosure=none]` | `B`, `base`, `G`, `gate`: `gate`; `C`, `collector`, `D`, `drain`: `drain`; `E`, `emitter`, `S`, `source`: `source` |  | — | CircuiTikZ's collector and emitter leave up and down; core's leave away from the gate. |
| `node[njfet]` | presentation | `transistor [type=njfet enclosure=none]` | `B`, `base`, `G`, `gate`: `gate`; `C`, `collector`, `D`, `drain`: `drain`; `E`, `emitter`, `S`, `source`: `source` |  | — | CircuiTikZ draws the gate level with the source; core draws it in the middle. CircuiTikZ's drain and source leave up and down; core's leave away from the gate. |
| `node[nmos]` | presentation | `transistor [type=nmos enclosure=none]` | `B`, `base`, `G`, `gate`: `gate`; `C`, `collector`, `D`, `drain`: `drain`; `E`, `emitter`, `S`, `source`: `source` |  | — | CircuiTikZ draws an unbroken channel with no arrow; core breaks it and puts the arrow of the body in it. CircuiTikZ's drain and source leave up and down; core's leave away from the gate. |
| `node[npn]` | presentation | `transistor [type=npn enclosure=none]` | `B`, `base`, `G`, `gate`: `base`; `C`, `collector`, `D`, `drain`: `collector`; `E`, `emitter`, `S`, `source`: `emitter` |  | — | CircuiTikZ's collector and emitter leave up and down; core's leave away from the base. |
| `node[ocirc]` | presentation | `testpoint` | `node` |  | — | CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `node[sground]` | exact | `ground [style=signal label-pos=right]` | `in` |  | — |  |

| Rejected | Decision |
| --- | --- |
| `to[afuse]`, `to[asymmetric fuse]`, `to[ohmmeter]`, `to[rmeterwa]`, `node[eground]`, `node[nground]`, `node[pground]`, `node[rground]`, `node[tground]` | #64 |
| `to[ageneric]`, `to[american potentiometer]`, `to[cpe]`, `to[european potentiometer]`, `to[fullgeneric]`, `to[generic]`, `to[pC]`, `to[pR]`, `to[polar capacitor]`, `to[potentiometer]`, `to[sgeneric]`, `to[singeneric]`, `to[tfullgeneric]`, `to[tgeneric]`, `to[xgeneric]` | #51 |
| `to[american controlled current source]`, `to[american controlled voltage source]`, `to[cI]`, `to[cV]`, `to[cisource]`, `to[controlled current source]`, `to[controlled voltage source]`, `to[cvsource]`, `to[dcisource]`, `to[dcvsource]`, `to[european controlled current source]`, `to[european controlled voltage source]`, `to[isourceEU]`, `to[isourceN]`, `to[nI]`, `to[nV]`, `to[noise current source]`, `to[noise voltage source]`, `to[vsourceEU]`, `to[vsourceN]` | #47 |
| `to[cncs]`, `to[cnos]`, `to[ncpbo]`, `to[nopbc]`, `to[oncs]`, `to[onos]` | #42 |
| `node[op amp]`, `node[pigbt]`, `node[pjfet]`, `node[pmos]`, `node[pnp]` | #56 |

| Option | Status | Treatment or decision |
| --- | --- | --- |
| `to[R, l=x]` | exact | The label, with core's default placement (R-4.4.2). |
| `to[R, l^=x]` | exact | The label, on the counter-clockwise side of the segment through label-pos (R-5.3.2). |
| `to[R, a^=x]` | exact | The label, on the counter-clockwise side of the segment through label-pos (R-5.3.2). |
| `to[R, l_=x]` | exact | The label, on the clockwise side of the segment through label-pos (R-5.3.2). |
| `to[R, a=x]` | exact | The label, on the clockwise side of the segment through label-pos (R-5.3.2). |
| `to[R, a_=x]` | exact | The label, on the clockwise side of the segment through label-pos (R-5.3.2). |
| `to[D, invert]` | presentation | Swaps the part's terminals (R-4.4.2). CircuiTikZ mirrors the symbol and core turns it round, so what is drawn on one side of the path, such as an arrow or a lever, changes side. |
| `to[rmeter, t=A]` | exact | The meter type on rmeter: t=A is an ammeter (R-4.4.2). |
| `to[rmeter, t=V]` | exact | The meter type on rmeter: t=V is a voltmeter (R-4.4.2). |
| `to[rmeter, t=W]` | rejected | #64 |
| `to[R, t=A]` | rejected | #64 |
| `to[R, mirror]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, thick]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, thin]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, dashed]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, color=red]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, line width=1pt]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `to[R, -*]` | presentation | A dot at the end of the path joins every wire through that point (R-5.1.4). Where fewer than three ends meet it joins nothing, and is ignored with a warning. |
| `to[R, *-]` | presentation | A dot at the start of the path joins every wire through that point (R-5.1.4). Where fewer than three ends meet it joins nothing, and is ignored with a warning. |
| `to[R, *-*]` | presentation | A dot at each end of the path joins every wire through that point (R-5.1.4). Where fewer than three ends meet it joins nothing, and is ignored with a warning. |
| `to[R, -o]` | presentation | An open circle at the end of the path is an external terminal, core's test point (R-4.4.1). CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `to[R, o-]` | presentation | An open circle at the start of the path is an external terminal, core's test point (R-4.4.1). CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `to[R, o-o]` | presentation | An open circle at each end of the path is an external terminal, core's test point (R-4.4.1). CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `to[R, *-o]` | presentation | A dot at the start of the path, as *- draws, and an external terminal at the end, as -o draws. CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `to[R, o-*]` | presentation | An external terminal at the start of the path, as o- draws, and a dot at the end, as -* draws. CircuiTikZ draws a small open circle; core draws its test point, a larger circle with a dot in it. |
| `to[R, v=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v_=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v^=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v<=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v>=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v^<=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, v_>=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, i=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i_=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i^=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i<=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i>=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i_>=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[R, i>^=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[open, v=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[short, i=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[ammeter, i=x]` | presentation | Independent current reference (R-4.5.5). CircuiTikZ draws the arrowhead on the wire; core draws an arrow beside it. |
| `to[voltmeter, v=x]` | presentation | Independent voltage reference (R-4.5.5). Core's arrow points at the positive terminal, and CircuiTikZ's can point away from it (R-5.3.7). |
| `to[R, f=x]` | rejected | #59 |
| `to[R, name=x]` | exact | Names the part, whose path starts at (xstart) and ends at (xend) (R-4.3.1). |
| `to[R, n=x]` | exact | The same key as name (R-4.3.1). |
| `to[battery1, voltage dir=RP]` | rejected | #47 |
| `to[L, european inductors]` | rejected | R-4.1.2 |
| `node[ground, mirror]` | rejected | R-4.3.2 |
| `node[ground, color=red]` | rejected | R-4.3.2 |
| `node[not port, anchor=in]` | exact | The pin that goes at the node's point; without it, the centre does (R-4.3.2). |
| `node[not port, rotate=90]` | exact | Turns the node counter-clockwise by quarters of a turn (R-4.3.2). |
| `node[npn, tr circle]` | exact | Draws the circle round a transistor, which has none without it (R-4.3.2). |
| `node[not port, xscale=-1]` | rejected | #56 |
| `node[and port, number inputs=3]` | rejected | #58 |
| `node[not port, scale=2]` | rejected | R-4.3.2 |
| `\draw[thick]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\draw[thin]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\draw[dashed]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\draw[color=red]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\draw[line width=1pt]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\draw[voltage dir=RP]` | rejected | #47 |
| `\draw[european inductors]` | rejected | R-4.1.2 |
| `\begin{circuitikz}[voltage dir=old]` | exact | Sets which end of a battery or voltage source is positive (R-4.4.3). |
| `\begin{circuitikz}[voltage dir=noold]` | exact | Sets which end of a battery or voltage source is positive (R-4.4.3). |
| `\begin{circuitikz}[voltage dir=RP]` | exact | Sets which end of a battery or voltage source is positive (R-4.4.3). |
| `\begin{circuitikz}[voltage dir=EF]` | exact | Sets which end of a battery or voltage source is positive (R-4.4.3). |
| `\begin{circuitikz}[voltage dir=old, voltage dir=noold]` | exact | voltage dir=noold after voltage dir=old sets the default direction again (R-4.4.3). |
| `\begin{circuitikz}[voltage dir=right]` | rejected | #47 |
| `\begin{circuitikz}[european resistors]` | exact | Draws R and resistor as IEC resistors (R-4.4.1). |
| `\begin{circuitikz}[american resistors]` | exact | Draws R and resistor as American resistors, the default (R-4.4.1). |
| `\begin{circuitikz}[european resistors, american resistors]` | exact | american resistors after european resistors draws R and resistor as American resistors again (R-4.4.1). |
| `\begin{circuitikz}[european inductors]` | exact | Draws L and inductor as IEC inductors, filled rectangles (R-4.4.1). |
| `\begin{circuitikz}[american inductors]` | exact | Draws L and inductor as American inductors, plain coils (R-4.4.1). |
| `\begin{circuitikz}[cute inductors]` | exact | Draws L and inductor as core's coil, the default; the looped coil is the presentation L and inductor already note (R-4.4.1). |
| `\begin{circuitikz}[european inductors, american inductors]` | exact | american inductors after european inductors draws L and inductor as American inductors again (R-4.4.1). |
| `\begin{circuitikz}[european inductors, cute inductors]` | exact | cute inductors after european inductors draws L and inductor as core's coil again (R-4.4.1). |
| `\begin{circuitikz}[european]` | rejected | #52 |
| `\begin{circuitikz}[fixbatteries]` | rejected | #7 |
| `\begin{circuitikz}[american voltages]` | rejected | #54 |
| `\begin{circuitikz}[american currents]` | rejected | #54 |
| `\begin{circuitikz}[thick]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
| `\begin{circuitikz}[color=red]` | presentation | Ignored with a warning: schemd draws its own style (R-5.4). |
<!-- support-matrix:end -->

### Coordinates and paths

- **Coordinates:** `(x,y)`, `(xcm,ycm)`, `+(dx,dy)`, `++(dx,dy)`, named `(name)`, inline
  `coordinate (name)`, and `cycle` (after wire operations only). Numbers accept at most two decimal
  places (parsed as exact integers).
- **Named parts:** `to[R, name=A]` (or `n=A`) names the two ends of its path `(Astart)` and `(Aend)`, and
  `node[not port] (A) {}` its pins `(A.in)` and `(A.out)`, any other gate `(A.in 1)`, `(A.in 2)` and `(A.out)`, and a transistor `(A.B)`, `(A.C)` and `(A.E)`, or `(A.G)`, `(A.D)` and `(A.S)`. Other anchors, such as `(A.north)`, are not terminals
  and are refused. A name is defined once, before it is used, and never becomes a schemd ID.
- **Path operations:** `--`, `|-`, `-|`, `to[...]`, and `node[SHAPE]{}` immediately after a point.
- **Component geometry:** components must be horizontal or vertical and at least `0.84` TikZ units
  long. Overlapping segments and T-endpoints inside another segment, unless a dot joins them, are
  rejected as `geometry` errors.

### Labels

- **Text mode:** Unicode letters and digits, spaces, `. , - + / ( ) : '`, and the Unicode math
  symbols `° × ÷ ± ∓ · ≤ ≥ ≠ ≈ ∞ √ ∝ ∠ → ← ↔ ⇒`.
- **Math mode (`$...$`, `{$...$}`, or `\ensuremath{...}`):** subscripts/superscripts (`_`, `^`,
  braces), all 96 built-in math commands of `@schemd/core` `1.5.0` (the 49 Greek letters plus 47
  operators, relations and arrows including `\leq`, `\geq`, `\div`, `\mp`, `\approx`, `\propto`,
  `\angle`, `\circ`, `\degree`, `\leftarrow`, `\leftrightarrow`, `\Rightarrow`), `\surd` (rewritten
  to `\sqrt`), `\mathrm` (unwrapped since schemd draws upright text), and math spaces `\,`, `\;`,
  `\:`, `\ `.
- **Label keys and placement (`label-pos`):** `NAME=text` (except on sources) and `l=text` use core's default label
  placement. Standard CircuiTikZ side-positioning keys map from the `\draw` segment's travel
  direction to schemd's `label-pos` option with no warning: `l^=` and `a^=` place the label on the
  counter-clockwise side (`top`/`right`/`bottom`/`left` for segments drawn right/down/left/up), and
  `l_=`, `a=`, `a_=` place it on the clockwise side (`bottom`/`left`/`top`/`right`), independent of
  `invert` or `voltage dir`. Use `options.labels` (`'both' | 'value' | 'id' | 'none'`) to control
  sheet-level designator/value visibility via `fence.labels`.

### Voltage and current references

```tex
\begin{circuitikz}
\draw (0,0) to[isourceAM=$J$,invert,l=S] (2,0) to[R=10,v^<=$U$,i_=$I$] (4,0);
\end{circuitikz}
```

The internal arrow of S points left. J points right, from `I1.negative` to `I1.positive`.
The resistor retains its value 10. Its voltage U has positive at `R1.out`, and its current I
runs from `R1.in` to `R1.out`. Each reference has a separate line and a source map entry.

| Input | Meaning |
| --- | --- |
| `V=E`, `sV=E`, `battery1=E` and aliases | A voltage reference. Use `V,l=E` for an ordinary label. |
| `I=J`, `sI=J` and aliases | A current reference. `invert` reverses the component alone. |
| `voltmeter,v=U` or `ammeter,i=J` | A measured quantity through the meter's two terminals. |
| `open,v=U,o-o` | Measure between the two test points. Without circles each end must already identify one terminal or junction. |
| `short,i=J` | Measure along one direct connection. The wire must have no alternative wire path between its ends and must survive as one connection. |

Write the kind first, then at most one `v` and one `i`, counting source shorthand.
Each takes the same non-empty text or maths as a label. Use `^` for the counter-clockwise
side or `_` for the clockwise side, then `>` for forward or `<` for backward. For currents
`i>^` puts the arrow before the part and `i^>` after it. Both point forward. The same
order applies to `<`. For an open, the longer axis between the actual terminals determines
the side, with a horizontal tie-break. For a short, core chooses the side and position
on the routed wire because the arrow can fall beyond a corner.

Core draws a voltage arrow towards the positive terminal. A forward CircuiTikZ voltage
arrow denotes a drop by default and under `noold` or `EF`, and a rise under `old` or
`RP`. Batteries follow the long plate in all five modes. For `battery1=E`, the positive
end is at the start of the path except under `RP` and `EF`. Adding `invert` moves the
plate alone. Use `battery1,v<=E` to reverse the reference.
The [render input](tests/renders/references.tex)
and [direction rules](REQUIREMENTS.md#45-labels-and-references) cover all five modes.

`to[V=E,v=U]` supplies two voltage references and fails at `v`. `to[R,v>^=U]` has the
modifiers in the wrong order. Use `to[R,v^>=U]` instead. `to[open,i=J]` has no conductive
path. A reference never creates a connection.

### Presentation-only keys (warnings)

Ignored with a `warning` (or `error` under `strict: true`): `mirror`, `thick`, `thin`, `dashed`,
`color=...`, `line width=...`, and a dot where fewer than three ends meet, since it joins nothing.

### Resource limits

| Resource | Default limit |
| --- | --- |
| Source length | `100,000` UTF-16 code units (configurable up to `1,000,000`) |
| Statements | `1,024` |
| Path elements per statement | `4,096` |
| Components (including grounds, gates, transistors and external terminals) | `512` |
| Junctions | `512` |
| Voltage and current references combined | `512` |
| Reference label after transcription | `256` UTF-16 code units |
| Distinct segment directions | `64` |
| Brace nesting depth | `32` |

## Diagnostics

Every diagnostic carries `{ code, severity, message, line, column, endColumn }`, sorted by
`(line, column)`.

| Code | Meaning |
| --- | --- |
| `syntax` | Malformed TeX/TikZ grammar, missing `;` or `{`, excess decimal precision (> 2 decimals), blank line inside a construct, or duplicate component/label key |
| `unsupported` | Valid CircuiTikZ construct outside the supported subset (or a presentation-only key, emitted with `severity: 'warning'`) |
| `geometry` | Diagonal or too-short (< 0.84) component, overlapping segments, interior T-endpoint, or a circuit too tightly spaced for `@schemd/core` to draw and route |
| `reference` | Undefined or duplicate name of a coordinate, a node or a part |
| `limit` | Input exceeds a resource ceiling, exact integer coordinate range, or `@schemd/core`'s maximum sheet size (`10,485.76` TikZ units) |
| `internal` | `@schemd/core` rejected the emitted document unexpectedly or netlist connectivity differed from the TeX — always a converter bug; please report with the input |

## Contributing

Read [REQUIREMENTS.md](./REQUIREMENTS.md) first, then [CONTRIBUTING.md](./CONTRIBUTING.md). Every
pull request runs the same strict release gates as `@schemd/core` (100% coverage on all four axes,
100% mutation score, 20,000-case fuzz contract, Node + browser smoke tests, oldest-peer core check,
and bundle-size budget):

```sh
bun install
bun run release:check
```

[Requirements](./REQUIREMENTS.md) · [Contributing](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) ·
[schemd/core#7](https://github.com/schemd/core/issues/7) · [MIT](./LICENSE)

## Community

[Contributing](./CONTRIBUTING.md) · [Support](./SUPPORT.md) · [Security](./SECURITY.md) ·
[Code of Conduct](./CODE_OF_CONDUCT.md) · [Maintainers](./MAINTAINERS.md)
