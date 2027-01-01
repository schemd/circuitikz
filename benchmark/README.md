# Compatibility benchmark

How often a whole circuit, found outside this repository, converts with the connectivity a reviewer
read on its CircuiTikZ render ([#48](https://github.com/schemd/circuitikz/issues/48)). The conformance
fixtures under `tests/fixtures/` pin exact output for regression; this set measures, and nothing in it
is chosen by what the converter does today.

```sh
bun run benchmark           # rewrites benchmark/baseline.json
bun run benchmark --check   # fails if it is stale, or on any problem with a case
```

`tests/benchmark.test.mjs` runs the check, so CI fails when a change moves a result. Changing the
baseline is a commit of its own, whose diff shows what moved.

## A case

`benchmark/<family>/<id>/` holds:

- `input.tex`: the environment exactly as found.
- `meta.json`:
  - `source`: where it came from;
  - `licence`;
  - `author` and `snapshot`, for a TeX.SE answer: who wrote it, and the day its text was last checked;
  - `upstream`: the CircuiTikZ it was reviewed against;
  - `family`: `passive`, `source`, `analog`, `digital` or `exe`;
  - `split`: `dev` or `holdout`;
  - `reviewed`: how it was rendered and anything the reviewer noted;
  - `connectivity`: the nets read on the render, or `null` beside one of the two fields below;
  - `unmapped`: the parts without a mapping, when there are any;
  - `excluded`: why the input is not scored, when CircuiTikZ cannot draw it.

A case has nets, `unmapped` or `excluded`, and never two of them. The run fails on a case that has none or
several, on nets that are not lists of terminals such as `R1.in`, and on a terminal written twice. A case
that fails one of these checks is not scored, and counts in no figure.

The nets name parts by R-5.3.3's rule, the kind prefix and the order of first appearance in the TeX.
They name terminals by R-4.4.1's table, so they are written from the TeX and its render alone, never
from converter output. An isolated terminal is a net of its own. An open circle, `ocirc` or the `o` of a pole
key, is a terminal too, `X1.node`, one for each point.

A part can be unmapped in `@schemd/circuitikz`: it has no agreed R-4.4.1 mapping and R-5.3.3 terminal
rule yet, even when `@schemd/core` draws something like it (core 1.9.0 has transistors, ports,
transformers and variable resistors). `ammeter`, `voltmeter` and `rmeter` with `t=A` or `t=V` are
mapped; other meters, such as `rmeterwa` and `oscope`, are not. A case with an unmapped part cannot name
its terminals. It has `connectivity: null` and lists those parts in `unmapped`, and it counts as a failure
in the denominator. The run fails if the list names a part the circuit does not draw or one the converter
maps, or leaves out one it draws that `support/inventory.json` has, which is every name of CircuiTikZ
1.8.7. A name the circuit defines itself, with `\tikzset` for instance, is not there. The run cannot tell it from an option such as `left`, so
it neither counts it nor warns when the list leaves it out: the reviewer has to list it. The run also fails
as soon as `convertCircuitikz` returns `ok: true` for the case, until its nets are written from the
CircuiTikZ render.

An input that CircuiTikZ itself cannot draw has `excluded` with the reason, and stays out of every
denominator.

## Scoring

- **Pass:** the case converts, and core's netlist of the result has the reviewed nets.
- **Kept in the denominator:** refusals, geometry errors, mismatches and cases with `unmapped`
  parts.
- **Negative controls:** every passing case with a source, a diode or a meter gets a control, made by
  turning `invert` on one of them. The candidates are each of those parts in order, and then each with its
  value moved from the name to `l=`, to test the same polarity without a reference. The
  first candidate the converter accepts is the control: its nets must differ, and a control that keeps
  the nets fails the run. If it refuses them all, the control is `refused`, which does not fail the run.
- **The split:** the SHA-256 of the input, with line endings and trailing blanks normalised. One case
  in five, by the first 32 bits, is in `holdout`. No one picks it, and adding a case moves no other.
- **Parts:** the CircuiTikZ name in each `to[...]` and `node[...]`, outside `%` comments.
  - It is the first key `support/inventory.json` or the case's `unmapped` has, so `to[color=red, vR]` is
    a `vR`, and `node[left]` is no part.
  - `short` and `open` are no parts: one is the wire `--` draws, and the other draws nothing. Nor are the
    poles, `circ`, `ocirc` and the like, which `*-*` also draws, though an open one is a terminal in the nets.
  - The names are CircuiTikZ's own, never folded by the converter's table, so `battery2` is not
    `battery1`, and `sground` is not `ground`.
- **Near copies:** two cases with the same multiset of parts and the same nets count as one; the earlier
  case is kept. The run fails on a near copy.
  - A case without nets cannot be compared this way. The run fails if its text repeats another's but for blanks and
    comments, and the reviewer compares the rest.

`baseline.json` reports:

- **`headline`:** over `passive`, `source`, `analog` and `digital`, with numerator, denominator,
  rate and the Wilson 95% interval, for each split.
- **`families`:** each family's rate, `exe` included. The `exe` family is kept out of the headline.
- **`coverage`:** the share of the parts drawn that the converter maps, and the ones it does not, for the
  headline families and for `exe` apart. Excluded cases are left out. The names are listed for `dev` alone.
- **`visual`:** of the cases that pass, how many are drawn as CircuiTikZ draws them (`alike`) and how many
  are not (`different`), for the headline families and for `exe` apart. A difference never makes a case
  fail. Each one is listed for `dev` alone, with the cases it is in. See below.
- **`mismatches`:** cases that convert with other nets. They are never counted as a pass.
- **`controls`:** how many were caught, and which were refused or passed. Those are listed for `dev`
  alone; `holdout` has the three counts.
- **`blockers`:** every error message, sorted by the number of cases it stops.
- **`excluded`:** the excluded cases, each with its reason.
- **`cases`:** each `dev` case's result. Holdout cases are counted, never listed, and their failures
  are not copied into fixtures.

### Visual differences

No picture is compared. `visual` takes what `support/inventory.json` says of each part and option that
the circuit uses, and the converter's warnings, such as an ignored `thick`:

- A name or an option with `limitations` counts once for each text, however many parts have it.
- `V=12 V` counts as the reference it draws, like `v=`. `L` and `inductor` count by the last inductor
  style of the environment.
- The arrow of a voltage does not count where the environment's last `voltage dir` makes CircuiTikZ point at
  the positive terminal as core does: `RP` and `old`, or `RP` and `EF` on a battery.
- `invert` counts only on a part with something on one side, such as a lever or an arrow.
- Only the last poles of a path count, as they replace the others: `o-,*-` is `*-`.

It leaves out what core does in every circuit: it writes the ID of each part, puts a dot where a wire
ends, and chooses sizes, line widths, spacing and where a label goes.

The `dev` and `holdout` cases that passed when this was added, 20 in all, were also drawn with both
programs and read side by side. The list agrees with what was read in each of them.

## This set

`benchmark/manifest.json` records how it was chosen: the split function, the ranks read, the near
copies dropped, the inputs that do not compile alone, and the excluded cases with their reasons. A test
checks it against the cases.

The first slice held `dev` cases only. The second adds the `holdout` of the manual and of eXeLearning's
prompt, 16 `dev` circuits of the manual that the first had left out, and 100 circuits from TeX.SE answers,
25 for each family of the pattern below.

| Family | Source | `dev` cases | `holdout` cases | Notes |
| --- | --- | --- | --- | --- |
| `passive` | CircuiTikZ manual, TeX.SE | 31 | 13 | 12 with nets, 32 `unmapped` |
| `source` | CircuiTikZ manual, TeX.SE | 47 | 10 | 33 with nets, 24 `unmapped` |
| `analog` | CircuiTikZ manual, TeX.SE | 37 | 11 | 48 `unmapped` |
| `digital` | CircuiTikZ manual, TeX.SE | 27 | 9 | 23 with nets, 13 `unmapped` |
| `exe` | eXeLearning's prompt | 18 | 2 | 16 scored, 4 `excluded` |

### The CircuiTikZ manual

These cases come from `doc/circuitikzmanual.tex` at
[`be9cedb`](https://github.com/circuitikz/circuitikz/tree/be9cedbddae5a793c394961a8c50a2b671a8adf9),
CircuiTikZ 1.8.7. Every `circuitikz` environment of the manual (494) was hashed, and its split was
taken.

A pattern sorted each one into a family: logic ports go to `digital`, then transistors and
amplifiers go to `analog`, then sources go to `source`, and the rest go to `passive`. Within each
family, the `dev` environments were read in hash order, every one of them within these ranks:

- `passive`: ranks 0-119 of 249.
- `source`: ranks 0-42, all 43 the pattern put there.
- `analog`: ranks 0-39 of 71.
- `digital`: ranks 0-33, all 34 the pattern put there.

The pattern is only a first sort. It missed some circuits with sources, such as L3095, which writes
`to [I` with a space. They are in `passive`, past the last rank read.

The `holdout` environments were read in full: 97, of which the pattern put 61 in `passive`, 14 in
`source`, 14 in `analog` and 8 in `digital`. 24 are cases, 14 are near copies, 10 do not compile alone
and 49 draw no circuit. Their nets and `unmapped`
lists were written before the converter was run on any of them.

`manifest.json` lists by line every environment read that is no case, and why, for both splits. A test
checks that the lists and the cases add up to what was read.

No pattern picks among them. Circuits joined only by a shared point, a named node or an `edge` count
like any other. Each one was rendered alone with `\usepackage[siunitx]{circuitikz}`. Those are the manual's own
package options without `RPvoltages`, which changes polarity and which an environment cannot carry.

- **Included:** every environment that draws a circuit, meaning at least two components joined by a
  wire. Grounds and supply symbols such as `vcc` do not count as components, so one device joined only to
  them is left out. So are galleries of symbols, loops over component names among them, anchor and
  dimension drawings, block diagrams and plots.
  The reviewer then set each case's family by the parts it draws. A source is a part CircuiTikZ labels by
  its voltage or current: its `label` in `support/inventory.json` starts with `v` or `i`. A test checks it.
- **Near copies:** the same circuit drawn in other colours or sizes. The one earliest in the manual
  is kept, except that a `holdout` environment never replaces a `dev` case, so that no circuit is in
  both splits:
  - L400 over L421;
  - L535 over L546, L559, L572, L586 and L600;
  - L1411 over L1425 and L11659;
  - L3597 over L3608;
  - L5883 over L5862;
  - L6215 over L6222;
  - L10948 over L5695;
  - L10961 over L10971, L10981 and L10991;
  - L11539 over L11483 and L11521;
  - L623 over L698 and L713;
  - L7589 over L7690, which only adds open poles at three inputs;
  - L7719 over L10925, L10937, L11004, L11017, L11034 and L11044;
  - L7731 over L7744;
  - L7773 over L7784 and L7796;
  - L7813 over L7825;
  - L10137 over L11171, L11181, L11191, L11203, L11214 and L11224, which only add a wire between the same two
    resistors.
- **Not compiled alone:** these need definitions from elsewhere in the manual, and were skipped:
  - `passive`: L89, L1254, L1269, L1308, L1342, L1546, L3504, L4663, L6936, L8493, L8746, L8928, L9294,
    L9918, L10002, L10190, L10228, L10407 and L10549;
  - `source`: L10164 and L10281;
  - `analog`: L827, L840, L889 and L11767;
  - `digital`: L1107, L1121, L1136, L7847, L7866, L7887, L7964 and L8027.

The manual is © 2007-2026 Massimo Redaelli, 2013-2026 Stefan Erhardt, 2015-2026 Stefan Lindner and
2018-2026 Romano Giannetti. It may be distributed and/or modified under the LaTeX Project Public
License and/or the GNU Public License. These excerpts are distributed unchanged under the
[LPPL 1.3c](https://www.latex-project.org/lppl/lppl-1-3c/).

### TeX.SE answers

These cases come from the answers to the questions tagged `circuitikz` on
[TeX - LaTeX Stack Exchange](https://tex.stackexchange.com), read with its public API on 25 December 2026:
1,260 questions and 1,699 answers, 1,082 of them with a complete `circuitikz` environment. The case
`texse-N` is the first environment of answer N.

- **Answers only**, because questions often show code that does not work, and **one circuit per answer**, because
  many answers draw the same one several times.
- **Order:** the manual's pattern sorted the 1,082 into families, and each family was read in hash order, `dev` and
  `holdout` together, until 25 circuits were kept:
  - `passive`: ranks 0-89 of 583;
  - `source`: ranks 0-49 of 192;
  - `analog`: ranks 0-48 of 194;
  - `digital`: ranks 0-48 of 113.
- **Family:** the reviewer then set it by the parts drawn, as for the manual. 12 of the 25 `passive` have a
  source, 2 have transistors and 1 has a chip, mostly because the pattern does not see `to [V` with a space, so the 100
  cases are 10 `passive`, 37 `source`, 27 `analog` and 26 `digital`.
- **Rendering:** the environment alone, as for the manual. Settings in the answer's preamble do not count, because the
  converter never sees them. 66 of the 238 read do not compile alone, mostly for want of a style or a macro
  from the preamble.
- **Included** and **near copies** follow the manual's rules. 60 draw no circuit. 12 are near copies: the one read first is
  kept, taking the families in the order above, and a circuit already in the set is kept over any answer. One,
  answer 95137, repeats `run1-1` of eXeLearning's prompt.
- **Nets:** read on the render before the converter was run. A wire that ends on another wire, or on the lead of a
  part, is joined to it; two wires that only cross, with no dot, are not.

`manifest.json` lists every answer read, by its id: kept, a near copy, not compiled alone or no circuit. A test checks
that they add up to the ranks.

**Third-party licence notice.** Each `benchmark/*/texse-*/input.tex` is an unchanged excerpt of a post by a contributor
to TeX - LaTeX Stack Exchange, and is not under this package's MIT licence. Its `meta.json` names the author, links
the answer and gives the licence of that revision: [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/),
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) or
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). None of these files is in the npm package.

### eXeLearning's prompt

eXeLearning's circuits iDevice offers an AI prompt
([`common_edition.js` line 1135](https://github.com/exelearning/exelearning/blob/9b78c91c8f989d5207adccd122c8fdbd7501011e/public/app/common/common_edition.js#L1135))
for users to paste into a chat model. Here it was run word for word, with no other context, eight
times: four with Claude Sonnet 5.5 (`run1`-`run4`) and four with Claude Haiku 5.5 (`run5`-`run8`).
Each run gave five circuits, 40 in all. The case `runK-N` is line N of run K.

- **Not copied:** none of the 40 reproduces either example circuit the prompt shows. No file from
  eXeLearning is committed, and these circuits are contributed under this package's MIT licence.
- **Near copies:** 20 were dropped, keeping the earlier run:
  - `run1-3`, `run1-5`, `run2-1`, `run2-2`, `run2-3`, `run3-2`, `run3-3`, `run4-1`, `run4-2` and
    `run4-3`;
  - `run4-4`, `run5-4`, `run6-4`, `run7-1`, `run7-2`, `run7-4`, `run8-1`, `run8-2`, `run8-3` and
    `run8-4`.
- **Holdout:** 2 of the 20 left hash to `holdout`: `run1-2` and `run5-1`.
- **Excluded:** 4 of the 18 `dev` cases are `excluded`, because CircuiTikZ stops on them:
  - two use `l=R_1` outside math;
  - two use `lD`, which the prompt lists as the LED but which is no CircuiTikZ name (the LED is
    `leD`).

These are model-generated circuits, not circuits found in the wild. They are kept out of the headline
and reported as their own family.
