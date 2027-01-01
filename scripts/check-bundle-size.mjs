/**
 * What a host pays to ship the converter, over and above `@schemd/core`.
 *
 * The whole public entry is bundled with nothing shaken away — what registry
 * size tools report, because they bundle `import * from '@schemd/circuitikz'`
 * — and `@schemd/core` is left external, because the host already ships it and
 * this package only peers on it.
 *
 * A budget moves only in the pull request whose code moves it, with a comment
 * here saying what paid for the bytes, measured against the build before it,
 * as `@schemd/core` records its own. REQUIREMENTS.md §8.5 sets the ceiling the
 * 0.1.0 release must fit under.
 */
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const BUDGETS = [
	{
		label: 'Package bundle (every public export, @schemd/core external)',
		module: '../src/index.ts',
		entry: (path) => `import * as converter from ${JSON.stringify(path)};globalThis.schemdCircuitikz=converter;`,
		/* M1's budget from R-8.5.4. 0.0.0 measured 538 B gzip / 455 B brotli. The
		   parser, coordinate literals, host options and convertCircuitikz measured
		   4186 B gzip / 3716 B brotli; with the coordinate resolver, 4705 B / 4206 B.
		   M2's budget from R-8.5.4, raised by its first pull request: the component
		   table, label transcription and circuit graph (nets, junctions, overlap and
		   dead-end checks, connections) measured 7904 B gzip / 7102 B brotli, +3199 B
		   gzip. The emitter and the verification oracle must fit in what is left.
		   They do, by 173 B: wired into convertCircuitikz, with core asked once, they
		   measure 9043 B gzip / 8155 B brotli, +1139 B gzip.
		   M3's gzip budget from R-8.5.4, raised by the label commands eXeLearning
		   writes (\mathrm, \ensuremath), each refused without its argument:
		   9241 B gzip / 8344 B brotli, +129 B gzip on the 9112 B before them. With
		   the open switches of #31 they measure 9271 B, 55 B over 9 KiB.
		   Raised again by ground (#34): node[ground]{} in the parser with each
		   refusal at its token, the one-terminal part in the graph, its emission
		   and the oracle reporting it at its node measure 10111 B gzip / 9144 B
		   brotli, +615 B gzip on the 9496 B before them, 383 B over 9.5 KiB.
		   Raised for 0.1.0 (R-8.5.3 ceiling: 12 KiB gzip): aligning labels with
		   @schemd/core 1.5.0's 96-command math inventory, \:, \surd -> \sqrt and
		   the 18 Unicode math symbols (exelearning/exelearning#2908) measures
		   10433 B gzip / 9373 B brotli, +345 B gzip / +247 B brotli on the
		   10088 B / 9126 B before them.
		   0.2.0: converter optimizations (closure parser/nets, char lookup table,
		   numeric graph keys, O(1) component map) plus options.labels, label-pos
		   placement (l^=/l_=/a=/a^=/a_=), and core 1.8.0+ render: false opt-in
		   measure 25611 B minified (-1594 B vs 0.1.0), 10697 B gzip / 9690 B brotli,
		   fitting inside the unchanged 10.5 KiB / 9.5 KiB budgets.
		   Raised for 0.3.0 by European resistors (#43): the IEC row, the
		   environment's resistor styles read with voltage dir, standard=iec in the
		   emitter and the [european] refusal measure 10836 B gzip / 9813 B brotli,
		   +163 B gzip / +123 B brotli on the 10673 B / 9690 B before them, 84 B
		   over 10.5 KiB. Lamps, fuses, meters, open and two grounds (#64) fit:
		   11110 B gzip / 10068 B brotli.
		   Raised for 0.3.0 by voltage and current sources (#47): their four rows,
		   the second voltage dir flag, and the refusal of an inverted V= or I=
		   measure 11339 B gzip / 10269 B brotli, +229 B gzip / +201 B brotli on
		   the 11110 B / 10068 B before them, 75 B over 11 KiB gzip and 29 B over
		   10 KiB brotli.
		   Raised for 0.5.0 by nodes (#53): names and anchors, dots that cut the
		   wires through them, external terminals, \node statements and the table
		   of node shapes with its first gate, not port, placed by anchor= and
		   rotate=, measure 13233 B gzip / 11971 B brotli, +1747 B gzip / +1612 B
		   brotli on the 11486 B / 10359 B before them. gzip has half a KiB of
		   room because zlib builds differ by up to 0.1 KiB on the same bundle. A
		   gate or a transistor after this one is a row of that table.
		   American source aliases (#54) add 21 B gzip and 21 B brotli.
		   Independent references (#59), including wire and open terminal
		   resolution, limits, source maps and diagnostics, bring 13398 B gzip /
		   12083 B brotli on main to 14332 B / 12934 B (+934 B / +851 B).
		   Review of #89 added cycle detection for marked wires, terminal-based
		   placement on opens, battery signs, label visibility and two refusal
		   checks. The bundle now measures 14788 B / 13341 B (+456 B / +407 B).
		   Raised for 0.5.0 by transistors (#56): their four rows, with the twelve
		   names of their pins, tr circle and a pin that draws across to its
		   neighbour, measure 15479 B gzip / 13977 B brotli, +326 B / +301 B on the
		   15153 B / 13676 B with the gates of #58. That is 119 B over 15 KiB gzip
		   and 153 B over 13.5 KiB brotli. */
		maxGzipBytes: 15.5 * 1024,
		maxBrotliBytes: 14 * 1024
	}
];

