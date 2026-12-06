// Regenerate the non-sensitive operation inventory from a supplied Maia specification.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { implemented } from '../maia/operations.mjs';
const yaml = createRequire(import.meta.url)('js-yaml');
const bytes = readFileSync(process.argv[2]);
const spec = yaml.load(bytes);
if (spec.info.title !== 'Maia Edge Cloud Services') throw new Error('Unexpected API contract');
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item).filter(([method]) => /^(get|post|put|patch|delete)$/.test(method))
    .map(([method, op]) => {
      const key = method.toUpperCase() + ' ' + path;
      return { key, operationId: op.operationId ?? null, status: implemented.has(key) ? 'implemented-not-live-verified' : 'pending' };
    }));
for (const key of implemented) if (!operations.some(op => op.key === key)) throw new Error('Route missing from contract: ' + key);
writeFileSync(new URL('../maia/coverage.json', import.meta.url), JSON.stringify({
  title: spec.info.title, version: spec.info.version, sha256: createHash('sha256').update(bytes).digest('hex'),
  paths: Object.keys(spec.paths).length, operations,
}, null, 2) + '\n');
