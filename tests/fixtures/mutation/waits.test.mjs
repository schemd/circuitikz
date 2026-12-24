import { test } from 'vitest';
test('waits for ever, with no limit of its own', () => new Promise(() => {}));
