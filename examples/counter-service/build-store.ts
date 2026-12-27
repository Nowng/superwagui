// Build the counter-service example's spec store from specs-drafts.json.
//
// Usage (from the superwagui repo root, after pnpm install):
//   npx tsx examples/counter-service/build-store.ts <workspace>
//
// <workspace> must already contain specs-drafts.json and src/counter.js
// (the demo copies them there). The store root IS the workspace — wagui
// convention — so `spwg verify --store <workspace>` resolves citations and
// drift against the code. Every draft spec cites the extracted
// `createCounter` fact, so citation + drift verification pass honestly.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpecStore } from '../../packages/spec-core/src/store/store.js';
import { scanRepo } from '../../packages/spec-core/src/facts/scan.js';

const [workspace] = process.argv.slice(2);
if (!workspace) {
  console.error('usage: build-store.ts <workspace>');
  process.exit(2);
}
const draftsPath = join(workspace, 'specs-drafts.json');
const CITED = 'src/counter.js';

// Scan the workspace so specs can cite a REAL extracted fact.
scanRepo({ repoRoot: workspace, outPath: join(workspace, 'facts', 'facts.json') });
const facts = JSON.parse(readFileSync(join(workspace, 'facts', 'facts.json'), 'utf8')).facts;
const fn = facts.find((f) => f.kind === 'function' && f.name === 'createCounter' && f.file === CITED);
if (!fn) throw new Error(`scan found no createCounter fact in ${CITED}`);

const drafts = JSON.parse(readFileSync(draftsPath, 'utf8'));
const store = SpecStore.open(workspace, { sourceRoot: workspace, create: true });
for (const draft of drafts) {
  const ears = draft.ears.startsWith('When') ? 'event' : draft.ears.startsWith('If') ? 'unwanted' : 'ubiquitous';
  store.upsert(
    {
      id: draft.id,
      type: draft.type,
      ears,
      status: 'generated',
      nature: draft.nature,
      origin: draft.origin,
      confidence: 0.9,
      title: draft.title,
      sources: [
        { path: CITED, startLine: fn.startLine, endLine: fn.endLine, digest: fn.digest, certainty: 'static' },
      ],
      edges: [],
      review: [],
    },
    { body: `${draft.ears}\n\n${draft.body}`, by: 'counter-service-example' },
  );
}
store.close();
console.log(`store built: ${drafts.length} specs citing ${CITED}:${fn.startLine}-${fn.endLine}`);