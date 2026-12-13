# @schemd/circuitikz

Convert a strict subset of [CircuiTikZ](https://ctan.org/pkg/circuitikz) into
[schemd](https://schemd.johnowolabiidogun.dev) source, preserving circuit topology.

> **Status: M2.** The converter handles resistors, capacitors, inductors, `battery1`, diodes, the
> open switches `nos`, `ospst` and `cspst` with their aliases (`normal open switch`, `opening
> switch`, `closing switch`, `switch`, `spst`), ground (`node[ground]{}` right after a point of a
> path), and wires. Other switches, such as `ncs`, `cnos` and `onos`, and every other node are
> rejected. The rest of the initial subset (the other batteries) comes with M3. The contract is [REQUIREMENTS.md](./REQUIREMENTS.md), and the milestones are in
> [§10](./REQUIREMENTS.md#10-milestones). Nothing is published to npm before 0.1.0.

## What it does

```tex
\begin{circuitikz}
\draw (0,0) to[battery1] (0,2)
  to[R=100] (2,2)
  to[R=200] (4,2)
  -- (4,0) -- (0,0);
\end{circuitikz}
```

becomes

```text
source:B1 "B1" at (80, 180) #blue [type=battery orientation=down]
resistor:R1 "100" at (180, 80) #amber
resistor:R2 "200" at (380, 80) #amber

B1.negative -> R1.in #blue [ortho]
R1.out -> R2.in #amber [ortho]
R2.out -> B1.positive #amber [ortho]
```

which `@schemd/core` compiles to an SVG. The converter works on the **circuit**, not the picture.
Points where three or more segments meet become junctions. Corners are dropped, because schemd
routes its own wires. A component keeps its polarity: `battery1` puts its positive plate at the
start of its segment, or at its end under `\begin{circuitikz}[voltage dir=RP]` or `EF`, and a diode
its anode. The package options `RPvoltages` and `EFvoltages` are in the preamble, which the converter
does not see: pass `voltage dir` on the environment instead.

Anything outside the subset is rejected with a diagnostic at the TeX line and column. Nothing is
approximated, and nothing that changes the circuit is dropped without a diagnostic. A part keeps its
terminals and connections, not every detail of its glyph: the arrow `ospst` and `cspst` draw, towards
opening or closure, is dropped with no warning, so the converted drawing does not tell an opening
switch from a closing one. Before it returns, every successful
conversion is compiled by `@schemd/core`, and its netlist is checked against the TeX's connectivity.

## API

```ts
import { convertCircuitikz } from '@schemd/circuitikz';
import { compileSchematic } from '@schemd/core';

const result = convertCircuitikz(tex);
if (result.ok) {
	const { svg } = compileSchematic(result.source, result.fence);
} else {
	for (const d of result.diagnostics) console.error(`${d.line}:${d.column} ${d.message}`);
}
```

A result is `ok` with the schemd `source`, its `fence` and a `sourceMap`, or it is not `ok` and
has none of the three: there is no partial output. `diagnostics` lists every problem found, each at
its line and column in the TeX, with what to write instead.

Named coordinates, `+`/`++` and `cycle` are resolved as TikZ resolves them, so an undefined or
duplicate name, `cycle` after a `to[...]`, and a relative point that overflows are reported. Each
`to[...]` is read as a part and its label, and the circuit graph is built, so a diagonal or too-short
part, overlapping segments, an endpoint inside another segment, a wire stub and a wire connected to
nothing are reported before any schemd source exists.

schemd draws one TikZ unit as 100 of its own, and its parts are larger than CircuiTikZ draws them at
that scale. A circuit can therefore be correct and still too tight: two one-unit parts that meet at a
corner overlap, and a part that ends on a junction leaves its wire no room. `@schemd/core` decides
that, not the converter. When core refuses the document for lack
of room, the result is a `geometry` error at the part in the TeX, naming the other part by its line
and column and saying how far to move them apart:

```text
2:25 schemd draws this over what is at line 2, column 13: they overlap by 0.1 TikZ units
horizontally; move the two at least that much further apart.
```

for `\draw (0,0) to[R] (1,0) to[C] (1,1);`. Anything else core says about a converted document, and
any difference between its nets and the TeX's, is an `internal` error: a bug in the converter, never
a problem in the TeX, and worth reporting with the input.

| Export | What it does |
| --- | --- |
| `convertCircuitikz(tex, options?)` | Convert one `circuitikz` environment: the schemd `source`, its `fence` and a `sourceMap`, or the diagnostics that say what to change in the TeX |
| `connectivityOf(netlist)` | Canonical connectivity of a schemd netlist: sorted nets of `ID.port`, with junctions left out and each unconnected terminal as a net of its own |
| `connectivityDifference(expected, actual)` | The first difference between two connectivities, as a sentence, or `undefined` |
| `canonical(nets)` | Sort and deduplicate a connectivity by code unit |

`@schemd/core` 1.5.0 or later is a **peer** dependency. The package has no runtime dependencies of its own.

## Contributing

Read [REQUIREMENTS.md](./REQUIREMENTS.md) first, then [CONTRIBUTING.md](./CONTRIBUTING.md). The
gates are strict, and they are the same ones `@schemd/core` holds itself to:
- 100% coverage on all four axes;
- a mutation gate in which every module carries mutants;
- a fuzz contract;
- byte-exact conformance fixtures;
- a size budget.

```sh
bun install
bun run release:check
```

[Requirements](./REQUIREMENTS.md) · [Contributing](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) ·
[schemd/core#7](https://github.com/schemd/core/issues/7) · [MIT](./LICENSE)

## Community

[Contributing](./CONTRIBUTING.md) · [Support](./SUPPORT.md) · [Security](./SECURITY.md) ·
[Code of Conduct](./CODE_OF_CONDUCT.md) · [Maintainers](./MAINTAINERS.md)
