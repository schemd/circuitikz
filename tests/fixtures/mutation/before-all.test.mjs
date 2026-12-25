import { beforeAll, test } from 'vitest';
beforeAll(() => new Promise(() => {}), 30);
test('is never reached', () => {});
