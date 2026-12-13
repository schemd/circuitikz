/** Fixed budgets checked before allocating or traversing the work they bound. */
export const LIMITS = Object.freeze({
	sourceLength: 100_000,
	statements: 1024,
	pathElements: 4096,
	components: 512,
	junctions: 512,
	directions: 64,
	braceDepth: 32
});

/** Integer-only scale from R-5.3.1: one TikZ unit is one hundred integer units. */
export const SCALE = 100;
/** R-5.3.1's margin around the drawing, which counts against core's maximum bound. */
export const MARGIN = 80;
/** R-5.3.2: how far below its point a ground's centre sits. Core puts in 42 above the centre, so in is 84 below the point; core routes the wire to it. */
export const GROUND = 126;
