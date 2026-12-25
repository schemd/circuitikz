import { test } from 'vitest';
/* A hook cannot be asked for its limit, so this reads the one vitest gives a hook that sets none. */
test('says its limit', ({ task }) => { throw new Error(`${task.timeout} ms, hooks ${globalThis.__vitest_worker__.config.hookTimeout} ms`); });
