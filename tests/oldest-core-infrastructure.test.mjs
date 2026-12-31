import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * The lock holds the newest @schemd/core of the peer range, so every other gate runs on that one. A
 * host may have any core of the range (R-2.1.1). CI installs the oldest over the lock and runs the
 * gates that reach core a second time. These tests hold the three ways that run could pass without
 * meaning anything: on a version nobody derived from the range, on the locked core because the
 * install did nothing, and beside a Verify that does not wait for it.
 */

// Paths from this file, not the working directory, so the suite runs from anywhere.
const repository = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'Usage: node scripts/oldest-core.mjs [--installed]\n';
const peer = (range) => ({ peerDependencies: { '@schemd/core': range } });
const core = (version) => JSON.stringify({ name: '@schemd/core', version });

/** Runs the real script in a scratch package: `manifest` is its package.json, and `installed` the text
 * of the package.json of the core in its node_modules, when there is one. */
async function oldest({ manifest = peer('^1.4.0'), installed, args = [] }) {
	const directory = await mkdtemp(join(tmpdir(), 'circuitikz-oldest-core-'));
	try {
		await cp(join(repository, 'scripts/oldest-core.mjs'), join(directory, 'scripts/oldest-core.mjs'));
		await writeFile(join(directory, 'package.json'), JSON.stringify(manifest));
		if (installed !== undefined) {
			await mkdir(join(directory, 'node_modules/@schemd/core'), { recursive: true });
			await writeFile(join(directory, 'node_modules/@schemd/core/package.json'), installed);
		}
		// Run from another directory: the script finds the package from its own path.
		const result = spawnSync(process.execPath, [join(directory, 'scripts/oldest-core.mjs'), ...args], { cwd: tmpdir(), encoding: 'utf8', timeout: 30_000 });
		expect(result.error).toBeUndefined();
		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	} finally { await rm(directory, { force: true, recursive: true }); }
}

describe('the oldest core of the peer range', () => {
	it.each([
		['^1.4.0', '1.4.0'],
		['^1.5.1', '1.5.1'],
		['^1.10.12', '1.10.12'],
		['^2.0.0', '2.0.0'],
		['^0.3.7', '0.3.7'],
		['^10.0.0', '10.0.0']
	])('of %s is %s, printed alone on a line for the install to read', async (range, version) => {
		expect(await oldest({ manifest: peer(range) })).toEqual({ status: 0, stdout: `${version}\n`, stderr: '' });
	});

	it('does not depend on which core is installed', async () => {
		expect(await oldest({ installed: core('1.5.1') })).toEqual({ status: 0, stdout: '1.4.0\n', stderr: '' });
	});

	const refused = (shown) => ({ status: 1, stdout: '', stderr: `The peer range of @schemd/core is ${shown}; the oldest core is read from ^major.minor.patch alone.\n` });

	// A range the script cannot read is refused, not guessed at: a wrong floor would pass or fail for no reason.
	it.each([
		['a tilde range', '~1.4.0'],
		['a comparator', '>=1.4.0'],
		['two comparators', '>=1.4.0 <2'],
		['a bare version', '1.4.0'],
		['a caret with no patch', '^1.4'],
		['a caret with only a major', '^1'],
		['an x range', '^1.4.x'],
		['any version', '*'],
		['an empty range', ''],
		['two caret ranges', '^1.4.0 || ^2.0.0'],
		['a prerelease', '^1.4.0-beta.1'],
		['build metadata', '^1.4.0+build'],
		['a space before the range', ' ^1.4.0'],
		['a space after the range', '^1.4.0 '],
		['a line end after the range', '^1.4.0\n'],
		['a v before the version', '^v1.4.0'],
		['a major with a leading zero', '^01.4.0'],
		['a minor with a leading zero', '^1.04.0'],
		['a patch with a leading zero', '^1.4.00'],
		['a tag', 'latest'],
		['a workspace range', 'workspace:*'],
		['a number', 140],
		['nothing', null],
		['a list holding a caret range', ['^1.4.0']]
	])('is not named for %s', async (_, range) => {
		expect(await oldest({ manifest: peer(range) })).toEqual(refused(JSON.stringify(range)));
		// The check of what is installed refuses it the same way, whatever is installed.
		expect(await oldest({ manifest: peer(range), installed: core('1.4.0'), args: ['--installed'] })).toEqual(refused(JSON.stringify(range)));
	});

	it.each([
		['no peer dependencies', {}],
		['other peers only', { peerDependencies: { typescript: '^6.0.0' } }],
		['core as a development dependency only', { devDependencies: { '@schemd/core': '^1.4.0' } }]
	])('is not named for a package with %s', async (_, manifest) => {
		expect(await oldest({ manifest })).toEqual(refused('undefined'));
	});
});

