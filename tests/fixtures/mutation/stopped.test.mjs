import { isMainThread } from 'node:worker_threads';
import { test } from 'vitest';
// Vitest is the parent of a test in a process of its own, and the process itself of one in a thread.
test('something else kills vitest', () => { process.kill(isMainThread ? process.ppid : process.pid, 'SIGKILL'); });
