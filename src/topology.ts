import type { SchematicNetlist } from '@schemd/core';
import type { CircuitConnectivity } from './types.js';

/** Canonical connectivity of a schemd netlist, junctions left out. A port that no connection reaches is a net of its own (R-6.2). */
export function connectivityOf(netlist: SchematicNetlist): CircuitConnectivity {
	const junctions = new Set<string>();
	for (const node of netlist.nodes) if (node.kind === 'junction') junctions.add(node.id);
	const nets: string[][] = [], reached = new Set<string>();
	for (const net of netlist.nets) {
		const group: string[] = [];
		for (const { componentId, port } of net.terminals) {
			if (junctions.has(componentId)) continue;
			const key = `${componentId}.${port}`;
			group.push(key); reached.add(key);
		}
		nets.push(group);
	}
	// core builds nets from connections only, so the ports it leaves out come from each node's own list.
	for (const node of netlist.nodes) {
		if (!junctions.has(node.id)) for (const port of node.ports) {
			const key = `${node.id}.${port}`;
			if (!reached.has(key)) nets.push([key]);
		}
	}
	return canonical(nets);
}

/** Sort each net and then the nets, by code unit rather than locale, dropping empty nets. */
export function canonical(nets: readonly (readonly string[])[]): CircuitConnectivity {
	return nets
		.filter((net) => net.length > 0)
		.map((net) => net.length === 1 ? [net[0]!] : [...new Set(net)].sort(compare))
		.sort((left, right) => compare(left.join('\n'), right.join('\n')));
}

/** The first difference between two connectivities, as a sentence, or `undefined` when equal. */
export function connectivityDifference(expected: CircuitConnectivity, actual: CircuitConnectivity): string | undefined {
	const netOf = (nets: CircuitConnectivity): Map<string, string> => {
		const owner = new Map<string, string>();
		for (const net of canonical(nets)) for (const terminal of net) owner.set(terminal, net.join(', '));
		return owner;
	};
	const wanted = netOf(expected), found = netOf(actual);
	for (const [terminal, net] of wanted) {
		const other = found.get(terminal);
		if (other === undefined) return `${terminal} should be connected to ${net}, but is not connected at all.`;
		if (other !== net) return `${terminal} should be on the net {${net}}, but is on {${other}}.`;
	}
	for (const [terminal, net] of found) {
		if (!wanted.has(terminal)) return `${terminal} is connected to {${net}}, but should not be connected.`;
	}
	return undefined;
}

const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