describe('the check that the oldest core is the one installed', () => {
	it.each([
		['^1.4.0', '1.4.0'],
		['^1.5.1', '1.5.1'],
		['^1.10.12', '1.10.12']
	])('passes for %s with %s installed, and says so', async (range, version) => {
		expect(await oldest({ manifest: peer(range), installed: core(version), args: ['--installed'] }))
			.toEqual({ status: 0, stdout: `@schemd/core ${version} is installed, the oldest the peer range ${range} allows.\n`, stderr: '' });
	});

	// The run on the oldest core means nothing on any other: each of these must stop the job.
	it.each([
		['the core of the lock', '1.5.0'],
		['a later minor of the range', '1.5.1'],
		['the next patch', '1.4.1'],
		['a core older than the range', '1.3.1'],
		['a prerelease of the oldest', '1.4.0-beta.1'],
		['the oldest with build metadata', '1.4.0+build'],
		['a version that only starts as the oldest does', '1.4.01'],
		['a version that only ends as the oldest does', '11.4.0'],
		['the oldest behind a v', 'v1.4.0'],
		['the oldest behind a space', ' 1.4.0'],
		['the next major', '2.4.0']
	])('fails with %s installed, naming both versions', async (_, version) => {
		expect(await oldest({ installed: core(version), args: ['--installed'] }))
			.toEqual({ status: 1, stdout: '', stderr: `@schemd/core ${version} is installed; the oldest the peer range ^1.4.0 allows is 1.4.0.\n` });
	});

	// Each says what is wrong with the core in node_modules, so a broken install is not reported as a missing one.
	it.each([
		['no core installed', undefined, 'is not installed'],
		['a core whose package.json is empty', '', 'has a package.json that cannot be read'],
		['a core whose package.json is not JSON', 'version: 1.4.0', 'has a package.json that cannot be read'],
		['a core whose package.json is cut short', '{"version":"1.4.0"', 'has a package.json that cannot be read'],
		['a core whose package.json has no version', '{"name":"@schemd/core"}', 'has no version in its package.json'],
		['a core whose package.json is a list', '["1.4.0"]', 'has no version in its package.json'],
		['a core whose package.json is null', 'null', 'has no version in its package.json']
	])('fails with %s', async (_, installed, problem) => {
		expect(await oldest({ installed, args: ['--installed'] }))
			.toEqual({ status: 1, stdout: '', stderr: `@schemd/core ${problem}; the oldest the peer range ^1.4.0 allows is 1.4.0.\n` });
	});

	it('fails with a version that is the number the oldest reads as', async () => {
		expect(await oldest({ manifest: peer('^1.0.0'), installed: '{"version":1}', args: ['--installed'] }))
			.toEqual({ status: 1, stdout: '', stderr: '@schemd/core 1 is installed; the oldest the peer range ^1.0.0 allows is 1.0.0.\n' });
	});
});

