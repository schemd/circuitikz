# @schemd/circuitikz

Convert a strict subset of [CircuiTikZ](https://ctan.org/pkg/circuitikz) into
[schemd](https://schemd.johnowolabiidogun.dev) source, preserving circuit topology.

- **Topology, not pixels:** every successful conversion is compiled with `@schemd/core` and checked
  against the TeX's netlist before returning.
- **No silent drops:** anything outside the documented subset is rejected with a diagnostic at its
  exact TeX line and column.
- **Zero runtime dependencies:** peers on `@schemd/core` `^1.7.0` and runs unchanged in Node.js 24+,
  browsers, and Web Workers.

## Install

```sh
npm install @schemd/circuitikz @schemd/core
```

Version 0.3.0 supports `@schemd/core` from 1.7.0 up to, but excluding, 2.0.0.
See the [release notes](https://github.com/schemd/circuitikz/blob/main/CHANGELOG.md#030---2026-12-18)
for the new sources, resistor styles, meters and ground shapes.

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
| `labels` | `'both' \| 'value' \| 'id' \| 'none'` | `'both'` | Sheet-level label visibility (`fence.labels` omitted when `'both'`) |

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
whitespace and `%` comments are allowed). Supported statements are `\draw[options] path;` and
`\coordinate (name) at (x,y);`.

### Components

| CircuiTikZ syntax | schemd emission | Terminals (start → end) |
| --- | --- | --- |
| `R`, `resistor`, `american resistor` | `resistor` (`#amber`) | `in` → `out` |
| `european resistor`; `R` and `resistor` under `[european resistors]` | `resistor [standard=iec]` (`#amber`) | `in` → `out` |
| `C`, `capacitor` | `capacitor` (`#cyan`) | `in` → `out` |
| `L`, `inductor`, `american inductor`, `cute inductor`, `european inductor` | `inductor` (`#purple`) | `in` → `out` |
| `battery`, `battery1`, `battery2` | `source [type=battery]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=RP\|EF`) |
| `V`, `vsource`, `voltage source`, `european voltage source` | `source [type=voltage-dc]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=old\|RP`) |
| `sV`, `vsourcesin`, `sinusoidal voltage source` | `source [type=voltage-ac]` (`#blue`) | `positive` → `negative` (reversed by `voltage dir=old\|RP`) |
| `I`, `isource`, `current source`, `european current source` | `source [type=current-dc]` (`#blue`) | `positive` → `negative` |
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
| `node[ground]{}` (right after a point in `\draw`) | `ground [style=earth label-pos=right]` (`#slate`) | `in` (0.84 units below the point) |
| `node[sground]{}`, `node[cground]{}` | `ground [style=signal …]`, `ground [style=chassis …]` (`#slate`) | as `node[ground]{}` |

- **Polarity:** batteries place their positive plate at the start of the segment by default (or at
  the end under `\begin{circuitikz}[voltage dir=RP]` / `[voltage dir=EF]`; `old`/`noold` clear the
  flag; last option wins). Voltage sources (`V`, `sV`) are positive at the start too, except under
  `voltage dir=old` or `RP`; current sources (`I`, `sI`) always are, their reference direction running
  from start to end. Bare `invert` inside `to[...]` swaps a component's two terminals.
- **Source annotations:** `V=$E$` and `I=$J$` keep their text as the label; CircuiTikZ's voltage or
  current arrow is not drawn. Since that arrow stays forward under `invert`, `to[V=$E$, invert]` is
  refused; write `to[V, invert, l=$E$]` for a plain label.
- **European resistors:** `\begin{circuitikz}[european resistors]` draws `R` and `resistor` as IEC
  rectangles and `[american resistors]` as zigzags; of several, the last wins, and with neither they
  are American. `european resistor` and `american resistor` always draw their own shape. `[european]`
  is refused, pointing to `[european resistors]`: it also sets inductors, and core draws no IEC
  inductor, so `european inductor` stays a coil.
- **Arrows on `ospst`/`cspst`:** action arrows are dropped without warning because schemd's `spst`
  switch carries none and terminal connectivity is unchanged.
- **Excluded:** the pressed push buttons `nopbc` and `ncpbo`, American, controlled, DC-only and noise sources, `afuse`, meters other than `ammeter`, `voltmeter` and `rmeter` with `t=A` or `t=V`, ground shapes other than `ground`, `sground` and `cground`, transistors,
  op-amps, `\node` statements, `v=`/`i=` branch annotations, `fixbatteries`, `[european]`, and
  preamble options (`RPvoltages`/`EFvoltages`, `[european]`/`[american]` on the package).

### Coordinates and paths

- **Coordinates:** `(x,y)`, `(xcm,ycm)`, `+(dx,dy)`, `++(dx,dy)`, named `(name)`, inline
  `coordinate (name)`, and `cycle` (after wire operations only). Numbers accept at most two decimal
  places (parsed as exact integers).
- **Path operations:** `--`, `|-`, `-|`, `to[...]`, and `node[ground]{}`, `node[sground]{}` and `node[cground]{}` immediately after a point.
- **Component geometry:** components must be horizontal or vertical and at least `0.84` TikZ units
  long. Overlapping segments and T-endpoints inside another segment are rejected as `geometry`
  errors.

### Labels

- **Text mode:** Unicode letters and digits, spaces, `. , - + / ( ) : '`, and the Unicode math
  symbols `° × ÷ ± ∓ · ≤ ≥ ≠ ≈ ∞ √ ∝ ∠ → ← ↔ ⇒`.
- **Math mode (`$...$`, `{$...$}`, or `\ensuremath{...}`):** subscripts/superscripts (`_`, `^`,
  braces), all 96 built-in math commands of `@schemd/core` `1.5.0` (the 49 Greek letters plus 47
  operators, relations and arrows including `\leq`, `\geq`, `\div`, `\mp`, `\approx`, `\propto`,
  `\angle`, `\circ`, `\degree`, `\leftarrow`, `\leftrightarrow`, `\Rightarrow`), `\surd` (rewritten
  to `\sqrt`), `\mathrm` (unwrapped since schemd draws upright text), and math spaces `\,`, `\;`,
  `\:`, `\ `.
- **Label keys and placement (`label-pos`):** `NAME=text` and `l=text` use core's default label
  placement. Standard CircuiTikZ side-positioning keys map from the `\draw` segment's travel
  direction to schemd's `label-pos` option with no warning: `l^=` and `a^=` place the label on the
  counter-clockwise side (`top`/`right`/`bottom`/`left` for segments drawn right/down/left/up), and
  `l_=`, `a=`, `a_=` place it on the clockwise side (`bottom`/`left`/`top`/`right`), independent of
  `invert` or `voltage dir`. Use `options.labels` (`'both' | 'value' | 'id' | 'none'`) to control
  sheet-level designator/value visibility via `fence.labels`.

### Presentation-only keys (warnings)

Ignored with a `warning` (or `error` under `strict: true`): `mirror`, `thick`, `thin`, `dashed`,
`color=...`, `line width=...`, and pole markers (`-*`, `*-`, `*-*`, `-o`, `o-`, `o-o`).

### Resource limits

| Resource | Default limit |
| --- | --- |
| Source length | `100,000` UTF-16 code units (configurable up to `1,000,000`) |
| Statements | `1,024` |
| Path elements per statement | `4,096` |
| Components (including grounds) | `512` |
| Junctions | `512` |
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
| `reference` | Undefined or duplicate named `(coordinate)` |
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
