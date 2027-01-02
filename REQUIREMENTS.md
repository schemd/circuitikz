# Requirements — `@schemd/circuitikz`

This file is the contract. Every pull request is reviewed against it. A change to the contract
itself is a pull request to this file, reviewed by the maintainer before any code assumes it.

The words **MUST**, **MUST NOT**, **SHOULD** and **MAY** are used as in RFC 2119. Each requirement
has a stable ID (`R-…`). Cite the IDs a pull request satisfies in its description, and cite the
test that proves each one.

Origin: [schemd/core#7](https://github.com/schemd/core/issues/7).

---

## 1. Purpose

**R-1.1** The package converts a **strict, documented subset** of CircuiTikZ into
[schemd](https://schemd.johnowolabiidogun.dev) source that `@schemd/core` compiles.

**R-1.2** The guarantee is **topology**, not appearance. A successful conversion ties together exactly
the terminals the TeX ties together, with the same component kinds, polarities and labels. The
drawing MAY differ: schemd places parts at fixed sizes and routes its own wires.

**R-1.3** Anything outside the subset is **rejected with a diagnostic** that points at the TeX line
and column. A best-effort conversion that quietly drops or approximates a construct is a defect.

### 1.1 Non-goals

These will not be merged. Open an issue first if you think one should change.

- A TeX engine, a macro expander, or a general TikZ parser. `\def`, `\newcommand`, `\foreach`,
  `\pgfmathsetmacro`, styles defined with `\tikzset`/`\ctikzset`, and user macros are rejected.
- Pixel or layout fidelity with the CircuiTikZ rendering.
- Conversion in the other direction (schemd → CircuiTikZ).
- Electrical analysis of any kind.
- Reading a whole LaTeX document. Input is one `circuitikz` environment (R-4.1).

---

## 2. Invariants

These hold for every commit on `main`.

### 2.1 Dependencies

**R-2.1.1** `package.json` has no `dependencies`, `optionalDependencies` or `bundleDependencies`.
`@schemd/core` is the single `peerDependency`, with the same range as its `devDependency`: `^1.12.0`,
the first release that draws a transistor without its circle, and the n-channel ones with the arrow of an n-channel one (#56).
1.10.0 was the first with voltage and current references (#59). 1.9.0 was the first to accept `standard=iec` on a fixed `inductor`, which the European inductor needs
(R-4.4.1, #52). 1.7.0 was the first with the switch types `spst-closed` and `pushbutton-nc`, and a `pushbutton` drawn as
one rather than as `spst` (R-4.4.1, #42). 1.5.0 was the first to accept `label-pos`, which a ground is
emitted with (R-5.3.2), and 1.4.0 the first to measure the sheet from the drawing (R-5.3.1).
*Enforced by `tests/packaging.test.ts`.*

**R-2.1.2** `src` imports `@schemd/core` only through its package entry (`from '@schemd/core'`),
never through a subpath or `dist` file. *Enforced by `tests/source-policy.test.ts`.*

**R-2.1.3** A new devDependency needs a sentence in the pull request saying why the existing
toolchain cannot do the job.

### 2.2 Purity

**R-2.2.1** `convertCircuitikz` is a pure function of its arguments. It performs no I/O, reads no
environment, keeps no state between calls and mutates none of its inputs.

**R-2.2.2** `src` uses no Node.js API, no DOM, no `console`, no `eval`/`new Function`, and no
`new RegExp`. It runs unchanged in Node.js 24+, a browser, and a web worker. *Enforced by
`tests/source-policy.test.ts`; the browser half by R-8.6.*

### 2.3 Determinism

**R-2.3.1** The same input and options give byte-identical output — source, fence, diagnostics, source
map — on every run and platform.

**R-2.3.2** No clock, no randomness, and no locale: no `Math.random`, `Date`, `performance.now`,
`localeCompare`, `toLocale*` or `Intl`. Sorting compares code units. *Enforced by
`tests/source-policy.test.ts`.*

**R-2.3.3** Every tie is broken on something in the document — position in the TeX source first —
and each tie-break is pinned by a test.

**R-2.3.4** Coordinates are integers from the moment they are parsed (R-4.3.1) to the moment they
are written (R-5.3.4). No float is ever formatted.

### 2.4 Types

**R-2.4.1** TypeScript in the strict configuration in `tsconfig.json` (copied from `@schemd/core`):
`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`,
`noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`. `bun run check` passes.

**R-2.4.2** No `any`, no `@ts-ignore`, `@ts-nocheck` or `@ts-expect-error` in `src`. *Enforced by
`tests/source-policy.test.ts`.*

**R-2.4.3** Relative imports end in `.js`, so the built package resolves under Node.js. *Enforced.*

### 2.5 Safety on hostile input

**R-2.5.1** For **any** string input and valid options, `convertCircuitikz` returns a
`CircuitikzConversion`. It never throws, never hangs, and never recurses without a bound. It throws
`TypeError` for exactly two programming errors in the host: a non-string first argument, and invalid
options (R-3.6).

**R-2.5.2** The converter's own pass runs in time linear in input length, up to logarithmic
factors: lexing, parsing, resolving coordinates, building the graph and emitting. The lexer is
hand-written and scans each character a bounded number of times. No regular expression runs over
unbounded input. The bound does not cover the time `@schemd/core` takes when the oracle asks it to
route the document (R-6.3). That time is core's, and the ceilings of R-2.5.3 bound what it is asked
to route. *Proved by the fuzz contract (R-8.3) and the pathological inputs in R-8.3.4.*

**R-2.5.3** Every resource has a ceiling with a diagnostic (`limit`), checked before the work it
bounds: source length, statements, path elements per statement, components, junctions, voltage and current
references (512 combined, from core’s `maxAnnotations`), reference label length (256 UTF-16 code
units after transcription), distinct segment directions and brace nesting depth. Each has a
test at the ceiling and one past it.

---

## 3. Public API

The exact types are in `src/types.ts`; this section is their meaning. Changing either needs the
maintainer's review (`.github/CODEOWNERS`).

```ts
import { convertCircuitikz } from '@schemd/circuitikz';

const result = convertCircuitikz(tex, { title: 'Series circuit' });
if (result.ok) {
	compileSchematic(result.source, result.fence); // never throws for an ok result
}
```

**R-3.1** `convertCircuitikz(source: string, options?: ConvertCircuitikzOptions): CircuitikzConversion`
is the package's only conversion entry point.

**R-3.2** `ok` is `true` exactly when `diagnostics` holds no `error`. When `ok` is `false`,
`source` and `fence` are `undefined` and `sourceMap` is empty. **There is no partial output.**

**R-3.3** When `ok` is `true`:
- `diagnoseSchematic(source, fence)` returns `[]`;
- `compileSchematic(source, fence)` does not throw;
- the connectivity of the compiled netlist equals the connectivity of the TeX (R-6).

The converter checks the second and the third before returning (R-6.3). The first follows from the
second: `compileSchematic` refuses a document, by throwing, for whatever `diagnoseSchematic` would
list. A failure is an `internal` diagnostic, or the error of R-6.5, never an `ok` result.

`fence` is `{ bounds: 'auto', title }` (with `labels` included when `options.labels` is not `'both'`). It states no size: `@schemd/core` measures the sheet from the
drawing (R-5.3.1). A host that needs the size reads it from `compileSchematic(source, fence).sheet`.

**R-3.4** `diagnostics` lists **every** problem the converter can find in one call, errors and
warnings, sorted by `(line, column)` with ties kept in phase order. A document with five unsupported
constructs gets five diagnostics, not one.

**R-3.5** `sourceMap` has exactly one entry for each non-blank line of `source`, in order. Each entry
points at the TeX span the line came from: a component at its `to[...]` operation, a ground at its
`node`, a junction at the coordinate where its segments meet, a connection at the path operation that
made it.

**R-3.6** Options are validated. An unknown key, a value of the wrong type, or a value out of range
**throws** `TypeError` naming the key and the accepted values, because a misspelt option is a
programming error in the host, not a problem in the TeX. The option set:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `title` | non-empty string, ≤ 120 code units | `'Converted CircuiTikZ circuit'` | The fence title |
| `strict` | boolean | `false` | Every warning becomes an error |
| `maxSourceLength` | integer 1 … 1,000,000 | `100_000` | Longest TeX input accepted |
| `labels` | `'both' \| 'value' \| 'id' \| 'none'` | `'both'` | Sheet-level label visibility forwarded to `fence.labels` when not `'both'` |

**R-3.7** The package also exports the topology oracle (`connectivityOf`, `connectivityDifference`,
`canonical`) so that a host can check any converted document itself.

**R-3.8** Every public export has a doc comment, is listed in the README, and has a changelog entry
in the release that introduced it.

---

## 4. Input language

### 4.1 Document

**R-4.1.1** The input is exactly one `\begin{circuitikz}` … `\end{circuitikz}` environment.
Whitespace and `%` comments MAY surround it. Any other text outside it is an `unsupported` error
whose message says to pass a single environment.

**R-4.1.2** Environment options in `[...]`: presentation-only keys (R-5.4) give a warning, and
`voltage dir` is honoured (R-4.4.3), and so are the bare styles `european resistors` and
`american resistors`, and `european inductors`, `american inductors` and `cute inductors` (R-4.4.1). Every other key is `unsupported`, `fixbatteries` among them: it
is the name of CircuiTikZ's internal flag, and CircuiTikZ stops on it as a key ([#7](https://github.com/schemd/circuitikz/issues/7)).
So is `european`, whose message points to `[european resistors, european inductors]`: it also sets
logic ports and surge arresters, and a broad style waits until every family it sets has a mapping
([#43](https://github.com/schemd/circuitikz/issues/43), [#52](https://github.com/schemd/circuitikz/issues/52)).
The pole keys of `to[...]` (R-4.4.2) are `unsupported` here and in the options of `\draw`, where TikZ reads
`*-` as an arrow tip and stops.

**R-4.1.3** `%` starts a comment to the end of the line, except when it is escaped as `\%`. Comments
never reach the output. A line that is empty or holds only blanks is a paragraph break, `\par`, as in
TeX, even after a comment. It is allowed where TikZ skips it: between statements and between the
parts of a path. Inside an option list, a coordinate or a name, CircuiTikZ stops with “Paragraph ended
before … was complete”, and TikZ stops at one between `to`, `node` or `\node` and what follows it, so the
converter reports a `syntax` error at the blank line. It does the same in the text of a node, where
CircuiTikZ reads on, because a label is one line.

**R-4.1.4** Lines end at `\n`, `\r\n` or `\r`. Columns count UTF-16 code units, one-based, as
`@schemd/core` counts. A tab is one column.

### 4.2 Statements

**R-4.2.1** Supported statements:
- `\draw[options] path ;`
- `\coordinate (name) at (x,y);`
- `\node[SHAPE] (name) at (x,y) {text};`, the node of R-4.3.2 at a point of its own

A statement ends at its `;`. A missing `;` is a `syntax` error at the end of the statement's last
token.

**R-4.2.2** Every other control sequence at statement level is `unsupported`, and the diagnostic
names it. That includes `\path`, `\fill`, `\filldraw`, `\foreach`, `\def`, `\newcommand`,
`\tikzset`, `\ctikzset`, `\begin{scope}` and `\pgf…`. A `\node` that is not one of R-4.3.2's says which
are.

**R-4.2.3** **Error recovery**: after an error inside a statement, the parser skips to the next `;`
at brace depth 0, or to `\end{circuitikz}`, and continues. One malformed statement never hides a
problem in another. A `\draw`, `\coordinate` or `\node` met while skipping also ends the skip, so a missing
`;` does not swallow the statement after it ([#2](https://github.com/schemd/circuitikz/issues/2) §8).

### 4.3 Paths

**R-4.3.1** Coordinates:

| Form | Meaning | Milestone |
| --- | --- | --- |
| `(x,y)` | Absolute, in TikZ units (1 unit = 1 cm by default) | M2 |
| `(xcm,ycm)` | The same, with an explicit `cm` | M2 |
| `++(dx,dy)` | Relative to the current point, and moves it | M2 |
| `+(dx,dy)` | Relative to the current point, and leaves it where it was | M2 |
| `(name)` | A named coordinate defined earlier, or the point of a named `node[circ]` or `node[ocirc]` | M2; nodes 0.5.0 (#53) |
| `(namestart)`, `(nameend)` | The start and end of the path of `to[…, name=name]`, whatever `invert` says | 0.5.0 (#53) |
| `(name.anchor)` | A pin of a named node, by its CircuiTikZ anchor (R-4.4.1) | 0.5.0 (#53) |
| `coordinate (name)` inside a path | Names the current point | M2 |
| `cycle` after wires only | The start of the current subpath: the last move-to (#2 §7) | M2 |
| `cycle` after a `to[...]` in the same subpath, `to[short]` included | — | `unsupported`; the message asks for an explicit end coordinate (#2 §7) |
| `(a,b)` with units other than none or `cm`, polar `(30:2)`, `(A \|- B)`, `($…$)` | — | `unsupported` |

Numbers are decimal: optional sign, digits, optional fraction, no exponent. They are parsed
**exactly**, digit by digit, into integers of 1/100 TikZ unit, which is one schemd unit (R-5.3.1).
A number with more than two decimal places is a `syntax` error that says so, rather than being
rounded.

**R-4.3.2** Operations: `--`, `|-`, `-|` and `to[...]`. `|-` and `-|` go through their corner
point, and the corner is a point of the path graph (R-5.1). Every other operation (`..`, `rectangle`,
`circle`, `arc`, `grid`, `pic`, `edge`, `to` without `[...]`) is `unsupported`. A `node` is drawn at a point,
and its shapes are the ones below.

`node[SHAPE] (name) {text}` right after a point of a `\draw` path puts a node there, and leaves the current
point where it was, so the path goes on: `to[R] (2,0) node[ground]{} to[C] (4,0)`. Any point will do, `cycle`,
a named coordinate and `coordinate (name)` included, and so will another node. `\node[SHAPE] (name) at (x,y)
{text};` puts the same node at that point ([#53](https://github.com/schemd/circuitikz/issues/53)). `SHAPE` is
one of:

| Shape | `(name)` | `{text}` | Options | What it is |
| --- | --- | --- | --- | --- |
| `ground`, `sground`, `cground` | `unsupported` | `unsupported` | none | A ground at the point (R-4.4.1) |
| `circ` | the point | `unsupported` | none | A dot, which joins every wire through the point (R-5.1.4) |
| `ocirc` | the point | `unsupported` | none | An external terminal at the point (R-5.1.1) |
| `not port`, and `and port`, `or port`, `nand port`, `nor port`, `xor port` and `xnor port`, each with `american` before it or not | the part, reached by its pins | its label (R-4.5) | `anchor=`, `rotate=` | A part with pins (R-4.4.1) |
| `npn`, `nmos`, `njfet`, `nigbt` | the part, reached by its pins | its label (R-4.5) | `anchor=`, `rotate=`, `tr circle` | A part with pins (R-4.4.1) |

A part with pins has its pins where R-4.4.1 says, from the point. `anchor=` puts one of them there instead, and of several the
last one wins. `rotate=` turns the node counter-clockwise about the point; it takes `0`, `90`, `180`, `270` and
the negatives of the last three, and of several, their sum. A mirror (`xscale=-1`, `yscale=-1`) is
`unsupported`, since core's `orientation` cannot draw one (#56). `tr circle`, with no value, draws the circle round a transistor; for the
whole picture or a path it is `unsupported`. A pin sits where CircuiTikZ puts its anchor at
its default size, so a wire drawn to `(name.anchor)` ends where the TeX draws it. The wires R-5.2 emits end at
core's own pins.

Grounds and parts with pins count against the components ceiling (R-2.5.3), and so does each terminal the graph
emits. Everything else is refused at the token that makes it so, with a message that lists the shapes, or the
values the option takes (#34):
- a node with no options, or one in a path placed with `at`: `unsupported`, at `node` or `\node`;
- a node name before the options, or on a ground: `unsupported`, at its `(`;
- any other option: another shape, a shape with a value or written twice, any other key. `unsupported`, at that
  option;
- an `anchor=` that is no pin, or a `rotate=` that is no such turn: `unsupported`, at its value;
- a `tr circle` with a value: `unsupported`, at the key and its value, as writing it alone or not at all changes both;
- text in a node that takes none: `unsupported`, at its first token;
- no braces: a `syntax` error where `{` was expected.

A node between an operation and its point (`-- node[ground]{} (1,0)`) is the `syntax` error it was,
where the point was expected.

**R-4.3.3** A named coordinate used before its definition, or never defined, is a `reference` error.
A name defined twice is a `reference` error at the second definition. Coordinates, nodes and parts share one
set of names, and `name=x` also defines `xstart` and `xend`, so `\coordinate (xend)` after it is a second
definition. `name=` and `n=` are one key, and a name is made only of what a coordinate name may hold: CircuiTikZ
reads a dot in one as the start of an anchor. A name is a handle for the TeX that follows it. It is never an ID
(R-5.3.3), nor a label.

An anchor that is no pin is `unsupported`, at the anchor, with a message that lists the points there are. That
covers the sides and corners of a node (`(A.north)`), its centre, its angles (`(A.30)`), the ends of its body
(`(A.left)`, `(A.bin)`), any anchor of a coordinate or of a `to[...]`, and a bare `(name)` of a part, which TikZ
cuts at the part's border. None of them is a terminal, so a wire there would connect to nothing. A name refused
or undefined where it is defined gives its own error alone, and a point it could not give adds none.

**R-4.3.4** `+(…)` and `++(…)` follow TikZ: both are relative to the last point that set the
reference, and the path goes to both. `++` moves the reference to the new point and `+` leaves it
where it was, so `(0,0) -- +(1,0) -- +(0,1)` draws (0,0) to (1,0) to (0,1). Each form has a fixture.

### 4.4 Components

**R-4.4.1** A component is `to[NAME]`, `to[NAME=label]`, or `to[NAME, key=value, …]`. Recognised
names map to schemd as follows. Before a row is implemented, the pull request MUST cite the
CircuiTikZ source (file and shape) that fixes which end of the path is which terminal. The row's
fixture pins it.

| CircuiTikZ names | schemd | Terminal at the path's start → end | Milestone |
| --- | --- | --- | --- |
| `R`, `resistor`, `american resistor` | `resistor` | `in` → `out` | M2 |
| `european resistor`; `R` and `resistor` under `[european resistors]` | `resistor [standard=iec]` | `in` → `out` | 0.3.0 (#43) |
| `variable american resistor`; `vR` and `variable resistor` | `resistor [type=variable]` | `in` → `out` | #51 |
| `variable european resistor`; `vR` and `variable resistor` under `[european resistors]` | `resistor [type=variable standard=iec]` | `in` → `out` | #51 |
| `C`, `capacitor` | `capacitor` | `in` → `out` | M2 |
| `vC`, `variable capacitor` | `capacitor [type=variable]` | `in` → `out` | #51 |
| `eC`, `ecapacitor`, `elko`, `cC`, `curved capacitor` | `capacitor [type=polarized]` | `in`, marked `+`, → `out` | #51 |
| `L`, `inductor`, `american inductor`, `cute inductor` | `inductor` | `in` → `out` | M2 |
| `european inductor`; `L` and `inductor` under `[european inductors]` | `inductor [standard=iec]` | `in` → `out` | #52 |
| `battery1` | `source [type=battery]` | `positive` → `negative` (see R-4.4.3) | M2 |
| `battery`, `battery2` | `source [type=battery]` | `positive` → `negative` (see R-4.4.3) | M3 |
| `american voltage source`, `vsourceAM` | `source [type=voltage-dc]` | as `V` | #54 |
| `american current source`, `isourceAM` | `source [type=current-dc]` | as `I` | #54 |
| `V`, `vsource`, `voltage source`, `european voltage source` | `source [type=voltage-dc]` | `positive` → `negative` (see R-4.4.3) | 0.3.0 (#47) |
| `sV`, `vsourcesin`, `sinusoidal voltage source` | `source [type=voltage-ac]` | `positive` → `negative` (see R-4.4.3) | 0.3.0 (#47) |
| `I`, `isource`, `current source`, `european current source` | `source [type=current-dc]` | `positive` → `negative` | 0.3.0 (#47) |
| `sI`, `isourcesin`, `sinusoidal current source` | `source [type=current-ac]` | `positive` → `negative` | 0.3.0 (#47) |
| `D`, `diode`, `empty diode`, `full diode` | `diode` | `anode` → `cathode` | M3 |
| `zD`, `leD` | `diode [type=zener]`, `diode [type=led]` | `anode` → `cathode` | M3 |
| `nos`, `normal open switch`, `ospst`, `opening switch`, `cspst`, `closing switch`, `switch`, `spst` | `switch [type=spst]` | `in` → `out` | M3 |
| `ncs`, `normal closed switch` | `switch [type=spst-closed]` | `in` → `out` | 0.2.0 (#42) |
| `push button`, `nopb`, `normally open push button` | `switch [type=pushbutton]` | `in` → `out` | 0.2.0 (#42) |
| `ncpb`, `normally closed push button` | `switch [type=pushbutton-nc]` | `in` → `out` | 0.2.0 (#42) |
| `lamp`, `bulb` | `load [type=lamp]` | `in` → `out` | 0.3.0 |
| `fuse` | `protection [type=fuse]` | `in` → `out` | 0.3.0 |
| `ammeter` | `meter [type=ammeter]` | `in` → `out` | 0.3.0 |
| `voltmeter` | `meter [type=voltmeter]` | `in` → `out` | 0.3.0 |
| `rmeter` with `t=A` or `t=V` | `meter [type=ammeter]` or `meter [type=voltmeter]` | `in` → `out` | 0.3.0 |
| `short` | a wire | — | M2 |
| `open` | nothing | — | 0.3.0 |
| `o` in a pole key (R-4.4.2), `node[ocirc]{}` at a point (R-4.3.2) | `testpoint` | `node`, at the point | 0.5.0 (#53) |
| `node[ground]{}` at a point (R-4.3.2) | `ground [style=earth label-pos=right]` | `in`, 0.84 units below the point (R-5.3.2) | M3 |
| `node[sground]{}`, `node[cground]{}` at a point (R-4.3.2) | `ground [style=signal label-pos=right]`, `ground [style=chassis label-pos=right]` | as `node[ground]{}` | 0.3.0 |
| `node[not port]{}` at a point (R-4.3.2) | `not` | `in` and `in 1` are `in1`, `out` is `out1`, 0.7 units left and right of the point | 0.5.0 (#53) |
| `node[and port]{}`, and the same with `or`, `nand`, `nor`, `xor` and `xnor`, at a point (R-4.3.2) | `and`, `or`, `nand`, `nor`, `xor`, `xnor` | `in 1` is `in1` and `in 2` is `in2`, 1.39 units left of the point and 0.28 above and below it; `out` is `out1`, 0.15 units right of it | 0.5.0 (#58) |
| `node[american NAME port]{}` for the seven above | as `node[NAME port]{}` | the same | 0.5.0 (#58) |
| `node[npn]{}` at a point (R-4.3.2) | `transistor [type=npn enclosure=none]` | `B` is `base`, 0.84 units left of the point; `C` is `collector` and `E` is `emitter`, 0.77 above and below it | 0.5.0 (#56) |
| `node[nmos]{}`, `node[njfet]{}` | `transistor [type=nmos enclosure=none]`, `[type=njfet enclosure=none]` | `G` is `gate`, 0.98 units left, and 0.27 below too on an njfet; `D` is `drain` and `S` is `source`, as above | 0.5.0 (#56) |
| `node[nigbt]{}` | `transistor [type=nigbt enclosure=none]` | `G` is `gate`, 0.84 units left; `C` is `drain` and `E` is `source`, core's names for them | 0.5.0 (#56) |

A row maps a CircuiTikZ shape to the schemd part with the same terminals, not to its exact glyph.
The European resistor and the European inductor are the exceptions, because core draws their glyphs: CircuiTikZ draws
`european resistor` as its `generic` rectangle and `american resistor` as the zigzag, whatever the
environment says, and `R` and `resistor` as the last of the environment's `european resistors` and
`american resistors` styles chose, American with neither (`tex/pgfcircbipoles.tex`, lines 110-114 and
880-882). Each IEC resistor says `standard=iec` on its own line and the fence is unchanged, so a mixed
drawing stays right. Inductors follow the same rule with their own styles: `european inductor` draws
the filled rectangle, `american inductor` and `cute inductor` their coils, and `L` and `inductor` the
last of `european inductors`, `american inductors` and `cute inductors`, cute with none
(`tex/pgfcircbipoles.tex`, lines 1403-1410 and 1865-1885; `circuitikz.sty`, line 360). Core draws the
filled rectangle as `standard=iec` from 1.9.0 on, and both coils as its one inductor. So the arrow `ospst` and `cspst` draw, towards opening or
towards closure, is not kept and gives no diagnostic. It shows how the switch is worked, not what it
connects (R-1.2), and core's `switch [type=spst]` draws none. `ncs` draws `nos`'s lever, pivoted at the
start of the path, resting on its contact; the push buttons are symmetric, so their terminals follow
the path like every other row's. `nopbc` and `ncpbo`, the same buttons drawn pressed, are `unsupported`:
either type would draw the opposite of what the TeX shows (#42). So are `oncs`, `cncs`, `onos` and `cnos`.

`vR` and `variable resistor` follow the resistor style as `R` does: the zigzag with an arrow, or under
`[european resistors]` the rectangle with one, and `variable american resistor` and `variable european
resistor` always draw their own (`tex/pgfcircbipoles.tex`, lines 885-889). `vC` draws two straight plates
with an arrow (shape vcapacitor). `eC` has its `+` at the start of the path (shape ecapacitor), and `cC` its
straight plate at the start and its curved one at the end (shape ccapacitor). Core draws both the `+` and the
straight plate at `in`, so a polarized capacitor starts at `in`, and `invert` moves the marked terminal to
the end ([#51](https://github.com/schemd/circuitikz/issues/51)). The oracle (R-6) cannot see this row
reversed, since both sides of it would be, so hand-written fixtures pin it.

`pC` and `polar capacitor` are `unsupported`: they curve the plate at the start, against `cC`, and
CircuiTikZ's manual deprecates them for it. So are `pR` and the other potentiometers, whose wiper is a third
terminal core's `potentiometer` has no port for, and the impedance forms `generic`, `ageneric`, `tgeneric`,
`xgeneric`, `sgeneric`, `singeneric`, `fullgeneric`, `tfullgeneric` and `cpe`, as core has no impedance:
`generic` draws the European resistor's rectangle, but nothing says it is a resistor. CircuiTikZ has no
`rheostat`, so nothing maps to core's. `vR` and `vC` have a `wiper` anchor too, at the tail of their arrow.
`(P.wiper)` is `unsupported` (R-4.3.3), and MUST stay refused until core has a port for it.

CircuiTikZ anchors `ground` at the top of its stem, `north` at the origin, and draws the stem and
three bars below the point (`tex/pgfcircmonopoles.tex`, shape ground). Core's `earth` style draws the
same three bars; its default, `signal`, is a triangle. Every ground shape hangs from that same anchor
(lines 62-83), so `sground`, the triangle, is core's `signal` and `cground`, the rake, its `chassis`,
both placed as `ground` is. `rground` (one bar), `tground`, `nground`, `pground` and `eground` draw
symbols core has none of, and are `unsupported` (R-4.3.2).

`open` draws nothing between its two points (`tex/pgfcircbipoles.tex`, shape open), so it adds no part
and no wire, and the parts on either side stay apart; eXeLearning's AI prompt lists it. A label or
`invert` on it is `unsupported`, as on `short`, since nothing would show it; a voltage measurement is separate (R-4.5.5). Like `short`, it does not count against the components ceiling (R-2.5.3). A wire
that leads only to an `open` ends unconnected and is refused (R-5.1.6), unless an open circle there makes it
a terminal, as in `to[open, o-o]`.

An open circle marks where a circuit is connected from outside, and core's `testpoint` is its one-terminal part,
a circle with a dot in it (`tex/pgfcircpath.tex`, lines 351-363; shape ocirc). There is one for each point, however
many poles and nodes draw a circle there. The other poles, `d` and the squares, are `unsupported`.

`not port` is a triangle with a circle at its output (`tex/pgfcirctripoles.tex`, lines 798-832), as core draws
`not`. `in 1` is another name of its anchor `in`. Each part with pins is a row of the same table with its fixtures, never grammar.

The gates of two inputs have the same pins in the six shapes, read with `\pgfpointanchor`: `in 1` at
(-1.386, 0.28), `in 2` at (-1.386, -0.28) and `out` at (0.154, 0), rounded to hundredths. Their point is near the
output, and not in the middle of the drawing, as that of `not port` is. Core draws `in1` above `in2` too, so no
turn needs a mirror. `american NAME port` always draws the shape that `NAME port` has with no style, and every other
style of the environment is `unsupported`, so the two are one row. Other shapes (`european`, `ieeestd`, `schmitt`,
`buffer`) and `number inputs=` are `unsupported`.

The transistors (`tex/pgfcirctripoles.tex`, shapes npn, nmos, njfet and nigbt) are those whose upper pin is the upper
one in core too. `pnp`, `pmos`, `pjfet`, `pigbt` and `op amp` are the other way up, and a turn cannot change that, so they
are `unsupported` until core can mirror a part (schemd/core#55).

Every transistor has the same twelve names for its pins, as in CircuiTikZ (lines 3878-3985): `B`, `base`, `G` and `gate` are
one, `C`, `collector`, `D` and `drain` another, and `E`, `emitter`, `S` and `source` the third. So `(Q.G)` on an `npn` is its
base, and the document has core's name for the pin. The other anchors, such as `bulk` and `nobase`, are `unsupported`.

CircuiTikZ draws a circle round a transistor only with `tr circle` (line 3444), and core always does unless it has
`enclosure=none`. The document has that option on every transistor without `tr circle`.

`lamp`, `bulb`, `fuse`, `ammeter` and `voltmeter` draw symmetric shapes (`tex/pgfcircbipoles.tex`, shapes
ammeter, voltmeter, fuse, lamp and bulb), so their terminals follow the path like a resistor's. Core draws
`bulb` as its lamp, and a meter's letter upright and without CircuiTikZ's diagonal arrow, which changes no
terminal. Designators follow IEC 81346-2: `E` for a lamp, `F` for a fuse, `P` for a meter. `afuse` marks
one end, which core's fuse cannot, and stays `unsupported`, as do `ohmmeter` and the instruments core
does not draw. `rmeter` is CircuiTikZ's generic round meter, symmetric, drawing upright the text `t` sets
(`tex/pgfcirc.defines.tex`); eXeLearning's AI prompt writes ammeters and voltmeters as `rmeter, t=A` and
`rmeter, t=V`. Only those two texts name a meter core draws, so `rmeter` with any other `t`, or none, is
`unsupported`, and so is `t` on any other part. `rmeterwa`, the same meter with an arrow, stays out.

The European sources draw symmetric shapes (`tex/pgfcircbipoles.tex`, shapes vsource, vsourcesin,
isource and isourcesin; names at lines 3939-3947, 3974-3978, 4047-4053 and 4069-4072), so which end is
`positive` is an import convention, settled in [#47](https://github.com/schemd/circuitikz/issues/47) and
given in R-4.4.3. Designators are `V` and `I`.
American sources use the same table. CircuiTikZ 1.8.7 (be9cedb), `tex/pgfcircbipoles.tex`,
vsourceAM (lines 2369–2388) and isourceAM (3457–3483), draws the positive sign at the end
under old and RP and the current arrow towards the end in every mode, before inversion.
The explicit family wins. Only `voltage dir` affects this table. Global voltage and current styles,
controlled sources, other DC aliases, noise sources and `vsourceEU`/`isourceEU` remain unsupported.

Every other name, including the other transistors and op-amps, is `unsupported`.

**R-4.4.2** Keys inside `to[...]`:

| Key | Treatment |
| --- | --- |
| `NAME=text` (except sources), `l=text` | The label, with default placement (R-5.3.2) |
| `l^=text`, `a^=text` | The label, placed on the counter-clockwise side of the `\draw` segment via `label-pos` (R-5.3.2) |
| `l_=text`, `a=text`, `a_=text` | The label, placed on the clockwise side of the `\draw` segment via `label-pos` (R-5.3.2) |
| `v`, `i` and source values | Independent references (R-4.5.5) |
| `invert` | Swaps the terminals; pinned by a fixture for every name of every polar kind. CircuiTikZ mirrors the symbol (`tex/pgfcircpath.tex`, lines 214-216) and core turns it round, so what is drawn on one side of the path, such as the arrow of `vR` and `vC`, can change side. The connections are the same |
| `t=A`, `t=V` | On `rmeter` only: the meter type (R-4.4.1); `unsupported` anywhere else, or a second time |
| `name=text`, `n=text` | Names the part and the two points of its path (R-4.3.1), once |
| `-*`, `*-`, `*-*`, `-o`, `o-`, `o-o`, `*-o`, `o-*` | At each end, `*` is the dot of `node[circ]{}` and `o` the terminal of `node[ocirc]{}` (R-4.3.2). Each key sets both ends, so the last one wins, and `invert` leaves them where they are |
| `mirror`, `color=`, `line width=`, `thick`, `thin`, `dashed` | Presentation: a warning |
| `v`, `v_`, `v^`, `v<`, `v>`, `i`, `i_`, `i^`, `i<`, `i>`, `f` and any other key | `unsupported` |

**R-4.4.3** `battery1` draws its long, positive plate at the **start** of its segment unless
CircuiTikZ's `fixbatteries` flag is set, which moves it to the end (circuitikz `tex/pgfcircbipoles.tex`,
shape "Battery 1"). `battery`, two cells, and `battery2`, whose short negative plate is thick, draw
theirs on the same side under the same flag (shapes "Battery" and "Battery 2"), so all three convert
alike. Inside the environment, the environment option `voltage dir` is what sets it
(`tex/pgfcirc.defines.tex`): `RP` and `EF` set it, `old` and `noold` clear it, and of several the
last one wins. The value is read as TeX reads it, comments included (R-4.1.3), and must be one of those
four words: any other value is `unsupported`, `{RP}` and `RP=EF` too, which CircuiTikZ reads as `RP`.
So is `voltage dir` on a `\draw` or in a `to[...]`.
The package options `RPvoltages` and `EFvoltages` set the flag in the preamble, which the converter
never sees (R-4.1.1). `invert` swaps the plate again. Each choice has a `battery1` fixture, `battery`
and `battery2` one or more each, and the tests pin every choice for all three, with and without
`invert`.

CircuiTikZ's other flag, `oldvoltagedirection`, is set by `old` and `RP` and cleared by `noold` and
`EF` (`tex/pgfcirc.defines.tex`, lines 936-945), and neither flag is set by default. It does not move
the battery's plate, but it reverses what the forward voltage arrow of a source means. For the
symmetric European voltage sources, whose arrow shows only with a label, #47 settled the terminal at
the start of the path from both flags: `V`, `sV` and their aliases are `positive` at the start by
default and under `noold` and `EF`, and `negative` under `old` and `RP`. `I`, `sI` and their aliases are
`positive` at the start under every choice: their reference direction is start → end, and core's
current arrow points at `negative`. So, at the start of the path, before `invert`:

| Environment | `V`, `sV` | `I`, `sI` | batteries |
| --- | --- | --- | --- |
| none, or `voltage dir=noold` | `positive` | `positive` | `positive` |
| `voltage dir=old` | `negative` | `positive` | `positive` |
| `voltage dir=RP` | `negative` | `positive` | `negative` |
| `voltage dir=EF` | `positive` | `positive` | `negative` |

A label never changes these terminals. Each row has a fixture with every kind of source in one ring,
and one more inverts every source name.

The converter keeps the semantic ports and never swaps terminals to make a drawing match: R-6 checks
connectivity, and the drawing is core's (#2 §3).

**R-4.4.4** A component on a segment that is neither horizontal nor vertical is a `geometry` error
that gives both endpoints. A component on a zero-length segment is a `geometry` error. A component
whose segment is too short for the schemd part, at the scale in R-5.3.1, is a `geometry` error that
gives the shortest length that fits.

**R-4.4.5** Option lists (#2 §8):
- A second kind or a second label in one list (`to[R, C]`, `to[R=1, l=2]`) is a `syntax` error at
  the second key. There is no precedence rule.
- `invert` written more than once is the same as written once. CircuiTikZ's key sets a flag; it
  does not toggle.
- Empty entries (`[]`, `[R,]`, `[,thick]`) are ignored, as pgfkeys ignores them.

### 4.5 Labels and references

**R-4.5.1** A label is transcribed and never embellished: `R=100` labels the part `100`, not
`100 Ω`.

**R-4.5.2** `$…$` content converts to schemd's math-label subset (`@schemd/core` 1.5.0). That covers subscripts and
superscripts with or without braces, all 96 built-in math commands of `@schemd/core` 1.5.0 (the 49 Greek
letters including `\varsigma` and uppercase Greek excluding unassigned `U+03A2`, plus `\varepsilon`, `\varphi`,
`\ohm`, `\cdot`, `\times`, `\div`, `\pm`, `\mp`, `\sqrt`, `\infty`, `\circ`, `\degree`, `\le`, `\leq`, `\ge`,
`\geq`, `\ne`, `\neq`, `\approx`, `\propto`, `\equiv`, `\sim`, `\langle`, `\rangle`, `\oplus`, `\otimes`,
`\dagger`, `\angle`, `\parallel`, `\perp`, `\partial`, `\nabla`, `\sum`, `\int`, `\prod`, `\neg`, `\land`, `\lor`,
`\hbar`, `\ell`, `\to`, `\rightarrow`, `\leftarrow`, `\leftrightarrow`, `\Rightarrow`, `\dots`, `\ldots`), and
`\,`, `\;`, `\:`, `\ `. `\surd` rewrites to `\sqrt` (core 1.5.0 renders `\sqrt` as `√` and prints `\surd`
literally). `\mathrm` is dropped and its argument kept, since schemd draws every letter
upright. `\ensuremath{…}` reads its argument as math, in a text label or in math. Both are written
by eXeLearning's label normalizer (`exelearning/exelearning#2908`). A `\mathrm` with no argument and an `\ensuremath` with no braced
argument are `syntax` errors at the command. Any other control sequence in a label is an `unsupported` error
naming it. The converter never passes through a sequence that schemd would print literally.

**R-4.5.3** Text-mode labels may contain letters, digits, spaces, `. , - + / ( ) : '`, and the
Unicode math symbols `° × ÷ ± ∓ · ≤ ≥ ≠ ≈ ∞ √ ∝ ∠ → ← ↔ ⇒`. Any other
character, `{`/`}` grouping included, is an `unsupported` error naming the character.

**R-4.5.4** A part with no label is emitted with no label, so only its designator is drawn (#2 §2).
`@schemd/core` has accepted such a declaration since 1.2.0
([schemd/core#9](https://github.com/schemd/core/pull/9)), and the peer range is `^1.12.0`. A junction
is also emitted without a label.

**R-4.5.5** (#59) On a two-terminal part, allow one ordinary label and one non-empty
value per quantity, each using R-4.5.1–3. `V=`, `sV=`, batteries and aliases supply `v=`,
`I=`, `sI=` and aliases supply `i=`. Duplicate quantities are syntax errors at the second key.
Core accepts up to 256 UTF-16 code units per reference label after transcription. Hide the
text of source shorthand under `labels=id` and `labels=none`. Keep the mark itself, and keep
explicit `v` and `i` measurements in every label mode.
The part must precede a reference. A side (`^` counter-clockwise, `_` clockwise) and then a
direction (`>` forward, `<` backward) are optional. Only `i` also takes direction before side.
Reject other suffixes and `f`. Allow `open,v=` between distinct identifiable terminals and
`short,i=` along a unique connection. Refuse ambiguous targets, including a short with an alternate wire path
in the original circuit. Never create a terminal for a mark.

Use the order of keys in `pgfcircvoltage.tex` (25–89) and `pgfcirccurrent.tex` (25–116).
Voltage defaults forward above voltage sources (including batteries), otherwise backward below
in old and RP, forward below elsewhere. On current sources it defaults forward under RP,
backward under old, and opposite the current otherwise. Current defaults forward above.
On voltage sources outside old and RP it defaults opposite the voltage, below for a backward
voltage. Explicit modifiers override those defaults. Inversion changes the ports alone.
See `tests/renders/references.tex` for the pinned comparisons.

---

## 5. Conversion semantics

### 5.1 The circuit graph

**R-5.1.1** The converter builds a graph:
- **vertices** are the distinct points of all paths, after coordinates are resolved exactly;
- **edges** are path segments, each either a **wire** (`--`, `|-`/`-|` legs, `to[short]`) or a
  **component** (`to[NAME]`, or a node with pins).

A component's two terminals are its two endpoints, and those of a node with pins are its pins, however many it has. A ground (R-4.3.2)
is a component with one terminal, `in`, at its point, and no edge of its own. So is an external terminal, whose
`node` is its point. A dot is none: it is a mark on its point.

**R-5.1.2** Two points are the same vertex exactly when their resolved integer coordinates are
equal. There is no tolerance.

**R-5.1.3** **Nets** are the connected components of the graph's wire edges. Every component
terminal lies on exactly one net. A terminal that nothing reaches is a net of its own, on both sides
of the oracle (R-6.2), so an open terminal is compared and never dropped (#2 §1).

**R-5.1.4** A **junction** is emitted at each vertex where three or more edge ends meet. A vertex
with two edge ends is a corner, or two components meeting directly, and emits nothing. schemd's
router draws its bends. A ground counts as one edge end at its point: where two components meet, a
ground makes a junction, and at the end of a wire it is what the wire reaches. Grounds on different
nets stay on different nets; nothing joins two grounds but the path between them. At a point with an external
terminal no junction is emitted: what would meet at the junction meets at its `node`. The terminal counts as one
edge end there, as a ground does.

A **dot** (`node[circ]{}`, or `*` in a pole key) says that the wires through its point meet there. So a dot is an
endpoint of every wire it lies on: the two halves join, and with whatever else ends there they make the junction.
A dot that lies on no other end, or where fewer than three ends meet, joins nothing. schemd draws no junction
there, and the dot is a presentation warning (R-5.4.1).

**R-5.1.5** Wire edges that form a cycle add no connectivity. A spanning forest is kept, and the
edge declared last on each cycle is dropped. Connectivity is unchanged, so this gives no diagnostic,
and a test pins it.

**R-5.1.6** A net of wires that reaches no component terminal is an `unsupported` error ("a wire
connected to nothing"), reported once, at the first wire drawn in it. A junction does not anchor
such a net: wires and junctions alone have no terminal for the oracle to compare (R-6.2), and schemd
would draw only their dots. A circuit with no component at all is `unsupported` too. So is a wire
chain that ends at a vertex with a single edge end, a stub hanging off a terminal, because a schemd
connection runs from terminal to terminal and the stub would vanish. Dead ends are found on the
graph before R-5.1.5 drops any cycle edge, so a dropped edge never creates one (#2 §6).

**R-5.1.7** Two segments that overlap along their length, rather than meeting at a vertex, are a
`geometry` error. CircuiTikZ draws them on top of each other, and the intended connectivity is
ambiguous.

**R-5.1.8** A segment endpoint that lies inside another segment, and is not one of its vertices, is a
`geometry` error. CircuiTikZ draws a T there, but R-5.1.2 joins only equal points, so the converter
would otherwise leave the part unconnected. The message tells the author to split the segment at that
point, which makes a real vertex and, by R-5.1.4, a junction. The converter never splits it itself,
because that would create a connection from geometry (#2 §5). A dot at the point is the author's own word that
the wires join, so with one there is no error, and two wires that cross at a dot join too (R-5.1.4). A dot
splits no component: a point inside one is an error with or without it. A pin counts as an endpoint, and the
error is at the first reference to its point, be it in a path, in a `\coordinate` or where a `\node` is put, or at
its node when there is none.

A node with pins is a segment along the line of each pin, from the pin to the far side of its body. CircuiTikZ
draws a T where something ends on one, and a third input drawn by hand ends at the body between the other two, so
without this a part that ends there would be left unconnected with no message. The gates share the largest of their
bodies, that of `and port`. Before the body, between the lines of its inputs, there is nothing to end on.

On a transistor two lines are in the way, and nothing else: that of its control pin, as far as the line of the other two, and all
of the line between its collector and its emitter, or its drain and its source. Its bar or its channel, and the arms from there to
the second line, are not. A part that ends on one of those, off the two lines, is joined to nothing, as in the TeX, and there is no
message. On an `njfet` the first line is level with its source, so that is so of the middle of its channel too.

### 5.2 Connections

**R-5.2.1** After corners are contracted (R-5.1.4), every remaining edge between two of {component
terminal, junction} becomes one schemd connection.

**R-5.2.2** A connection runs in the direction the pen first travelled along it: from the end the
TeX path reached first to the end it reached second. Two components that meet directly connect in
path order. A connection to a ground ends at its `in`, whichever way the pen went, because the
ground hangs from its point; between two grounds it follows the pen.

**R-5.2.3** Every connection is `[ortho]`.

### 5.3 Emission

**R-5.3.1** **Scale.** One TikZ unit is 100 schemd units. The y-axis is flipped: TikZ's y grows
upward and schemd's grows downward. The drawing is translated so that its leftmost point is at
x = 80 and its topmost at y = 80. The fence states no size: its bounds are `'auto'`, and
`@schemd/core` measures the sheet from the drawing, labels included. These constants live in one
module. Changing them is a contract change.

**R-5.3.2** **Placement.** A component sits at its segment's midpoint, oriented along the segment
from its start terminal to its end terminal. When labelled with `l^=` or `a^=`, it emits `label-pos`
on the counter-clockwise side of the raw `\draw` travel direction (`top`, `right`, `bottom`, `left`
for `right`, `down`, `left`, `up` respectively); when labelled with `l_=`, `a=`, or `a_=`, it emits
`label-pos` on the clockwise side (`bottom`, `left`, `top`, `right`), independent of `invert` or
`voltage dir`. A node with pins is placed the same way between the side of its inputs and its output, so a turn is an
`orientation`: none for `rotate=0`, `up` for `90`, `left` for `180` and `down` for `270`. Core draws every gate 96 units
long, and CircuiTikZ draws `not port` 140 and the others 154, so their wires are longer by the difference. Its two inputs are
8 units from its axis, and CircuiTikZ's 28, which decides the side of a voltage measured from one (R-5.3.7). A transistor
is 84 units long in core. Its control pin is 24 units inside CircuiTikZ's, which leaves room for a part straight out from the base, a
junction or an external terminal right there, and its last two pins are 22 from its axis where CircuiTikZ has 77. A junction and an external terminal sit at
their vertex. A ground hangs below its
point, as CircuiTikZ draws it. Its offsets are fixed: its `in` is 84 schemd units (0.84 TikZ units)
straight below the point and its centre 126 below (#34). Its `in` is joined to the point's net by an
orthogonal connection (R-5.2.3), which core routes. From an unobstructed junction that is a straight
lead 84 units long, but the point is not always an emitted junction, so the router may shorten or bend
the wire: `\draw (0,0) node[ground]{} -- (2,0) node[ground]{};` joins the two grounds by a wire that
rises 12 units from each. It is declared `[style=earth label-pos=right]`, or `[style=signal
label-pos=right]` and `[style=chassis label-pos=right]` for `sground` and `cground`, which puts its designator
right of its `in`. The converter never
moves a ground: one that lands on another part is core's refusal, a `geometry` error at its `node`
(R-6.5).

A part beside a transistor needs more room in core than in the TeX. The shortest part (R-4.4.4) fits straight out from any of its
three pins, and to both sides of the last two. To the sides of the control pin, it is beside core's drawing, and its wire has to get
past. These are the lengths, in TikZ units, that fit at every turn and wherever the circuit falls on core's 12-unit grid:

| From the control pin | A source, a battery or an LED | Any other part |
| --- | ---: | ---: |
| of `npn`, `nmos` or `nigbt`, to either side | 1.60 | 1.10 |
| of `njfet`, towards its drain | 2.14 | 1.64 |
| of `njfet`, towards its source | 1.06 | 0.84 |

An `njfet` needs the most because CircuiTikZ has its gate 27 units nearer to its source, and core in the middle. With a part to each
side of the pin, each needs up to 1.28 where the table says less, as any two parts in line do when a third meets the point between them. So
a divider of two equal resistors needs 1.28 each at a base, and 1.38 at the gate of an `njfet`. A label can add to any of these.

Core draws the last two pins of `npn` and `nigbt` 24 units to the right of CircuiTikZ's, and those of `nmos` and `njfet` 10. So a part
from one to the other has to be away from the line between them: 0.70 units are enough for any part on the first two, and 0.56 on the
others. A resistor, a capacitor or an inductor needs 0.16 less, and a part that nothing joins to the transistor 0.12 less. With less room,
any of these is the `geometry` error of R-6.5.

**R-5.3.3** **IDs.** These are assigned in order of first appearance in the TeX. The prefix is per
kind: `R`, `C`, `L`, `B` (battery), `D`, `S` (switch), `E` (lamp), `F` (fuse), `P` (meter), `G`
(ground), `U` (gate), `Q` (transistor), `X` (external terminal) and `J` (junction); `E`, `F`, `P` and `X` follow IEC 81346-2.
Each prefix counts from 1. A name in the TeX is never an ID (R-4.3.3). An ID never depends on anything later in the file.

**R-5.3.4** **Numbers.** Every emitted coordinate is an integer. Positions are exact, because
R-4.3.1 parses to schemd units. A component's midpoint is `Math.floor((a + b) / 2)` of its two
integer endpoints on each axis, after the y flip. That is the one place a half unit can arise, and a
test pins the direction it goes.

**R-5.3.5** **Colours.** These are fixed per kind: resistor `#amber`, capacitor `#cyan`, inductor
`#purple`, battery `#blue`, diode `#rose`, switch `#emerald`, lamp (`load`) `#amber`, fuse
(`protection`) `#rose`, meter `#slate`, gate `#blue`, transistor `#rose`, ground, external terminal and junction `#slate`. A
connection takes the colour of the part it starts from.

**R-5.3.6** **Layout of the document.** Components appear in order of first appearance, then
junctions in ID order, then one blank line, then connections in the order R-5.2.2 produces them. The document ends in
exactly one `\n`, and there is no trailing whitespace on any line.

**R-5.3.7** Append references in path and key order in a separate block, mapping each line to
its option. Core points voltage at its first (positive) terminal. A forward CircuiTikZ voltage has
positive at the start except in old and RP. Batteries use the plate convention instead
(`pgfcircvoltage.tex` lines 411–431, [#59](https://github.com/schemd/circuitikz/issues/59#issuecomment-8264687638)).
For a forward battery voltage, positive is at the start except in RP and EF. Inversion
moves the plate alone. Current points from first to second. Side follows R-5.3.2 for
parts and the longer axis between the emitted terminals for opens. Core chooses the side
on a routed wire. Preserve the current lead where possible. Core chooses the exact spacing and route.
References do not participate in R-6 connectivity.

### 5.4 Presentation-only keys

**R-5.4.1** The keys listed as presentation in R-4.1.2 and R-4.4.2 change only how CircuiTikZ
draws, never what connects to what. The converter ignores them and emits a `warning` for each one,
saying it was ignored and that schemd draws its own style. So does a dot that joins nothing (R-5.1.4), once for
each key or node that draws one. No other construct can produce a warning.

**R-5.4.2** With `strict: true`, every such warning is an `error` instead, and the list is otherwise the same: the
graph is built and core is asked as without it, so a warning hides no other problem (R-3.4).

**R-5.4.3** The list grows only by a pull request to this file, and each addition says why the key
cannot change topology.

---

## 6. Correctness oracle

**R-6.1** **Intended connectivity** is computed from the circuit graph (R-5.1) alone, before any
schemd text exists. It uses the same canonical form as `connectivityOf`.

**R-6.2** **Emitted connectivity** is `connectivityOf(buildNetlist(compileSchematic(source, fence).document))`.
`buildNetlist` builds nets only from connections, so `connectivityOf` completes them from each node's
port inventory: every port of a non-junction part that is on no net becomes a net of its own (R-5.1.3).
This changes the M0 behaviour of an exported function and needs a `Changed` entry (#2 §1).

**R-6.3** Before returning an `ok` result, the converter compiles the document with
`compileSchematic`, once (passing `render: false` so `@schemd/core` 1.8.0+ skips SVG markup
serialization while still running full parsing, placement, geometry validation, and routing), and compares the two connectivities with
`connectivityDifference`. Core
refuses a document by throwing a `SchematicSyntaxError`. Any refusal that R-6.5 does not translate,
any other throw and any difference turns the result into a single `internal` error. Its message
carries the difference, or what core threw as it prints (`SchematicSyntaxError: Line N: …`, where
the line counts the schemd document), and asks the reader to report it with the input. It points at
the `\begin{circuitikz}` line.

**R-6.4** An `internal` diagnostic is always a bug. Each one found becomes a fixture before it is
fixed.

**R-6.5** **`@schemd/core` is the judge of whether a circuit has room** (#21). The graph accepts a
circuit by its topology. Core may still refuse the document, because schemd draws parts larger than
CircuiTikZ does at R-5.3.1's scale: two parts close together overlap, or a wire has no room to leave
a terminal. That is the author's to fix, so it is a `geometry` error at the TeX, not an `internal`
one. A sheet also has a largest size, which the labels of a drawing count towards. The six size and routing refusals are listed below.

| Core says | Diagnostic |
| --- | --- |
| `X overlaps Y by N unit(s) horizontally\|vertically` | drawn over Y, by N/100 TikZ units in that direction |
| `X.p sits against Y: the wire leaving it would run straight through Y` | no room to route the wires around X and Y |
| `X.p sits against Y.q, which nothing is wired to` | the same |
| `No orthogonal route from X.p to Y.q clears every component and earlier trace` | the same |
| `X.p and Y.q sit too close to route apart as separate nets` | the same |
| `The drawing spans WxH, which is more than the … units a sheet may measure on a side` | `limit`, at `\begin{circuitikz}`: the sheet size, 10485.76 TikZ units, which the circuit and its labels must fit in |

For references, core detects competing or overlapping annotations, coincident terminals and a side parallel to
the routed mark. These are `unsupported` at the offending key (R-5.3.7).

The first five are `geometry` errors at the first thing core names, except that a ground comes first
whenever core names one beside something else: a ground is never moved, so the error is at it (#34).
A part is addressed at its `to[...]`, a node at its `node` or `\node`, a terminal at the key or node that
draws it and a junction at its coordinate, and the other one is named by its line and column, never by its schemd ID (R-7.1.2). Presentation warnings stay beside the error (R-3.4). Core throws the
first refusal it finds, so the converter reports one.

Core throws a refusal as a `SchematicSyntaxError`, whose message is the sentence, behind `Line N: `
when the error has a line. Only an error of that class, thrown while `compileSchematic` compiles the
document, is read as a refusal, and one of the six wordings must begin its sentence. Whatever is
thrown once the document has compiled is `internal` (R-6.3).

A label is drawn at any length, because the sheet is measured from the drawing. Two things follow.
The graph's canvas ceiling bounds the coordinates (10484.16 TikZ units across or down), and a part at
each end of such a drawing reaches further out with its label, which is the sixth row. A label of
well over a hundred letters can lie across the way of a wire, which core words as the fourth row; the
message for those rows therefore also says to shorten a long label.

A wording alone is not enough, because a bug in the emitter can make core say the same words. Each
is translated only when:
- every part or junction it names is one the circuit declares;
- for an overlap, the TeX draws the two less than 0.84 units apart on both axes, measured between
  the midpoint of a part and the point of a junction. Two things further apart than the shortest
  part is long (R-4.4.4) do not overlap unless one was emitted in the wrong place. Core draws a gate 0.96
  units long, so with one gate the distance is 0.90, and with two it is 0.96.

The sixth wording names no part, so it has neither condition.

Everything else stays `internal`: any other refusal of core's, router and crossing limits
included, a wording above that fails its condition, and whatever core says of a fence that states a
size, which the emitter never writes. Each wording and each condition has a
mutant (R-8.2.3) and a test from both sides: a TeX circuit that reaches it, and a corrupted emission
that must not pass for one.

---

## 7. Diagnostics

### 7.1 House style

**R-7.1.1** Every diagnostic has a `code`, a `severity`, a one-sentence `message`, and a `line`,
`column` and `endColumn` that underline the exact construct: the key, the name, the coordinate.
Never the whole statement when a narrower span exists.

**R-7.1.2** A message says **how to fix the TeX**, not only what is wrong with it. It:
- names the construct as the author typed it;
- says what the converter accepts instead, or that it cannot be converted;
- gives a value that works when one exists ("use `(2,0)` or `(2,1)`; components must be horizontal
  or vertical");
- never mentions converter internals.

**R-7.1.3** Each distinct message has at least one test that asserts the **full message and span**,
not a substring.

**R-7.1.4** Messages are built in one module, one function per message. No message text is
written inline in the parser or emitter.

### 7.2 Conformance corpus

**R-7.2.1** `tests/fixtures/conformance/<case>/` holds `input.tex`, the byte-exact
`expected.schemd`, and `meta.json` with the case's fence, origin, note and intended connectivity.
`tests/conformance.test.ts` checks that every expected document is accepted by `@schemd/core`
without a diagnostic, routes on its first pass (`routing.attempts === 0`), and has the declared
connectivity.

**R-7.2.2** From M2 on, the suite also asserts that `convertCircuitikz(input)` is `ok`, emits
`expected.schemd` byte for byte, and emits the fence in `meta.json`.

**R-7.2.3** `tests/fixtures/rejections/<case>/` holds `input.tex` and `expected.json`, which lists
the exact diagnostics. Every diagnostic message has at least one rejection case.

**R-7.2.4** Every component row in R-4.4.1, every coordinate form in R-4.3.1, and every operation in
R-4.3.2 has at least one conformance case.

**R-7.2.5** A fixture's `expected.schemd` is written by hand, or by the converter and then read
line by line. A pull request that regenerates fixtures in bulk says so, and explains each change.

---

## 8. Quality gates

Every gate runs in CI on every pull request. A red gate blocks the merge.

### 8.1 Coverage

**R-8.1.1** **100%** statements, branches, functions and lines over `src`, enforced by
`vitest.config.ts` thresholds.

**R-8.1.2** No coverage-ignore comments of any kind. *Enforced by `tests/source-policy.test.ts`.*
If a line cannot be reached by any input, delete it.

**R-8.1.3** Coverage is a floor. A test that executes a line without asserting what it does
protects nothing, and review rejects it.

**R-8.1.4** No skipped, focused, deferred or expected-to-fail tests. *Enforced.*

### 8.2 Mutation

**R-8.2.1** `scripts/mutation.mjs` lists named mutants. Each one is a substitution that breaks one
stated property, together with the suites that must fail. A surviving mutant fails CI. The suites
pass before any mutant is applied. As many mutants run at once as the machine has processors, each in
a copy of the repository with a module cache of its own, and the results come in the order of the list.
A mutant is killed when any of its tests fails. A run that outlives its time limit, or in which the
first error of every failing test is a lack of time, in its body, a `beforeEach` or an `afterEach`, is a
timeout: once the other runs have ended the mutant is tried again alone, with a longer limit, and a
second timeout counts as killed and is reported as one. A test that sets no limit has a ninth of its
run's, and a hook two ninths. A run in which a file fails to load, a hook of a whole file fails, no test
runs, vitest writes no report, or vitest fails while every test passes proves nothing and stops the
gate, and a run with no report says how vitest ended: its exit code, why it could not start, or a
signal. A test that is skipped or still to write has not run. With `--shard=PART/PARTS` the script tries
one part of the list and still checks the whole of it, and CI runs the parts in jobs of their own, which
`Verify` requires. The parts take turns through the list, and any other argument is refused.
*`tests/mutation-run.test.mjs`, `tests/mutation-inconclusive.test.mjs` and `tests/mutation-limits.test.mjs`
check these rules, `tests/mutation-parallel.test.mjs` how the mutants are shared out, and
`tests/mutation-shard.test.mjs` that the parts, and the jobs of CI, leave none out.*

**R-8.2.2** Every module in `src` has at least one mutant, except logic-free modules listed in
`EXEMPT`. *Enforced by the script.*

**R-8.2.3** Every load-bearing rule of this document has a mutant before its milestone closes. That
includes junction degree, pen direction, polarity and `invert`, the y flip, ID order, error recovery,
each resource limit, and the oracle's comparison.

### 8.3 Fuzz contract

From M1 on, `scripts/fuzz.mjs` runs in CI.

**R-8.3.1** It generates seeded random inputs: random characters, random token sequences from the
supported grammar, and mutations of the corpus inputs. The seed is printed.

**R-8.3.2** For every input it asserts:
- the call returns, within R-2.5.2's bound;
- the result has the declared shape;
- every diagnostic's span lies inside the input;
- two calls give identical results;
- an `ok` result satisfies R-3.3.

**R-8.3.3** CI runs at least 20,000 inputs. A failure writes `fuzz-failure-<seed>.json` with the
minimal input. That input becomes a fixture in the pull request that fixes it.

**R-8.3.4** Fixed pathological inputs run in the ordinary suite under a time limit: 100,000 `(`;
100,000 nested `{`; a 1 MB comment; a 1 MB label; 10,000 statements; an unterminated environment;
the most broken statements the limits allow, followed by braces up to the source limit (#38).

### 8.4 Properties

From M2 on, property tests assert:

**R-8.4.1** Translating every coordinate in the TeX by the same integer offset gives the same output.

**R-8.4.2** Reordering independent `\draw` statements gives the same intended connectivity.

**R-8.4.3** Reversing a wire path (`(a) -- (b) -- (c)` into `(c) -- (b) -- (a)`) gives the same
connectivity.

**R-8.4.4** For each polar kind, `invert` swaps exactly that part's two terminals in the
connectivity.

### 8.5 Size

**R-8.5.1** `bun run size` gates the gzip and brotli-11 size of the full public entry, with
`@schemd/core` external.

**R-8.5.2** A budget is raised only in the pull request whose code needs the bytes, with a comment
in `scripts/check-bundle-size.mjs` saying what was added and how many bytes it measured.

**R-8.5.3** The 0.1.0 release fits in **12 KiB gzip**.

**R-8.5.4** The milestone budgets, each raised by the pull request that needs it (#2 §9):

| Milestone | gzip | brotli-11 |
| --- | --- | --- |
| M1 | 5 KiB | 5 KiB |
| M2 | 9 KiB | 9 KiB |
| M3 | 10 KiB | 9 KiB |
| M4 (0.1.0) | 10.5 KiB | 9.5 KiB |
| 0.3.0 (#43) | 11 KiB | 10 KiB |
| 0.3.0 (#47) | 11.5 KiB | 10.5 KiB |
| 0.5.0 (#53) | 13.5 KiB | 12 KiB |
| 0.5.0 (#54, #59) | 15 KiB | 13.5 KiB |
| 0.5.0 (#56) | 15.5 KiB | 14 KiB |

### 8.6 Packaging and runtime

**R-8.6.1** `tests/packaging.test.ts` holds. Every `src` module, nested ones included, is either
an `exports` subpath or listed as internal. `src/index.ts` is the `.` entry, and `./<dir>`
resolves to `src/<dir>.ts` or `src/<dir>/index.ts`. Declaration files are not modules.

**R-8.6.2** CI builds the package, runs `npm pack --dry-run`, and imports the built `dist/index.js`
in Node.js 24 as a smoke test. From M2 on, the smoke test converts the issue example from the built
files.

### 8.7 Support matrix

**R-8.7.1** `support/inventory.json` lists every name CircuiTikZ 1.8.7 (`be9cedb`) has for
`to[...]` and `node[...]`, whether it defines them as a shape, a bipole, a style or a path form (an option
that only changes a part is no name), with a reviewer's status for each: `exact`, `presentation`
(converted with the same connections, but something visible is drawn differently or not at all, named in
`limitations`), `rejected` (with the issue that decided it) or `unassessed`, and, for a name that needs a newer core
than the peer floor, its `minCore`. It also lists the option keys, each with an example, and for each
accepted one the part it `emits`, run on the part named in `on` (a resistor if none). `bun run support` derives `support/matrix.json` and the README block from it and from the
converter: each supported name's part, its terminals at the start and end of the path, what each
environment option changes, `invert` and its label come from converting it, never from a copy of the
converter's table (#49). A node with pins gives the terminal that each of its anchors reaches. A path component whose text goes inside its symbol, as in `to[inline not=x]`,
has no label key in the inventory and no label in the matrix.

**R-8.7.2** `tests/support-matrix.test.mjs` fails when either output is stale, when the converter
accepts a name the inventory does not support or refuses one it does, also under an environment option,
when a label loses its text, when an option does not behave as its status says (`presentation` needs a warning or a named limitation) or emits another part,
or is listed twice, when `limitations` are not a list of texts, or one of them, a `treatment` or a `decision` is blank,
when a supported name or one of its forms has no conformance fixture, when a name is in two rows of the
converter's table or is no CircuiTikZ 1.8.7 name, and when a part, type or terminal is missing from a
core contract vendored under `support/core/<version>/` from the name's `minCore` on, or when a value is
one that contract does not accept, or that contract does not match its `.sha256`, names another core,
is no release version or lies outside the peer range. `scripts/mutation.mjs` holds mutants of the
generator too. Neither the inventory, the contracts nor the
generator reach the package (R-2.1.2, R-8.5.1).

**R-8.7.3** Each GitHub release attaches `support/matrix.json` as `support-matrix.json` with its
`.sha256`, at `releases/download/v<version>/support-matrix.json`.

### 8.8 Compatibility benchmark

**R-8.8.1** `benchmark/<family>/<id>/` holds whole circuits found outside this repository, each with
its input exactly as found and a `meta.json` that records its source, licence, the CircuiTikZ it was
reviewed against, its family, its split and the nets read on its render, named by R-5.3.3 and R-4.4.1
(#48). A case whose parts are unmapped in `@schemd/circuitikz`, with no agreed R-4.4.1 mapping and
R-5.3.3 terminal rule, lists them in `unmapped` instead, counts as a failure, and fails the run once it
converts. An input CircuiTikZ cannot draw says why in `excluded`. A case has exactly one of the three, and
one with a malformed `meta.json` fails the run and is not scored. `benchmark/manifest.json` records
the split, the ranks read, the near copies dropped, the inputs that do not compile alone and the
excluded cases with their reasons; `benchmark/README.md` gives the inclusion criteria and the counts.

**R-8.8.2** `bun run benchmark` scores every case and writes `benchmark/baseline.json`. A case passes
only when it converts and core's netlist of the result has the reviewed nets; refusals, geometry errors,
mismatches and `unmapped` cases stay in the denominator. It reports the rate of the `passive`, `source`,
`analog` and `digital` families with a Wilson 95% interval, each family's rate (`exe` apart), construct
coverage, visual differences, mismatches, negative controls and blockers. A visual difference is a
`limitation` that `support/inventory.json` gives for a part or an option of a case that passes, or a
warning of the converter; it is counted apart and never fails a case. Coverage is the share of the parts drawn, by
`to[...]` and by `node[...]`, that the converter maps, with `exe` apart; two cases with the same parts and
the same nets are near copies. A wire, an `open` and a pole are no parts, though an open pole's terminal is in the
nets. The holdout is counted, never
named. The split is the SHA-256 of the normalised input, one case in five held out.
`tests/benchmark.test.mjs` fails when the baseline is stale, when a split is not the hash's, on a near
copy, on a negative control that keeps the reviewed nets, and on a case that converts without nets.
Nothing under `benchmark/` reaches the package (R-2.1.2).

---

## 9. Process

**R-9.1** All changes arrive as pull requests from forks. Nobody pushes to `main`, the maintainer
included. A merge needs CI green and the maintainer's approval.

**R-9.2** One concern per pull request. A milestone is several pull requests. The description
says:
- which `R-` IDs it satisfies;
- which tests and mutants prove each one;
- what it deliberately does not do;
- the size change.

**R-9.3** A design question is settled in an issue before code assumes the answer. That includes a
new component row, a new key, a change to emission, or a change to this file.

**R-9.4** `CHANGELOG.md` gets an entry for every behaviour change, written for someone deciding
whether to upgrade. It states what a user could observe, not the patch.

**R-9.5** Commit messages are prose, lower-case, present tense, and describe the effect.

**R-9.6** Releases are maintainer-only: a `v*` tag on `main` whose version matches `package.json`
and has a changelog section. CI publishes to npm with provenance through trusted publishing.

---

## 10. Milestones

Each milestone closes when its acceptance list is green on `main`.

### M0 — Scaffold *(this commit)*

- [x] Package, strict TypeScript, CI, size, coverage and mutation gates
- [x] Public types (`src/types.ts`)
- [x] Topology oracle (`src/topology.ts`) at 100% coverage with 10 mutants
- [x] Conformance corpus format, with the issue example and a two-junction case
- [x] Source-policy and packaging tests

### M1 — Lexer and parser, diagnostics only

- [x] Hand-written lexer with exact spans (R-2.5.2, R-4.1.3, R-4.1.4)
- [x] Parser for R-4.1 to R-4.3, building a syntax tree with spans; R-4.2.3 recovery
- [x] Exact decimal parsing (R-4.3.1)
- [x] Every `unsupported`, `syntax`, `reference` and `limit` diagnostic, with rejection fixtures
  (R-7.2.3)
- [x] Resource limits (R-2.5.3)
- [x] Fuzz contract in CI (R-8.3); pathological inputs (R-8.3.4)

### M2 — Conversion, two-terminal passives and `battery1`

- [x] Circuit graph, nets, junctions, pen direction (R-5.1, R-5.2)
- [x] Emission (R-5.3) for the M2 rows of R-4.4.1, labels (R-4.5), presentation warnings (R-5.4)
- [x] The oracle wired in (R-6), with core's refusals for lack of room reported at the TeX (R-6.5)
- [x] R-7.2.2 enforced; both existing fixtures pass byte-exact
- [x] Property tests (R-8.4); smoke test of the issue example from `dist` (R-8.6.2)

### M3 — The rest of the initial subset

- [x] `battery`, `battery2`: their row, with its source citation and fixtures
- [x] Diodes and the switches drawn open: each row with its source citation and fixture
- [x] Ground (#34): its row, with its source citation and fixtures
- [x] `invert` on every polar kind, every name inverted in a fixture

### M4 — 0.1.0

- [x] Size under R-8.5.3
- [x] README complete: supported subset, every diagnostic, a worked example
- [x] A docs page on the schemd website
- [ ] Tagged and published

---

## 11. Open questions

Each one is settled in an issue before the milestone that needs it.

1. ~~**Unlabelled parts.**~~ Settled in #2 §2: `@schemd/core` 1.2.0 accepts an unlabelled
   declaration (R-4.5.4).
2. ~~**`name=`/`n=` as IDs.**~~ Settled in #53: a name is a handle for the TeX that follows it, and never the
   schemd ID, which would collide with R-5.3.3's.
3. **Document extraction.** Educational material is usually whole `.tex` files. A separate
   `extractCircuitikz(document)` returning each environment's span MAY come after 0.1.0. It is not
   part of `convertCircuitikz`.