describe('the arguments of the script', () => {
	it.each([
		['a misspelt flag', ['--install']],
		['the flag without its dashes', ['installed']],
		['the flag given a value', ['--installed=1.4.0']],
		['the flag in capitals', ['--INSTALLED']],
		['a version', ['1.4.0']],
		['an empty argument', ['']],
		['the flag twice', ['--installed', '--installed']],
		['the flag and a version', ['--installed', '1.4.0']],
		['a version and the flag', ['1.4.0', '--installed']]
	])('are refused for %s, before anything is read', async (_, args) => {
		// A package with no range and no core: only the arguments can be what stops it.
		expect(await oldest({ manifest: {}, args })).toEqual({ status: 2, stdout: '', stderr: USAGE });
	});
});

describe('the run of the gates on the oldest core, in CI', () => {
	/** Each job of the workflow, by its id, as the lines of its block. */
	const jobs = async () => {
		const text = await readFile(join(repository, '.github/workflows/ci.yml'), 'utf8');
		return Object.fromEntries(text.slice(text.indexOf('\njobs:\n') + 7).split(/\n(?=  [\w-]+:\n)/)
			.map((block) => [block.slice(2, block.indexOf(':')), block.split('\n').map((line) => line.trim())]));
	};
	const INSTALL = 'run: bun add --no-save "@schemd/core@$(node scripts/oldest-core.mjs)"';
	const REQUIRE = 'run: node scripts/oldest-core.mjs --installed';

	it('names the oldest core of this package', async () => {
		const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
		const result = spawnSync(process.execPath, [join(repository, 'scripts/oldest-core.mjs')], { cwd: tmpdir(), encoding: 'utf8', timeout: 30_000 });
		expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({ status: 0, stdout: `${manifest.peerDependencies['@schemd/core'].slice(1)}\n`, stderr: '' });
	});

	it('installs what the script names over the lock, without saving it, and requires it before any gate', async () => {
		const steps = (await jobs())['oldest-core'];
		expect(steps.indexOf('- run: bun ci')).toBeGreaterThan(-1);
		expect(steps.indexOf(INSTALL)).toBeGreaterThan(steps.indexOf('- run: bun ci'));
		expect(steps.indexOf(REQUIRE)).toBeGreaterThan(steps.indexOf(INSTALL));
		// No version is written in the job: it would outlive the range it was read from.
		expect(steps.join('\n')).not.toMatch(/@schemd\/core@\d/);
	});

	it.each([
		['the type-check', 'run: bun run check'],
		['the tests', 'run: bun run test'],
		['the fuzz contract', 'run: bun run test:fuzz:contract'],
		['the smoke test of the built package', 'run: bun run test:smoke']
	])('runs %s after the oldest core is required', async (_, gate) => {
		const steps = (await jobs())['oldest-core'];
		// Whole lines, so that `bun run test` is not found inside `bun run test:smoke`.
		expect(steps.indexOf(REQUIRE)).toBeGreaterThan(-1);
		expect(steps.indexOf(gate)).toBeGreaterThan(steps.indexOf(REQUIRE));
	});

	it('is waited for by Verify, which fails when it did not pass', async () => {
		const verify = (await jobs()).verify;
		expect(verify).toContain('needs: [consumer, oldest-core, mutants]');
		// Verify still runs when a job it needs failed, so that it is the required check that reports it.
		expect(verify).toContain('if: ${{ always() }}');
		const fail = verify.indexOf("if: needs.consumer.result != 'success' || needs.oldest-core.result != 'success' || needs.mutants.result != 'success'");
		expect(fail).toBeGreaterThan(-1);
		expect(verify[fail + 1]).toBe('run: exit 1');
	});

	it('leaves the other jobs on the core of the lock', async () => {
		const { 'oldest-core': oldest, ...others } = await jobs();
		expect(Object.keys(others)).toEqual(['consumer', 'mutants', 'verify', 'publish']);
		for (const steps of Object.values(others)) expect(steps.join('\n')).not.toContain('oldest-core.mjs');
	});
});
