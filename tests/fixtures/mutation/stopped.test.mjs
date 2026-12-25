import { test } from 'vitest';
test('something else kills vitest', () => { process.kill(process.ppid, 'SIGKILL'); });
