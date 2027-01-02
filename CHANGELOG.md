# Changelog

Written for someone deciding whether to upgrade. Sections: `Fixed`, `Added`, `Removed`, `Changed`,
`Verified`, `Performance`, `Documented`. Dates are npm publication dates; unpublished versions say
`Unreleased`.

## [Unreleased]

### Added

- Convert `american voltage source` (`vsourceAM`) and `american current source` (`isourceAM`).
  The positive sign follows `voltage dir` as it does for `V`. The battery keeps its own plate
  convention. See [#54](https://github.com/schemd/circuitikz/issues/54).
- Keep `v=` and `i=` on two-terminal parts, including meters. A voltage can span an open
  with identifiable ends and a current can follow a single short. References have their own
  source map entries and leave the nets unchanged. See [#59](https://github.com/schemd/circuitikz/issues/59).

- Convert variable resistors and capacitors and polarized capacitors. `vR` and `variable resistor` become
  `resistor [type=variable]`, with `standard=iec` under `[european resistors]`, and `variable american
  resistor` and `variable european resistor` keep their own standard. `vC` and `variable capacitor` become
  `capacitor [type=variable]`. `eC`, `ecapacitor`, `elko`, `cC` and `curved capacitor` become `capacitor
  [type=polarized]`, whose `in`, the terminal core marks with `+`, is at the start of the path, or at its
  end with `invert`. Potentiometers, the deprecated `polar capacitor` and impedances such as `generic` stay
  refused. See [#51](https://github.com/schemd/circuitikz/issues/51).
- Convert the first part with pins, `not port`, as core's `not`: `node[not port] (A) {}` after a point of a path,
  or `\node[not port] (A) at (x,y) {};`. Wires reach it by `(A.in)` and `(A.out)`; `anchor=` puts a pin at the
  point, `rotate=` turns the gate by quarters and the text in its braces is its label. `ground`, `sground`
  and `cground` can be `\node` statements too. See [#53](https://github.com/schemd/circuitikz/issues/53).
- Convert the gates of two inputs, `and port`, `or port`, `nand port`, `nor port`, `xor port` and `xnor port`, as
  core's gate of that name. Their pins are `(A.in 1)`, `(A.in 2)` and `(A.out)`. `american and port` and the other
  `american` names, `american not port` included, are the same gates. A part that ends on the line of a pin, which
  looks connected in the TeX, is a `geometry` error. `number inputs=` and the other standards stay refused. See
  [#58](https://github.com/schemd/circuitikz/issues/58).
- Convert the transistors `npn`, `nmos`, `njfet` and `nigbt`, as nodes, to core's `transistor` of that type. Wires reach them
  by `(Q.B)`, `(Q.C)` and `(Q.E)`, by `(Q.G)`, `(Q.D)` and `(Q.S)`, or by the whole names, and any of them takes all twelve. They
  are drawn with `enclosure=none`, as CircuiTikZ draws no circle, and `tr circle` on the node keeps core's. `pnp`, `pmos`, `pjfet`, `pigbt` and
  op-amps stay refused, because core draws their pins the other way up
  ([schemd/core#55](https://github.com/schemd/core/issues/55)). See [#56](https://github.com/schemd/circuitikz/issues/56).
- Name the ends of a part: `to[R, name=A]` or `to[R, n=A]` defines `(Astart)` and `(Aend)`
  ([#53](https://github.com/schemd/circuitikz/issues/53)).
- Join the wires that cross or end at a dot, `node[circ]{}` or the `*` of `*-`, `-*` and `*-*`. A wire that ended
  inside another was an error even with a dot there, and two that crossed at one stayed apart
  ([#53](https://github.com/schemd/circuitikz/issues/53)).
- Convert an open circle, `node[ocirc]{}` or the `o` of `o-`, `-o` and `o-o`, to a `testpoint`, one for each point.
  A wire that ends at one is no longer refused as a dead end ([#53](https://github.com/schemd/circuitikz/issues/53)).

### Changed

- **Require `@schemd/core` `^1.12.0`**, up from `^1.9.0` in 0.4.0. It is the first with `enclosure=none` for a transistor, and
  the first that draws the arrows of `nmos` and `njfet` as n-channel ones
  ([#56](https://github.com/schemd/circuitikz/issues/56)).
- A value on a source, including a battery,
  now produces a voltage or current reference. Use `l=` to retain an ordinary label.
  `to[I=J,invert]` now keeps J pointing forward while the source points backwards.
  The `id` and `none` label modes still hide source values. Arrows and explicit `v=` and
  `i=` labels remain visible. Reference labels can contain up to 256 UTF-16 code units
  after transcription.

- **`*-`, `-*`, `*-*`, `o-`, `-o` and `o-o` in `to[...]` are no longer ignored with a warning.** An open circle adds
  an `X1` to the document and an `X1.node` to its nets, and a dot can join two wires that converted apart. A
  dot that joins nothing still gives the warning. A circuit with no room for the wires of an open circle, such
  as `to[R, -o] (1,0)`, converted before and is now a `geometry` error; the README says how much
  room it needs. As options of `\draw` or of the environment, where CircuiTikZ stops with an error, these keys
  are now `unsupported`. See [#53](https://github.com/schemd/circuitikz/issues/53).

### Fixed

- List every name CircuiTikZ 1.8.7 has for `to[...]` and `node[...]` in the support matrix, 1021 in all.
  It lacked 59 that CircuiTikZ defines as styles or path forms, such as `and port`, `flipflop JK`,
  `inline not` and `Tnmos`, and had `box`, which is an option. The new names are not assessed yet, and
  nothing in the npm package changes. See [#76](https://github.com/schemd/circuitikz/issues/76).
- List `invert` as `presentation` in the support matrix, not `exact`. The connections are the same, but
  CircuiTikZ mirrors the symbol and core turns it round, so an arrow or a lever changes side. An option in the
  matrix can now have `limitations`, as a part can. No conversion changes. See
  [#82](https://github.com/schemd/circuitikz/pull/82).
- Say in the support matrix that `fuse` and `zD` are drawn otherwise: core's fuse has no wire through it, and its
  Zener diode bends both ends of the bar. It also says how the arrows of `v=` and `i=` differ. The
  benchmark now counts such differences apart. No conversion changes. See [#48](https://github.com/schemd/circuitikz/issues/48).
- Report a blank line between `to` or `node` and its options as a `syntax` error at that line, where TikZ stops.
  The error was `unsupported` at `to` or `node`, as if it had no options (R-4.1.3).
- List every problem with `strict: true`. An ignored option, such as `thick`, was an error before the circuit was
  checked, so two wires drawn one over the other, a dead end or a circuit with no room were reported only once the
  option was gone. The list is now the one without `strict`, with errors for warnings (R-3.4, R-5.4.2).

## [0.4.0] - 2026-12-25

This release adds European inductors, the versioned CircuiTikZ 1.8.7 support matrix, and the
compatibility benchmark. It raises the `@schemd/core` peer range to `^1.9.0`.

### Added

- Publish a support matrix: for 963 of the names CircuiTikZ 1.8.7 has for `to[...]` and
  `node[...]`, and for each option key, whether this release converts it exactly, converts it while
  drawing something differently, refuses it by a decision, or has not assessed it yet. Each supported
  name gives its schemd part, its terminals at the start and end of the path, what `voltage dir` and the
  resistor styles change, `invert`, its label and the fixtures that test it. The README shows it as
  tables, and each GitHub release attaches it as `support-matrix.json` with a `.sha256`. Nothing in the
  npm package changes. See [#49](https://github.com/schemd/circuitikz/issues/49).
- Convert European inductors: `european inductor`, and `L` and `inductor` under
  `\begin{circuitikz}[european inductors]`, become core's IEC inductor (`inductor [standard=iec]`).
  `[american inductors]` and `[cute inductors]` keep the coil; of several styles the last wins.
  `[european]` stays refused and now suggests `[european resistors, european inductors]`. See
  [#52](https://github.com/schemd/circuitikz/issues/52).
- Measure compatibility with a benchmark of whole circuits found outside this repository: the
  CircuiTikZ manual, and circuits from eXeLearning's AI prompt as a family of their own.
  `bun run benchmark` scores each one against the nets read on its CircuiTikZ render and writes
  `benchmark/baseline.json`. Nothing in the npm package changes. See
  [#48](https://github.com/schemd/circuitikz/issues/48).

### Changed

- Require `@schemd/core` 1.9.0 or later (peer range `^1.9.0`, was `^1.7.0`): the European inductor
  is drawn with core's IEC inductor, which older cores refuse. See
  [#52](https://github.com/schemd/circuitikz/issues/52).

## [0.3.0] - 2026-12-18

This release adds voltage and current sources, European resistors, measuring instruments and
more circuit elements. It retains the `@schemd/core` peer range of `^1.7.0`.

### Added

- Convert DC and AC voltage sources (`V`, `sV`) and current sources (`I`, `sI`), including their
  long names. The positive terminal starts the path by default. `voltage dir=old` and `RP`
  reverse voltage sources, while `RP` and `EF` reverse batteries. Current sources ignore
  `voltage dir`. A component's `invert` swaps its terminals. See [#47](https://github.com/schemd/circuitikz/issues/47).
- Preserve the text of `V=$E$` and `I=$J$` as labels. The converter omits annotation arrows.
  For an inverted source, use `to[V, invert, l=$E$]`. The shorthand with `invert` is rejected
  because CircuiTikZ keeps the annotation arrow pointing forward.
- Draw `european resistor` as an IEC rectangle. The last `european resistors` or
  `american resistors` environment option selects the shape of `R` and `resistor`.
  Explicit component names override that choice. Use `[european resistors]` for this
  feature. The broader `[european]` option also changes inductors and remains unsupported.
  See [#43](https://github.com/schemd/circuitikz/issues/43).
- Convert `lamp`, `bulb`, `fuse`, `ammeter`, `voltmeter` and eXeLearning's round meters
  (`rmeter, t=A` or `rmeter, t=V`). Other round-meter text produces a diagnostic.
- Preserve an open circuit across `to[open]`. Labels and `invert` on an open segment
  produce a diagnostic. Convert `node[sground]{}` and `node[cground]{}` to signal and
  chassis grounds.

### Fixed

- Corrected the source attribution for the closed-switch and push-button conformance example.

### Verified

- Tested with `@schemd/core` 1.7.0 and 1.8.1. All 133 conformance and rejection fixtures
  agree across Node.js, the browser bundle and the worker. The contract fuzzer passed
  20,000 cases on each core version.
- All 3,864 tests passed with full coverage. The mutation suite caught all 414 mutations.
- The converter bundle measures 11,368 bytes gzip and 10,263 bytes Brotli with core external.

## [0.2.0] - 2026-12-15

Adds sheet-level label visibility (`labels`), standard CircuiTikZ per-component label placement
(`l^=`, `l_=`, `a=`, `a^=`, `a_=` → `label-pos`), non-SVG verification fast-path on `@schemd/core`
`1.8.0+`, closed switches and push buttons. Requires `@schemd/core` `^1.7.0`.

### Fixed

- Translating a circuit near the safe integer limit preserves half-unit midpoint rounding on both
  axes. A genuine overlap there now gives a `geometry` diagnostic even at the half-unit boundary.

### Added

- Closed switches and push buttons (#42): `ncs` and `normal closed switch` become
  `switch [type=spst-closed]`, `push button`, `nopb` and `normally open push button` become
  `switch [type=pushbutton]`, and `ncpb` and `normally closed push button` become
  `switch [type=pushbutton-nc]`, all from `in` to `out` along the path, turned round by `invert`.
  The pressed buttons `nopbc` and `ncpbo` stay unsupported. Two conformance cases pin them: one ring
  with each type in a different direction, and one with all seven names inverted.
- **Sheet-level label visibility (`labels` option on `ConvertCircuitikzOptions`).** Accepts
  `'both' | 'value' | 'id' | 'none'` (default `'both'`, throwing `TypeError` on invalid values) and
  emits `fence.labels` whenever the mode differs from `'both'`.
- **Per-component label placement (`label-pos`) via standard CircuiTikZ syntax (R-4.4.2, R-5.3.2).**
  `l^=` and `a^=` map to `label-pos` on the counter-clockwise side of the `\draw` segment's travel
  direction (`top`/`right`/`bottom`/`left` for right/down/left/up), and `l_=`, `a=`, `a_=` map to
  the clockwise side (`bottom`/`left`/`top`/`right`), independent of `invert` or `voltage dir`.
  These five keys no longer emit presentation warnings and are accepted in `strict: true` mode.

### Performance

- **Non-SVG verification (R-6.3).** With `@schemd/core` 1.8.0 or later, verification uses
  `render: false` to skip SVG serialization. Parsing, placement, geometry validation, sheet
  measurement and routing still run. Earlier versions in the `^1.7.0` peer range ignore the
  option and render normally. See [the core benchmark](https://github.com/schemd/core/pull/34)
  for the comparison across 30 conformance fixtures.
- **Faster, smaller converter core.** Replaced `Parser` and `Nets` classes with local closures,
  added a 128-byte lexer character-class table, lazy `Int32Array` brace-recovery tables, O(1)
  component-alias lookup, numeric vertex/direction keys in `graph.ts`, ASCII fast-path in
  `labels.ts`, and an O(N) canonical equality fast-path before `connectivityDifference`. Even with
  the new `labels` and `label-pos` features, the minified bundle shrinks by 1,594 B (27,205 B →
  25,611 B) while staying under the unchanged `10.5 KiB` gzip / `9.5 KiB` brotli-11 budgets
  (10,697 B gzip / 9,690 B brotli-11).

### Changed

- The peer range of `@schemd/core` is `^1.7.0`, up from `^1.5.0`: 1.7.0 is the first release that draws
  a closed switch and the push buttons. A host on core 1.5.x or 1.6.x has to upgrade it.

### Verified

- One more conformance case, `invert-other-names`: a ring that inverts every name no other case
  inverts, checked against CircuiTikZ. They are the two-cell `battery`, `diode`, `empty diode`,
  `full diode`, `normal open switch`, `closing switch`, `switch` and `spst`. The property tests
  already swapped their terminals (R-8.4.4); now each one also has an inverted example in the
  byte-for-byte corpus. The conformance suite fails if a battery, diode or switch name has none, so
  a name added later comes with its inverted case (R-4.4.2).

## [0.1.0] - 2026-12-13

First npm release of `@schemd/circuitikz`, converting a strict, topology-verified subset of
CircuiTikZ into `schemd` source on `@schemd/core` `^1.5.0`.

### Changed

- The peer range of `@schemd/core` is `^1.5.0`, up from `^1.3.1`. The fence of a conversion states
  no size (`bounds: 'auto'`), which 1.4.0 is the first release to accept, and a ground is declared
  with `label-pos=right`, which 1.5.0 is the first to accept. A host on core 1.4.x has to upgrade it.
- The message for `\node` says how to write a ground instead: `\node is not supported; write a
  ground as node[ground]{} right after a point of a \draw path.`
- `connectivityOf` now lists a terminal that no connection reaches as a net of its own (R-6.2).
  `@schemd/core` builds its nets from connections only, so until now an open terminal was missing
  from the result and two circuits that differed only in what they left open compared equal. A
  junction is still left out. A host that compared `connectivityOf` with its own list has to add the
  open terminals to that list.
- Labels accept `\mathrm{…}` in math and `\ensuremath{…}` anywhere (R-4.5.2), which eXeLearning's
  label normalizer writes: `{$1\,\mathrm{k}\Omega$}`, `{$5\,\mathrm{V}$}`, `10 \ensuremath{\Omega}`.
  Both were `unsupported` errors before. The commands inside still have to be in schemd's subset, and
  a `\mathrm` with no argument or an `\ensuremath` with no braced one is a `syntax` error.
- Battery polarity follows CircuiTikZ's own key: `\begin{circuitikz}[voltage dir=RP]` or `[voltage
  dir=EF]` puts a battery's positive plate (`battery`, `battery1` or `battery2`) at the end of its
  segment, and `old` or `noold` leaves it at the start; with several, the last one wins (R-4.4.3). `[fixbatteries]` is now an `unsupported`
  error: CircuiTikZ has no such key and stops on it, so no document that compiles could contain it.
  A host that passed `[fixbatteries]` writes `[voltage dir=RP]` instead, which draws the same
  battery in CircuiTikZ and converts to the same schemd. `voltage dir` on a `\draw` or in a `to[...]`,
  and any other value, are `unsupported`. The package options `RPvoltages` and `EFvoltages` are in
  the preamble, which the converter does not see.
- A blank line is a paragraph break, as in TeX (R-4.1.3). Between statements and between the parts of
  a path it is skipped, as before. Inside an option list, a coordinate or a name it is now a `syntax`
  error at the blank line, because CircuiTikZ stops there too: `[voltage dir=⏎⏎RP]` used to convert as
  `RP`. A single line break, and a comment that joins two lines, read as they did.

### Added

- Expanded label math commands and Unicode symbols (R-4.5.2, R-4.5.3). Math-mode labels now accept
  `@schemd/core` `1.5.0`'s full 96-command inventory (all 49 Greek letters plus 47 operators,
  relations and arrows including `\leq`, `\geq`, `\div`, `\mp`, `\approx`, `\propto`, `\angle`,
  `\circ`, `\degree`, `\leftarrow`, `\leftrightarrow`, `\Rightarrow`, and the `\:` math space),
  rewrite `\surd` to `\sqrt`, and accept the 18 Unicode math symbols
  (`° × ÷ ± ∓ · ≤ ≥ ≠ ≈ ∞ √ ∝ ∠ → ← ↔ ⇒`) directly in text and math labels. All 46 symbols
  normalized by eXeLearning (`exelearning/exelearning#2908`) now convert both in their normalized
  `\ensuremath{...}` forms (including `45\ensuremath{^\circ}` and `25 \ensuremath{^\circ}C`) and as
  direct Unicode.
- Complete 0.1.0 documentation and release metadata in `README.md` and `package.json`, with the dev
  lockfile refreshed to `@schemd/core@1.7.1` while keeping `peerDependencies` at `^1.5.0`.
- The contract, `REQUIREMENTS.md`, and the public types in `src/types.ts`.
- `convertCircuitikz(tex, options?)` parses one `circuitikz` environment and reports every problem
  it finds, with its line and column: unsupported statements, keys and coordinate forms, syntax
  errors, excess decimal precision and resource limits. After a malformed statement it carries on at
  the next `;`. It resolves named coordinates, `+`/`++` and `cycle` as TikZ does, and reports an
  undefined or duplicate name, `cycle` after a `to[...]`, and a relative point that overflows. A name
  built on a point that already failed doesn't repeat that error where it is used.
  Options are `title`, `strict` (presentation warnings become errors) and `maxSourceLength`.
- Conversion. `convertCircuitikz` now returns `ok` with the schemd `source`, its `fence` and a
  `sourceMap` for a circuit of resistors, capacitors, inductors, `battery1` and wires. Before it
  does, `@schemd/core` must compile the document (`compileSchematic`, asked once) and build from it
  exactly the nets the TeX describes (R-6.3). A warning about a presentation key stays beside the
  document; with `strict` it is an error and there is no document. The `fence` is
  `{ bounds: 'auto', title }`: core measures the sheet from the drawing, so a label is drawn at any
  length, and `compileSchematic(source, fence).sheet` is the size a host can read.
- `geometry` errors for a circuit that is correct but too tight for schemd, which draws one TikZ unit
  as 100 of its own with parts larger than CircuiTikZ's (R-6.5). `@schemd/core` is the judge, not a
  rule in the converter. There are two messages, each at the part's `to[...]` or at the coordinate
  of a junction, naming the other part by its line and column: two things drawn over each other,
  with the overlap in TikZ units and its direction; and no room to route the wires around two
  things. A circuit whose drawing and labels are larger than a sheet may be, 10485.76 TikZ units on
  a side, is a `limit` error at `\begin{circuitikz}`. Core reports one refusal per document, so
  these come one at a time.
- The `internal` error. Whatever else core throws when it compiles a converted document, and any
  difference between its nets and the TeX's, replaces the document with one `internal` error at
  `\begin{circuitikz}` that carries what core threw and asks for a report. A refusal of core's reads
  as a crowded circuit only when it is a `SchematicSyntaxError` thrown while the document compiles,
  its wording is one of the six R-6.5 lists, the parts it names are ones the circuit declares, and,
  for an overlap, the TeX draws the two less than 0.84 units apart. No input is known to produce
  one.
- The circuit graph (R-4.4, R-4.5, R-5.1, R-5.2), built after the coordinates resolve with no error.
  Each `to[...]` resolves to one kind (the R-4.4.1 aliases of resistor, capacitor, inductor and
  `battery1`; `short` is a wire) and at most one label. A second kind or label key, an unknown key,
  a label or `invert` on `short`, or a valued `invert` is an error; repeated `invert` stays
  inverted, and `voltage dir` turns batteries only. Labels keep R-4.5.3's characters, with `_`,
  `^`, braces, the core math commands and `\,` `\;` `\ ` in math only, and read whitespace as TeX
  does: a comment joins the next line with no space (checked against CircuiTikZ with tectonic), and
  blanks inside math are dropped, as TeX drops them. A control word followed by a letter gets `{}`
  after it, so core draws `$\mu F$` as μF instead of printing `\muF`. A label refused for its
  content is not also reported as empty, and a second kind written with a value is one error, not
  two. Points join only when their integer coordinates are equal; `|-` and `-|` are split at their
  corner. The graph reports a diagonal part, one shorter than 0.84 units, segments that overlap
  along their length, an endpoint inside another segment, a wire stub or a net of wires that reaches
  no component terminal (reported once, at its first wire; a junction anchors nothing, so two wire
  loops sharing a point are refused like one), a circuit with no component, more than 512 junctions,
  more than 64 distinct segment directions (a new R-2.5.3 ceiling: the endpoint check costs one
  lookup per vertex and direction), and a drawing larger than core's canvas, stated in TikZ units.
  Each of those three ceilings ends the graph: nothing is reported after a limit. An overlap or an
  endpoint inside a segment is reported alone, without the stubs and orphan wires it leaves apart. A
  zero-length wire makes no vertex, so it moves no bound. It also computes, for the emitter to come,
  the nets, the junctions at every vertex of three or more edge ends, and one connection per edge of
  the contracted wire forest, running the way the pen first drew it.
- The emitter (R-5.3, R-3.5), which writes the schemd document of a circuit the graph accepts.
  One TikZ unit is 100 schemd units, y is flipped, and
  the drawing starts 80 units in on each axis. A part sits at its segment's midpoint, floored after the
  flip, and points from its start terminal to its end terminal; `battery1` starts at its positive
  plate. A part with no label is declared with none (R-4.5.4, `@schemd/core` 1.2.0 or later). Parts
  come in order of first appearance, then junctions, a blank line, and the connections, each `[ortho]`
  and in the colour of the part it leaves. The source map has one entry for each non-blank line: a
  part at its `to[...]`, a junction at the coordinate where its segments meet, a connection at the
  path operation that made it.
- The topology oracle: `connectivityOf`, `connectivityDifference` and `canonical` compare a schemd
  netlist with the connectivity a CircuiTikZ circuit describes, with junctions left out.
- The conformance corpus. It has twenty-nine cases: the series circuit from
  [schemd/core#7](https://github.com/schemd/core/issues/7), a divider with two junctions, every
  coordinate form on one path, a wire that returns to its part's start, a ring with one part in each
  direction, parts whose midpoints fall on a half unit, the four names of the plain diode around a
  ring, `invert` on each diode row, a Zener regulator, an LED with its resistor, the two open switch
  names around a ring, `invert` on both, `cspst` and the three names that draw it around a ring, the
  long switch names with `invert`, a battery that charges a capacitor through a switch,
  `battery1` under each `voltage dir` choice, `invert` on one, the two-cell `battery`, `battery2` under
  `voltage dir=EF`, the three battery names stacked in series, and grounds: at the end of a vertical
  and of a horizontal part, where two parts meet, at the end of a wire drawn down from a junction, at
  the start, middle and end of one path that goes on after each, after the shortest parts, and one at
  each end of a resistor, on two nets.
  Each expected document is checked against `@schemd/core`: no diagnostics, routed on the first
  pass, and wired as the TeX describes. `convertCircuitikz` must return each one byte for byte for
  its input, with the fence in `meta.json` (R-7.2.2), and the connectivity each case declares by
  hand must be the one the graph computes from the TeX. Their parts with no label are now declared
  with none (R-4.5.4).
- Diodes (R-4.4.1). `D`, `diode`, `empty diode` and `full diode` become a schemd `diode`, `zD` one
  with `type=zener` and `leD` one with `type=led`. Each starts at its anode, where CircuiTikZ draws
  the base of its triangle, and ends at its cathode, at the bar; `invert` swaps the two, and
  `voltage dir` leaves them alone. A diode and the wires that leave it are `#rose` (R-5.3.5).
  `@schemd/core` has no `rose` token: it draws `#rose` in the host's `--schematic-color-rose`, or in
  the current colour when the page sets none. Every other diode CircuiTikZ draws, its long names
  (`Zener diode`, `led`) and its filled, empty or stroked short ones (`D*`, `zDo`, `D-`) stay
  unsupported.
- Switches drawn open (R-4.4.1). `nos`, `ospst` and `cspst` become a schemd `switch` with
  `type=spst`, and so do the names CircuiTikZ draws those shapes for: `normal open switch` draws
  `nos`, `opening switch` draws `ospst`, and `closing switch`, `switch` and `spst` draw `cspst`. Each starts at its `in`
  terminal, where CircuiTikZ pivots the lever, and ends at its `out` terminal; `invert` swaps the
  two, and `voltage dir` leaves them alone. A switch and the wires that leave it are `#emerald`
  (R-5.3.5). The arrows `ospst` and `cspst` draw, towards opening and towards closure, are not kept:
  core's switch has none, and R-4.4.1 says so. `ncs` and `normal closed switch`, which CircuiTikZ draws closed, stay
  unsupported until `@schemd/core` draws a closed switch, and so does every other switch CircuiTikZ
  draws.
- The other batteries (R-4.4.1, R-4.4.3). `battery`, drawn with two cells, and `battery2`, drawn
  with a thick negative plate, become a schemd `source` with `type=battery`, as `battery1` does.
  CircuiTikZ draws all three with the long, positive plate on the same side, at the start of the
  segment unless `voltage dir=RP` or `EF` moves it to the end, and `invert` turns each round again.
  Other spellings (`Battery`, `battery 1`, `batteryone`) stay unsupported.
- Ground (R-4.3.2, #34). `node[ground]{}` right after a point of a `\draw` path puts a ground there
  and leaves the point where it was, so the path goes on: `to[R] (2,0) node[ground]{} to[C] (4,0)`.
  It becomes `ground:G1 … #slate [style=earth label-pos=right]`: core's `earth` draws CircuiTikZ's
  three bars, and its designator goes right of its `in`. The ground hangs below its point, as in
  CircuiTikZ: its `in` is always 0.84 TikZ units straight below the point and its centre 1.26, and an
  orthogonal connection that core routes joins it to the point's net, ending at the ground. A ground counts as an edge end, so a ground where two
  components meet makes a junction; grounds on different nets stay on different nets. A ground that
  lands on another part is a `geometry` error at its `node`, never moved. Every other node is
  `unsupported` at the token that makes it one (a name, another option or ground shape, text in the
  braces, a node placed with `at`), missing braces are a `syntax` error, and the `\node` statement
  stays `unsupported`.

### Verified

- 100% coverage on all four axes, every mutant killed (327/327), a source-policy test, a packaging test,
  84 rejection fixtures that pin each diagnostic's full message and position, and the 0.1.0 size
  budget: 10,433 B gzip / 9,373 B brotli-11 (well under R-8.5.3's 12 KiB gzip ceiling).
- A fuzz contract (`bun run test:fuzz:contract`, run in CI and by `release:check`): 20,000 seeded
  inputs per run, each converted twice in an isolated worker with a 2-second deadline that starts once
  the worker has loaded. Every result must have exactly its five fields, keep its diagnostics and
  source-map spans in order and inside the input, repeat exactly, and contain no `internal`
  diagnostic. A run passes only when its worker reports every case done; a failure before the first
  input is reported as the run's, with no reproducer. A failure is saved as `fuzz-failure-<seed>.json`
  at once, through a temporary file it renames. It is minimized within a budget
  (`--minimize-attempts`, 2,000 by default, and two minutes) only when it fails alone in a fresh worker
  the same way, and only to inputs that fail that way. One that needs the earlier inputs of its seed is
  kept whole and marked `with-prefix`, with a fingerprint of the fixtures and limits that built them.
  `--replay=<file>` reruns a saved failure the way it reproduces, says when it fails differently, and
  refuses a `with-prefix` replay once the fixtures or limits change. Unknown arguments are rejected,
  and CI keeps the file as an artifact.
- The graph is checked without the emitter: against every conformance case (parts, labels, nets,
  junctions and their positions, the fence, and each connection's ends, direction and colour, read
  from the hand-written expected document), against a brute-force model on 3,000 seeded random
  circuits (nets, junctions and every graph diagnostic, plus a spanning forest of connections over
  each net), and by boundary matrices: every pair of label keys and of kinds, invert × voltage dir,
  every printable ASCII character in text and math labels, each overlap relation on four line
  directions, 0.83 and 0.84 units in each direction, and the canvas limit and one hundredth past it.
- The emitter is checked without the oracle: against the six conformance documents, byte for byte;
  against where `@schemd/core` puts each port of what was emitted, for every kind in each of the four
  directions with and without `invert` and `voltage dir=RP`; against half-unit midpoints worked out by
  hand in both axes; against the labels core reads back; against the TeX text each source-map entry
  points at; and against core's verdict on every one of 3,000 seeded random circuits that the graph
  accepts, labelled by turns with nothing, text, math and long text (no diagnostic, each part where
  the TeX puts it with its label and its terminals the right way round, and the nets the graph
  expects). The only circuits core refuses there have two parts drawn across each other, which the
  test tells apart by core's own measure of the declarations, and the sheet core measures holds
  every declaration with its texts. Four shapes that the graph accepts and core refuses are pinned
  with a roomier twin that core draws.
- The oracle is checked from both sides. From the TeX: each of core's six refusals for lack of room
  has a smallest circuit that reaches it, with the full message and span counted by hand, and the
  first size at which core draws the same circuit converts (a corner at 1.19 units, a part on a
  junction at 1.28, two parts end to end at 0.85, and, on a drawing as wide as the canvas, a label
  of 15 letters at each end or of 26 at one). Labels of 23 to 500 letters convert, and one of 127
  that leaves a wire no way is refused at its part. From the document: 23 emissions corrupted on
  purpose (a port, a part or a line core does not know, a connection moved, a part moved onto
  another, a fence that states a size, a part or junction under another name) each give `internal`,
  with core's own words or with the difference in the nets, including the ones core words exactly as
  it words a crowded circuit. On 1,000 seeded random circuits no answer is `internal`, and every
  `ok` answer is the emitter's document, accepted by core and wired as the graph expects.
- The oracle asks core once. A core that counts every function it is asked for compiles once and
  gives one netlist for a circuit that converts, compiles once for a circuit it has no room for, and
  is asked nothing when the graph or `strict` has already refused the circuit. A refusal is read
  only from an instance of core's error class, thrown while the document compiles. The same words
  give `internal` in an error of another kind, in one that takes the name, the line and the code of
  core's, in a text or an object that prints as core's error does, in core's error behind a line it
  does not have, inside a longer sentence, about a part the circuit does not have, and thrown once
  the document has compiled.
- The properties of R-8.4, on the same seeded circuits and on cases written by hand: moving every
  coordinate by the same integer offset changes nothing in the answer; reordering `\draw` statements
  keeps the nets, with each part named by where it is drawn, since its number follows the order;
  reversing a path of wires keeps them; and `invert` swaps the two terminals of its part and of
  nothing else, for `battery1` and for the kinds with no polarity alike.
- A smoke test of the built package (`bun run test:smoke`, which builds first; run in CI and by
  `release:check`, R-8.6.2). It runs under Node.js 24+ only, not Bun. Every `src` module, nested ones
  included, must have non-empty built code and declarations, and every built module must load. The
  entry must export exactly the public API, and its declarations must name every export and public
  type. In Node.js the built converter converts the example of the issue to the corpus document, its
  fence and its six source-map entries, and
  the topology helpers are checked against connectivity worked out by the script itself, never by
  another helper. The entry is then bundled as one script and run in fresh V8 contexts with the Web
  globals every host shares and none of Node.js's own (`process`, `Buffer`, `require`, `global`,
  `setImmediate`): bare, as a worker (`self`) and as a page (`window`). In each, every fixture input
  and every export must answer as in Node.js (the browser half of R-2.2.2). The bundle may import
  only `@schemd/core` and its own files: Vite would otherwise swap a Node.js module for an empty one,
  or inline a package that is only installed for the repository's tools. That check compares file
  paths, which Vite spells with forward slashes and Windows with backslashes, so both are compared in
  forward slashes, and CI runs the smoke test and the broken builds that must fail it on Linux, macOS
  and Windows under Node.js 24 and 26, not only in Verify. It replaces the one-line CI import of
  `dist/index.js`.
- The oldest `@schemd/core` of the peer range is tested, not only the newest. The lock holds the
  newest, and a CI job, *Oldest core of the peer range*, installs the oldest over it without saving
  it. The version is read from the range in `package.json` (`node scripts/oldest-core.mjs`), so it
  moves with the range, and the job stops unless that version is the one installed. It then runs the
  type-check, the tests, the fuzz contract and the smoke test on that core, and `Verify` fails with
  it. With the range at `^1.3.1` the type-check and 261 tests fail on 1.3.1, so the floor of
  `^1.4.0` is the one the converter needs.
