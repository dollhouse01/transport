import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { expressApp, useApp } from './harness.js';

useApp();

test('API.md lists exactly the endpoints that exist', async () => {
  const doc = await readFile('contract/API.md', 'utf8');
  const written = [...doc.matchAll(/^\| `(GET|POST|PATCH|PUT|DELETE) (\/\S*)`/gm)].map((m) => `${m[1]} ${m[2]}`);
  const { stack } = expressApp().getHttpAdapter().getInstance().router as unknown as {
    stack: { route?: { path: string; methods: Record<string, boolean> } }[];
  };
  const real = stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${route.path.replace('/v1', '')}`) : [],
  );
  assert.deepEqual(written.sort(), real.filter((r) => !r.includes('/sandbox/')).sort());
});
