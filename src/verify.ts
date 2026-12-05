import { buildNetlist, compileSchematic, diagnoseSchematic } from '@schemd/core';
import type { Span } from './ast.js';
import type { Circuit, Junction, Part } from './circuit.js';
import { crowded, internal, overlapping, wideLabel } from './diagnostics.js';
import type { Diagnostics } from './diagnostics.js';
import type { Emission } from './emitter.js';
import { MARGIN } from './limits.js';
import { connectivityDifference, connectivityOf } from './topology.js';

/**
 * The refusals of core's that a correct but crowded circuit reaches (R-6.5), by their wording:
 * an overlap (the two names, the amount, the axis), four ways a wire has no room (the two names),
 * and a part that reaches beyond the bounds (its name and how far). Core gives them no finer code than their family.
 */
const CROWDED = /^(?:No orthogonal route from )?(\w+)(?:\.\w+)? (?:overlaps (\w+) by (\d+) units? (\w+); move |(?:sits against|to|and) (\w+)(?:: the wire leaving it|\.\w+, which nothing is wired to|\.\w+ clears every component|\.\w+ sit too close to route apart)|geometry exceeds the declared \d+x\d+ bounds: extends (\d+) )/;

/**
 * The oracle (R-6.3): core must accept the emitted document and build from it the nets the TeX describes.
 * A refusal for lack of room is the author's to fix, and is reported at the TeX. Anything else is a bug here.
 */
export function verify(circuit: Circuit, output: Emission, d: Diagnostics, begin: Span): void {
	const drawn = (id: string | undefined): Part | Junction | undefined =>
		circuit.parts.find((part) => part.id === id) ?? circuit.junctions.find((junction) => junction.id === id);
	/** Twice where the TeX puts a thing on one axis: a part at its midpoint, a junction at its point. */
	const twice = (item: Part | Junction, axis: 'x' | 'y'): number =>
		circuit.vertices['vertex' in item ? item.vertex : item.from]![axis] + circuit.vertices['vertex' in item ? item.vertex : item.to]![axis];
	let problem: string | undefined;
	try {
		const [refusal] = diagnoseSchematic(output.source, output.fence);
		if (refusal === undefined) problem = connectivityDifference(circuit.expected, connectivityOf(buildNetlist(compileSchematic(output.source, output.fence).document)));
		else {
			problem = refusal.message;
			const known = CROWDED.exec(problem), first = drawn(known?.[1]), second = drawn(known?.[2] ?? known?.[5]);
			if (first && second && known![5]) return crowded(d, second.span, first.span);
			// Two things overlap only when the TeX draws them less than 0.84 units apart, the length of the shortest part (R-4.4.4).
			if (first && second && Math.abs(twice(first, 'x') - twice(second, 'x')) < 168 && Math.abs(twice(first, 'y') - twice(second, 'y')) < 168) {
				return overlapping(d, second.span, +known![3]!, known![4]!, first.span);
			}
			// A label may reach beyond the bounds. The part it belongs to may not be in the margin: the emitter put it there.
			// Core names the line of the part's declaration, and no label holds a #, so this is where the emitter wrote it.
			const at = first && known![6] && / at \((\d+), (\d+)\) #/.exec(output.source.split('\n')[refusal.line! - 1]!);
			if (at && +at[1]! >= MARGIN && +at[1]! <= output.fence.bounds.width - MARGIN && +at[2]! >= MARGIN && +at[2]! <= output.fence.bounds.height - MARGIN) {
				return wideLabel(d, +known![6]!, first.span);
			}
		}
	} catch (error) {
		problem = String(error);
	}
	if (problem !== undefined) internal(d, problem, begin);
}
