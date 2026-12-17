import { expect, it } from 'vitest';

import { convertCircuitikz } from '../src/index.js';

/**
 * R-2.2.1: the output depends on the arguments only, not on what the host put on Object.prototype.
 * Vitest runs each test file in its own worker, and the property is removed before anything else runs,
 * so the change stays inside this file.
 */
const input = (name: string) => `\\begin{circuitikz}\\draw (0,0) to[${name}] (2,0);\\end{circuitikz}`;
const NAMES = ['R', 'american resistor', 'european resistor', 'C', 'battery1'];

it('an inherited standard on Object.prototype changes no conversion (R-2.2.1, R-6.4)', () => {
	const clean = NAMES.map((name) => convertCircuitikz(input(name)));
	Object.defineProperty(Object.prototype, 'standard', { value: 'iec', writable: true, configurable: true });
	let polluted;
	try {
		polluted = NAMES.map((name) => convertCircuitikz(input(name)));
	} finally {
		delete (Object.prototype as { standard?: unknown }).standard;
	}
	expect(polluted).toEqual(clean);
});

it('an inherited W on Object.prototype does not make to[rmeter, t=W] a meter (R-2.2.1, R-6.4)', () => {
	Object.defineProperty(Object.prototype, 'W', { value: {}, writable: true, configurable: true });
	let result;
	try {
		result = convertCircuitikz(input('rmeter, t=W'));
	} finally {
		delete (Object.prototype as { W?: unknown }).W;
	}
	expect(result.ok).toBe(false);
	expect(result.diagnostics.map((d) => d.code)).toEqual(['unsupported']);
});
