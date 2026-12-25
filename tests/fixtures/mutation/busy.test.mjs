import { beforeEach, test } from 'vitest';
/* Sets up at once, except on a machine too busy for it. */
beforeEach(() => process.env.BUSY_FIXTURE ? new Promise(() => {}) : undefined, 1_000);
test('always passes', () => {});
