import { buildNetlist, compileSchematic, SCHEMATIC_LIMITS, SchematicSyntaxError } from '@schemd/core';
import type { Span } from './ast.js';
import type { Circuit, Junction, Part } from './circuit.js';
import { crowded, internal, limit, overlapping } from './diagnostics.js';
import type { Diagnostics } from './diagnostics.js';
import type { Emission } from './emitter.js';
import { SCALE } from './limits.js';
import { connectivityDifference, connectivityOf } from './topology.js';

/**
 * The refusals of core's that a correct circuit reaches for lack of room (R-6.5), by their wording:
 * an overlap (the two names, the amount, the axis), four ways a wire has no room (the two names),
 * and a drawing larger than a sheet may be. Core gives them no finer code than their family.
 */
const CROWDED = /^(?:No orthogonal route from )?(\w+)(?:\.\w+)? (?:overlaps (\w+) by (\d+) units? (\w+); move |(?:sits against|to|and) (\w+)(?:: the wire leaving it|\.\w+, which nothing is wired to|\.\w+ clears every component|\.\w+ sit too close to route apart)|(drawing) spans \d+x\d+, which is more than )/;

/**
 * The oracle (R-6.3): core must compile the emitted document and build from it the nets the TeX describes.
 * It is asked once. A refusal for lack of room is the author's to fix, and is reported at the TeX. Anything else is a bug here.
 */
export function verify(circuit: Circuit, output: Emission, d: Diagnostics, begin: Span): void {
	const drawn = (id: string | undefined): Part | Junction | undefined =>
		circuit.parts.find((part) => part.id === id) ?? circuit.junctions.find((junction) => junction.id === id);
	/** Twice where the TeX puts a thing on one axis: a part at its midpoint, a junction at its point. */
	const twice = (item: Part | Junction, axis: 'x' | 'y'): number =>
		circuit.vertices['vertex' in item ? item.vertex : item.from]![axis] + circuit.vertices['vertex' in item ? item.vertex : item.to]![axis];
	let problem: string | undefined, compiled: ReturnType<typeof compileSchematic> | undefined;
	try {
		compiled = compileSchematic(output.source, output.fence);
		problem = connectivityDifference(circuit.expected, connectivityOf(buildNetlist(compiled.document)));
	} catch (error) {
		problem = String(error);
		// A refusal is core's own error, thrown while the document compiles. Its message is the sentence, behind the line when it has one.
		const known = !compiled && error instanceof SchematicSyntaxError ? CROWDED.exec(error.message.slice(error.line === undefined ? 0 : `Line ${error.line}: `.length)) : null;
		const first = drawn(known?.[1]), second = drawn(known?.[2] ?? known?.[5]);
		// The graph bounds the drawing (R-2.5.3). Core measures the sheet with the labels, which may reach further.
		if (known?.[6]) return limit(d, 'sheet size', SCHEMATIC_LIMITS.maximumBound / SCALE, 'draw the circuit and its labels within that many TikZ units across and down', begin);
		if (first && second && known![5]) return crowded(d, second.span, first.span);
		// Two things overlap only when the TeX draws them less than 0.84 units apart, the length of the shortest part (R-4.4.4).
		if (first && second && Math.abs(twice(first, 'x') - twice(second, 'x')) < 168 && Math.abs(twice(first, 'y') - twice(second, 'y')) < 168) {
			return overlapping(d, second.span, +known![3]!, known![4]!, first.span);
		}
	}
	if (problem !== undefined) internal(d, problem, begin);
}
