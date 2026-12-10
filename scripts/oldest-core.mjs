/**
 * Name the oldest @schemd/core the peer range allows, or check that it is the one installed.
 *
 * The lock holds the newest core of the range, so every gate runs on that one. A host may have any
 * core of the range, and the oldest is the one a change outgrows without anybody noticing. CI
 * installs it over the lock, saving nothing, and runs the gates that reach core a second time:
 *
 *   bun add --no-save "@schemd/core@$(node scripts/oldest-core.mjs)"
 *   node scripts/oldest-core.mjs --installed
 *
 * The version is read from package.json, so it moves with the range. The check exits non-zero
 * unless that version is the one in node_modules, so the second run cannot pass on the core of the
 * lock because the install did nothing. `bun ci` puts the core of the lock back.
 */
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--installed')) {
	console.error('Usage: node scripts/oldest-core.mjs [--installed]');
	process.exit(2);
}

/* Paths from this file, so the answer does not depend on the working directory. */
const read = async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
const range = (await read('package.json')).peerDependencies?.['@schemd/core'];
/* A caret range of one full version starts at that version. Any other range is refused, not guessed at. */
const oldest = typeof range === 'string' ? /^\^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(range)?.[1] : undefined;
if (oldest === undefined) {
	console.error(`The peer range of @schemd/core is ${JSON.stringify(range)}; the oldest core is read from ^major.minor.patch alone.`);
	process.exit(1);
}

if (args.length === 0) console.log(oldest);
else {
	let problem;
	const version = await read('node_modules/@schemd/core/package.json').then((json) => json?.version, (error) => {
		problem = error.code === 'ENOENT' ? 'is not installed' : 'has a package.json that cannot be read';
	});
	if (version !== oldest) {
		console.error(`@schemd/core ${problem ?? (version === undefined ? 'has no version in its package.json' : `${version} is installed`)}; the oldest the peer range ${range} allows is ${oldest}.`);
		process.exit(1);
	}
	console.log(`@schemd/core ${oldest} is installed, the oldest the peer range ${range} allows.`);
}