const virtualEntry = 'virtual:schemd-circuitikz-size-entry';

/** Bundle one entry and return its minified, gzip and brotli byte counts. */
async function measure({ module, entry }) {
	const modulePath = fileURLToPath(new URL(module, import.meta.url));
	const result = await build({
		configFile: false,
		logLevel: 'silent',
		plugins: [
			{
				name: 'schemd-circuitikz-size-entry',
				enforce: 'pre',
				resolveId(id) {
					if (id === virtualEntry) return `\0${virtualEntry}`;
				},
				load(id) {
					if (id === `\0${virtualEntry}`) return entry(modulePath);
				}
			}
		],
		build: {
			minify: true,
			rollupOptions: { input: virtualEntry, treeshake: true, external: [/^@schemd\/core(?:\/|$)/] },
			target: 'es2022',
			write: false
		}
	});

	const outputs = Array.isArray(result) ? result.flatMap((item) => item.output) : result.output;
	const chunks = outputs.filter((item) => item.type === 'chunk' && item.code.length > 0);
	if (chunks.length !== 1) throw new Error(`Expected one chunk; received ${chunks.length}.`);
	return {
		minifiedBytes: Buffer.byteLength(chunks[0].code),
		gzipBytes: gzipSync(chunks[0].code, { level: 9 }).byteLength,
		brotliBytes: brotliCompressSync(chunks[0].code, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength
	};
}

const format = (bytes) => `${bytes.toLocaleString('en-US')} B`;
const failures = [];
for (const budget of BUDGETS) {
	const { minifiedBytes, gzipBytes, brotliBytes } = await measure(budget);
	console.log(
		`${budget.label}: ${format(minifiedBytes)} minified, ${format(brotliBytes)} brotli-11 (budget ${format(budget.maxBrotliBytes)}), ` +
			`${format(gzipBytes)} gzip (budget ${format(budget.maxGzipBytes)})`
	);
	if (gzipBytes > budget.maxGzipBytes) failures.push(`${budget.label} exceeds its gzip budget by ${format(gzipBytes - budget.maxGzipBytes)}.`);
	if (brotliBytes > budget.maxBrotliBytes) failures.push(`${budget.label} exceeds its brotli-11 budget by ${format(brotliBytes - budget.maxBrotliBytes)}.`);
}

if (failures.length > 0) throw new Error(failures.join('\n'));
