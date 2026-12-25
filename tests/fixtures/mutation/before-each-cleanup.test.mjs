import { afterEach, beforeEach, test } from 'vitest';
/* The cleanup fails only because the setup never finished. */
let folder;
beforeEach(async () => { await new Promise(() => {}); folder = 'made'; }, 30);
afterEach(() => { folder.trim(); });
test('passes once it is set up', () => {});
