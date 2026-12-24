import { test } from 'vitest';
test('says its limit', ({ task }) => { throw new Error(`${task.timeout} ms`); });
