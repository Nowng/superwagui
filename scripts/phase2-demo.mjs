// Phase 2 MCP demo: real round-trip against the superwagui built-in MCP server (stdio JSON-RPC).
// Usage: node scripts/phase2-demo.mjs [store-root]
//   store-root defaults to a fresh mkdtemp directory.
// Exit 0 = all rounds passed (prints PHASE2 DEMO PASS), 1 = any round failed.
//
// Server path: env SUPERWAGUI_MCP_SERVER, else
//   packages/spec-mcp/dist/index.js (the vendored built-in server)
//
// Negative-round behavior is asserted against the ACTUAL wagui source:
//  - bad id (e.g. 'Auth.Login') → parseSpecNode throws → MCP isError:true
//    (packages/spec-mcp/src/server.ts swg_spec_upsert handler; vendored from wagui).
//  - status:'confirmed' with zero sources → SpecStoreError transition_rejected
//    (packages/spec-core/src/store/store.ts upsert gate; vendored from wagui) → MCP isError:true.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_SERVER = new URL('../packages/spec-mcp/dist/index.js', import.meta.url).pathname;
const serverPath = process.env.SUPERWAGUI_MCP_SERVER ?? DEFAULT_SERVER;

function fail(msg) {
  console.error(`DEMO FAIL: ${msg}`);
  process.exit(1);
}

if (!existsSync(serverPath)) {
  fail(
    `superwagui MCP server not found at ${serverPath}. ` +
      'Set the SUPERWAGUI_MCP_SERVER environment variable to the server entry path.',
  );
}

const storeRoot = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'superwagui-demo-'));

const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
child.stderr.on('data', () => {}); // server logs "[superwagui-mcp] listening on stdio" to stderr

const rl = createInterface({ input: child.stdout });
const pending = new Map(); // id -> {resolve, reject}
let nextId = 1;

rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return; // ignore non-JSON noise
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve } = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg);
  }
});

function request(method, params) {
  const id = nextId++;
  const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    child.stdin.write(`${body}\n`);
  });
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}

// Parse a tools/call result: MCP wraps tool output as {content:[{type:'text',text}]}.
function toolPayload(result) {
  const text = result?.content?.[0]?.text ?? '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(name, args) {
  const res = await request('tools/call', { name, arguments: args });
  if (res.error) fail(`tools/call ${name} returned JSON-RPC error: ${JSON.stringify(res.error)}`);
  return res.result;
}

function assert(cond, msg) {
  if (!cond) fail(msg);
  console.log(`  ok: ${msg}`);
}

function specNode(id, title, status) {
  return {
    id,
    title,
    type: 'requirement',
    ears: null, // SpecNodeSchema requires `ears` (nullable): repo/wagui/packages/core/src/models/spec.ts:71
    status,
    nature: 'technical',
    origin: 'explicit',
    confidence: 0.5,
    sources: [],
    edges: [],
    review: [],
  };
}

async function main() {
  // Handshake
  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'superwagui-demo', version: '0.1.0' },
  });
  if (init.error) fail(`initialize failed: ${JSON.stringify(init.error)}`);
  notify('notifications/initialized', {});
  console.log('handshake ok');

  console.log(`store root: ${storeRoot}`);

  // Round 1: open store
  const open = toolPayload(await callTool('swg_store_open', { root: storeRoot, create: true }));
  assert(open.ok === true, 'swg_store_open returned ok:true');
  assert(open.specCount === 0, 'fresh store has specCount 0');

  // Round 2: upsert two specs
  for (const [id, title] of [
    ['demo.auth.login', 'successful login creates a session'],
    ['demo.auth.lockout', 'account lockout after consecutive failures'],
  ]) {
    const up = toolPayload(
      await callTool('swg_spec_upsert', {
        node: specNode(id, title, 'generated'),
        note: 'phase2 demo',
      }),
    );
    assert(up.created === true, `swg_spec_upsert ${id} created:true`);
  }

  // Round 3: query by status
  const queryResult = await callTool('swg_spec_query', { status: ['generated'] });
  const nodes = toolPayload(queryResult);
  assert(Array.isArray(nodes) && nodes.length >= 2, 'swg_spec_query returned >=2 nodes');
  const ids = new Set(nodes.map((n) => n.id));
  assert(ids.has('demo.auth.login') && ids.has('demo.auth.lockout'), 'both demo ids present in query result');

  // Round 4 (negative): store must reject illegal nodes — hard-track enforcement.
  const badId = await callTool('swg_spec_upsert', {
    node: specNode('Auth.Login', 'bad id must be rejected', 'generated'),
  });
  assert(badId.isError === true, `hard-track check: store rejected the illegal id (isError:true, ${badId.content?.[0]?.text?.slice(0, 80) ?? ''})`);

  const confirmedNoSource = await callTool('swg_spec_upsert', {
    node: specNode('demo.auth.confirmed-no-source', 'cannot be confirmed without citations', 'confirmed'),
  });
  assert(
    confirmedNoSource.isError === true,
    `hard-track check: status:confirmed without sources rejected (isError:true)`,
  );

  // Re-query to confirm the negative cases left no residue.
  const after = toolPayload(await callTool('swg_spec_query', { status: ['generated'] }));
  assert(after.length === 2, 'rejected nodes left no residue (still exactly 2 generated specs)');

  console.log('PHASE2 DEMO PASS');
  child.kill();
  process.exit(0);
}

main().catch((err) => fail(String(err)));