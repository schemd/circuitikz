# Contributing to `@schemd/circuitikz`

Thank you for considering it. [REQUIREMENTS.md](./REQUIREMENTS.md) is the contract, and every pull
request is measured against it. This file covers how to work within it.

## Setup

You need Node 24 or newer and Bun.

```sh
bun install             # or bun ci, to install exactly what bun.lock holds
bun run release:check   # what CI runs; it should pass on a fresh clone
```

If `release:check` fails on a fresh clone, open an issue. That is a bug.

## The loop

```sh
bun run check            # tsc --noEmit, tests included
bun run test             # every suite
bun run test -- topology # one suite while iterating
bun run test:coverage    # 100% on all four axes, or it fails
bun run test:mutation    # every mutant must die
bun run size             # after anything that could move bytes
```

## The gates

| Command | Protects | Requirement |
| --- | --- | --- |
| `bun run check` | Types across the repo, tests included | R-2.4 |
| `bun run test:coverage` | 100% statements, branches, functions and lines | R-8.1 |
| `bun run test:mutation` | Named mutants, all killed; every module guarded | R-8.2 |
| `tests/source-policy.test.ts` | No ignores, `any`, clocks, locale, I/O or skipped tests | R-2, R-8.1 |
| `tests/packaging.test.ts` | Exports map and dependency contract | R-2.1, R-8.6 |
| `tests/conformance.test.ts` | Every expected document compiles, routes first time, and wires as the TeX does | R-7.2 |
| `bun run size` | gzip and brotli-11 budgets | R-8.5 |
| `bun run test:fuzz:contract` | Never throws, never hangs, spans in bounds, deterministic | R-8.3 |
| `bun run test:smoke` | The built `dist` loads in Node.js, exports the public API, and bundles for a browser or worker with no host globals | R-8.6.2, R-2.2.2 |
| `tests/support-matrix.test.mjs` | `support/matrix.json` and the README block are current, every supported name is reviewed and tested, and every part exists in the vendored core contracts | R-8.7 |
| `tests/benchmark.test.mjs` | `benchmark/baseline.json` is current, and every case is split by its hash, unique, and controlled | R-8.8 |

### Coverage is a floor

100% means every line ran, not that anything was checked. Write the assertion that would fail if the
behaviour inverted. If you are adding a test only to reach a line, ask whether the line should exist.
The M0 scaffold deleted a union-find for exactly this reason: `buildNetlist` already merges
everything wired to a junction, so no input could reach the union-find's merge branch.

### Mutants

Each mutant in `scripts/mutation.mjs` is a precise substitution, named for the property it breaks:

```js
{
	name: 'junction terminals are left out of the circuit',
	file: 'src/topology.ts',
	from: 'net.terminals.filter((terminal) => !junctions.has(terminal.componentId))',
	to: 'net.terminals.filter(() => true)',
	tests: ['tests/topology.test.ts', 'tests/conformance.test.ts']
}
```

A new module arrives with mutants; the script refuses to run otherwise. If a mutant survives, find an
input that tells the two versions apart and keep it as a test. If no input can, the mutant is
equivalent: remove it and say why.

Mutants run in parallel, one for each processor. `AGAIN` in the output means that a mutant's tests only
ran out of time, which a busy machine can cause by itself; that mutant is tried again alone at the end,
and its last line is the one that counts. CI shares the list among several jobs, `Mutants (1 of 2)` and so
on. To repeat one of them, run `node scripts/mutation.mjs --shard=1/2`. If they get close to their time
limit, add the next number to `shard` in `.github/workflows/ci.yml`.

## Fixtures

A conformance case is a directory under `tests/fixtures/conformance/` holding:
- `input.tex`;
- the byte-exact `expected.schemd`;
- `meta.json`, with the fence, where the case came from, a note on anything non-obvious it pins, and
  the connectivity the TeX describes.

Write `expected.schemd` by hand, or read every line the converter emits before you commit it. A
fixture regenerated without being read pins whatever the code happens to do.

**Polarity is the easy thing to get wrong.** Before adding a component row, find the shape in the
CircuiTikZ source (`tex/pgfcircbipoles.tex` and friends) and cite the file and shape in the pull
request. `battery1`, for instance, draws its long plate at the start of its segment unless
`voltage dir=RP` or `EF` is set. A guess from a rendered picture is not a citation.

## The support matrix

`support/inventory.json` holds a reviewer's status for every CircuiTikZ 1.8.7 name. When a pull
request makes the converter accept a name, set that name to `exact`, or to `presentation` with what is
not drawn as CircuiTikZ draws it, after comparing the two drawings. When it refuses a name by decision,
set `rejected` with the issue. A name whose part needs a core newer than the peer floor gets a
`minCore`, and is checked only against the contracts from that version on. A new option rule needs, once
accepted, the part it `emits`. Then run `bun run support`, which rewrites `support/matrix.json` and the
README block, and commit both; the tests fail until you do. The version bump of a release changes the
matrix too. A newer core contract is vendored by hand, unchanged from the core release, under
`support/core/<version>/`.

