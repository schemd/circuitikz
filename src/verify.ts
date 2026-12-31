import { buildNetlist, compileSchematic, SCHEMATIC_LIMITS, SchematicSyntaxError } from '@schemd/core';
import type { Span } from './ast.js';
import type { Circuit, Junction, Part } from './circuit.js';
import { crowded, internal, limit, overlapping, unsupported } from './diagnostics.js';
import type { Diagnostics } from './diagnostics.js';
import type { Emission } from './emitter.js';
import { GROUND, SCALE } from './limits.js';
import { connectivityDifference, connectivityOf } from './topology.js';
import type { CircuitConnectivity } from './types.js';

/**
 * The refusals of core's that a correct circuit reaches for lack of room (R-6.5), by their wording:
 * an overlap (the two names, the amount, the axis), four ways a wire has no room (the two names),
 * and a drawing larger than a sheet may be. Core gives them no finer code than their family.
 */
const CROWDED = /^(?:No orthogonal route from )?(\w+)(?:\.\w+)? (?:overlaps (\w+) by (\d+) units? (\w+); move |(?:sits against|to|and) (\w+)(?:: the wire leaving it|\.\w+, which nothing is wired to|\.\w+ clears every component|\.\w+ sit too close to route apart)|(drawing) spans \d+x\d+, which is more than )/;

/** Core 1.8.0 and later skip SVG serialization. Earlier supported versions ignore this flag. */
const NON_SVG = { render: false } as const;

const same = (a: CircuitConnectivity, b: CircuitConnectivity): boolean =>
	a.length === b.length && a.every((net, i) => net.length === b[i]!.length && net.every((t, j) => t === b[i]![j]));

/**
 * The oracle (R-6.3): core must compile the emitted document and build from it the nets the TeX describes.
 * It is asked once. A refusal for lack of room is the author's to fix, and is reported at the TeX. Anything else is a bug here.
 */
export function verify(circuit: Circuit, output: Emission, d: Diagnostics, begin: Span): void {
	const drawn = (id: string | undefined): Part | Junction | undefined =>
		circuit.parts.find((part) => part.id === id) ?? circuit.junctions.find((junction) => junction.id === id);
	/** Twice where the TeX puts a thing on one axis: a part at its midpoint, a junction at its point, a ground below its point (R-5.3.2). */
	const twice = (item: Part | Junction, axis: 'x' | 'y'): number => {
		const origin = axis === 'x' ? circuit.bounds.minX : circuit.bounds.maxY;
		const [from, to] = 'vertex' in item ? [circuit.vertices[item.vertex]!, circuit.vertices[item.vertex]!] : [item.from, item.to];
		return (from[axis] - origin) + (to[axis] - origin)
			- (axis === 'y' && 'spec' in item && item.spec.kind === 'ground' ? 2 * GROUND : 0);
	};
	let problem: string | undefined, compiled: ReturnType<typeof compileSchematic> | undefined;
	try {
		compiled = compileSchematic(output.source, { ...output.fence, ...NON_SVG });
		const actual = connectivityOf(buildNetlist(compiled.document));
		problem = same(circuit.expected, actual) ? undefined : connectivityDifference(circuit.expected, actual);
	} catch (error) {
		problem = String(error);
		// A refusal is core's own error, thrown while the document compiles. Its message is the sentence, behind the line when it has one.
		const refusal = !compiled && error instanceof SchematicSyntaxError ? error : undefined;
		const reason = refusal?.message.slice(refusal.line === undefined ? 0 : `Line ${refusal.line}: `.length);
		const known = CROWDED.exec(reason ?? '');
		// Core alone knows where a routed wire runs and whether two marks compete.
		if (circuit.measurements && refusal?.line !== undefined &&
			/^(?:Competing (?:voltage|current) annotation|Annotation overlaps line \d+|Annotation terminals coincide|side=\w+ runs along this annotation)/.test(reason!)) {
			const index = refusal.line - output.sourceMap[output.sourceMap.length - circuit.measurements.length]!.schemdLine;
			return unsupported(d, 'A competing or misplaced reference', circuit.measurements[index]!.mark.span);
		}
		const named = [drawn(known?.[1]), drawn(known?.[2] ?? known?.[5])];
		// A ground is never moved, so when it has no room the error is at its node, whichever of the two core names first (#34).
		const grounded = (item: Part | Junction | undefined): boolean => item !== undefined && 'spec' in item && item.spec.kind === 'ground';
		const [first, second] = grounded(named[1]) && !grounded(named[0]) ? [named[1], named[0]] : named;
		// The graph bounds the drawing (R-2.5.3). Core measures the sheet with the labels, which may reach further.
		if (known?.[6]) return limit(d, 'sheet size', SCHEMATIC_LIMITS.maximumBound / SCALE, 'draw the circuit and its labels within that many TikZ units across and down', begin);
		if (first && second && known![5]) return crowded(d, second.span, first.span);
		// Two things overlap only when the TeX draws them less than half their two lengths apart (R-6.5): 0.84 units for the shortest
		// part (R-4.4.4) and for what is smaller, and 0.96 for the gates core draws.
		const length = (item: Part | Junction): number => 'spec' in item && item.spec.prefix === 'U' ? 96 : 84;
		if (first && second && (['x', 'y'] as const).every((axis) => Math.abs(twice(first, axis) - twice(second, axis)) < length(first) + length(second))) {
			return overlapping(d, second.span, +known![3]!, known![4]!, first.span);
		}
	}
	if (problem !== undefined) internal(d, problem, begin);
}
