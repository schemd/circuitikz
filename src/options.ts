import type { SchematicLabelMode } from '@schemd/core';
import type { ConvertCircuitikzOptions } from './types.js';
import { LIMITS } from './limits.js';

export interface Options {
	readonly title: string;
	readonly strict: boolean;
	readonly maxSourceLength: number;
	readonly labels: SchematicLabelMode;
}

function bad(message: string): never { throw new TypeError(message); }
const LABEL_MODES = new Set(['both', 'value', 'id', 'none']);

/** Read each host option once so accessors cannot change budgets mid-conversion. */
export function optionsOf(options: ConvertCircuitikzOptions | undefined): Options {
	const result: { title: string; strict: boolean; maxSourceLength: number; labels: SchematicLabelMode } = {
		title: 'Converted CircuiTikZ circuit', strict: false, maxSourceLength: LIMITS.sourceLength, labels: 'both'
	};
	if (options === undefined) return result;
	if (options === null || typeof options !== 'object' || Array.isArray(options)) bad('options must be an object containing title, strict, maxSourceLength, or labels.');
	for (const key of Reflect.ownKeys(options)) {
		if (key === 'title') {
			const v = options.title;
			if (typeof v !== 'string' || v.trim().length === 0 || v.length > 120) bad('title must be a non-empty string of at most 120 UTF-16 code units.');
			result.title = v;
		} else if (key === 'strict') {
			const v = options.strict;
			if (typeof v !== 'boolean') bad('strict must be true or false.');
			result.strict = v;
		} else if (key === 'maxSourceLength') {
			const v = options.maxSourceLength;
			if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 1_000_000) bad('maxSourceLength must be an integer from 1 through 1000000.');
			result.maxSourceLength = v;
		} else if (key === 'labels') {
			const v = options.labels;
			if (typeof v !== 'string' || !LABEL_MODES.has(v)) bad("labels must be 'both', 'value', 'id', or 'none'.");
			result.labels = v as SchematicLabelMode;
		} else bad(`${String(key)} is not an option; accepted keys are title, strict, maxSourceLength, labels.`);
	}
	return result;
}