To list the names of another CircuiTikZ version, do not search its sources: it defines them in too many
ways. Let TeX record them (#76), with that version's files beside the document:

1. After `\usepackage{tikz}` and before `\usepackage{circuitikz}`, wrap `\pgfkeyssetvalue`,
   `\pgfkeyssetevalue`, `\pgfkeysaddvalue` and `\pgfkeyslet`, which every key goes through, and
   `\pgfdeclareshape`, so each also writes its first argument to a file:

   ```tex
   \newwrite\names \immediate\openout\names=names.txt
   \let\set\pgfkeyssetvalue
   \long\def\pgfkeyssetvalue#1#2{\immediate\write\names{#1}\set{#1}{#2}}
   \let\add\pgfkeysaddvalue
   \long\def\pgfkeysaddvalue#1#2#3{\immediate\write\names{#1}\add{#1}{#2}{#3}}
   ```

   `\pgfkeysaddvalue` takes three arguments, and the others take two.

   Repeat this with each option `circuitikz.sty` declares, in case one adds names. In 1.8.7 none does:
   `compatibility` puts a `*` before the name of every path component (`*R`), and the rest change nothing.

2. The candidates are the shapes and the keys right under `/tikz/`, without their `/.@cmd` and the like.
   Most are options.
3. Draw each candidate as `node[NAME](z){}` and as `to[NAME, name=z]`, and read `\pgf@sh@ns@z` after the
   picture. It is a name of that scope when `z` has a shape other than `rectangle`. That macro is global,
   so undefine it with `\global\let` after each reading, or an option passes for the part before it.
   - A candidate that gives an error may only need a value. Look up its definition and draw it again with
     one, as in `node[seven segment val=A dot off box on]`.
   - An error can also upset the candidates after it, so draw what follows one, and every name you add, in
     a document of its own.
4. Every name already in the inventory has to come out too. A shape whose name is also an option's does not:
   `node[box]` only draws a frame round a block, so `box` is no name.

## The benchmark

A change that moves a result of `benchmark/` makes `tests/benchmark.test.mjs` fail. Run `bun run
benchmark` and commit `benchmark/baseline.json` with the change, so the diff shows what moved. When a
change makes a case with `unmapped` parts convert, replace `unmapped` with the nets read on its
CircuiTikZ render, never with converter output. New cases follow `benchmark/README.md`.

## Diagnostics

A diagnostic says **how to fix the TeX**, not only what is wrong with it:

```
weak:    Unsupported construct.
strong:  \node is not supported; draw ground with (x,y) node[ground]{} on a \draw path, or remove it.
```

The strong version names the construct as typed, says what works instead, and underlines exactly the
construct. Every message is built in one module, and each one has a test asserting the full text and
span (R-7.1).

## Pull requests

- **Work from a fork.** Nobody pushes to `main`.
- **One concern each.** A milestone is several pull requests.
- **Settle design in an issue first:** a new component, key, emission rule, or change to
  REQUIREMENTS.md.
- **Fill in the template:** the `R-` IDs satisfied, the tests and mutants that prove them, what you
  deliberately did not do, and the size change.
- **Behaviour changes need a changelog entry.** Write it for a user deciding whether to upgrade.
- **Commit messages** are prose, lower-case, present tense, and describe the effect.

## What will not be merged

- A runtime dependency, or anything needing Node, a DOM, a clock or a locale in `src`.
- A best-effort conversion: anything dropped or approximated without a diagnostic. The glyph details
  R-4.4.1 leaves out, such as a switch's arrow, change no connection and are listed there.
- A TeX engine, macro expansion, or general TikZ parsing (REQUIREMENTS.md §1.1).
- A test that reaches coverage without asserting behaviour, or a coverage-ignore comment.
- A fixture nobody read.

## Package compatibility

After building, `node scripts/check-package.mjs` packs the package, installs that tarball into a
temporary consumer, imports every public entry under Node and Bun, and compiles a TypeScript
consumer. CI runs this under Node 24 and 26 on Linux x64, Linux ARM64, macOS Intel, and
Windows x64. The separate Linux ARM64 and Intel macOS jobs keep both platforms covered
when GitHub's Apple Silicon runners are unavailable. The required `Verify` job waits for
all eight cases. Release tags must point to a commit already on `main`.
Publishing consumes the verified tarball; prereleases use npm's `next` tag.

`bun.lock` holds the newest `@schemd/core` of the peer range, so every gate runs on that one. The
*Oldest core of the peer range* job installs the oldest the range allows over the lock, checks that it
is the one installed, and runs the type-check, the tests, the fuzz contract and the smoke test on it.
`Verify` waits for it too. To do the same locally:

```sh
bun add --no-save "@schemd/core@$(node scripts/oldest-core.mjs)"
node scripts/oldest-core.mjs --installed && bun run check && bun run test &&
  bun run test:fuzz:contract && bun run test:smoke
bun ci        # puts the core of the lock back
```
