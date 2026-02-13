import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sourcePath = path.resolve('excalix/canvas-server/src/index.ts');
const outputPath = path.resolve('src/main/tools/schema.generated.json');

const source = readFileSync(sourcePath, 'utf8');
const names = [...source.matchAll(/name:\s*'([a-z0-9_]+)'/g)].map((m) => m[1]);
const unique = [...new Set(names)].sort();

writeFileSync(
  outputPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      tools: unique
    },
    null,
    2
  )
);

console.log(`Generated ${unique.length} tool names -> ${outputPath}`);
