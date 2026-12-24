'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PostgresTaskStore } = require('./postgres-store');

function makePool({ query, clientQuery } = {}) {
  const calls = [];
  const clientCalls = [];
  const client = {
    async query(sql, params = []) {
      clientCalls.push({ sql, params });
      return clientQuery ? clientQuery(sql, params) : { rows: [] };
    },
    release() { clientCalls.push({ sql: 'RELEASE', params: [] }); }
  };
  return {
    calls, clientCalls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      return query ? query(sql, params) : { rows: [] };
    },
    async connect() { return client; }
  };
}

const row = {
  id: 'task-1', task_type: 'draft.create', payload: { title: 'Demo' }, effect: 'internal',
  idempotency_key: 'idempotency-0001', state: 'pending_approval', approval: null,
  result: null, error: null, attempts: 0, lease_owner: null, lease_until: null,
  created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-01T00:00:00Z'),
  started_at: null, finished_at: null
};

test('store requires an injected pg-compatible pool and never reads environment variables', () => {
  assert.throws(() => new PostgresTaskStore(), /pool PostgreSQL/);
  assert.throws(() => new PostgresTaskStore({ pool: { query() {} } }), /pool PostgreSQL/);
});

test('create uses parameterized SQL and returns normalized task', async () => {
  const pool = makePool({ query: async () => ({ rows: [row] }) });
  const store = new PostgresTaskStore({ pool });
  const created = await store.create({
    id: 'task-1', type: 'draft.create', payload: { title: 'Demo' }, effect: 'internal',
    idempotencyKey: 'idempotency-0001', state: 'pending_approval'
  });
  assert.equal(created.id, 'task-1');
  assert.equal(created.type, 'draft.create');
  assert.match(pool.calls[0].sql, /ON CONFLICT \(idempotency_key\) DO NOTHING/);
  assert.deepEqual(pool.calls[0].params.slice(0, 2), ['task-1', 'draft.create']);
  assert.equal(pool.calls[0].sql.includes('idempotency-0001'), false);
});

test('idempotency conflict returns the existing task', async () => {
  const pool = makePool({ query: async (_sql, params) => params[0] === 'idempotency-0001' ? { rows: [row] } : { rows: [] } });
  const store = new PostgresTaskStore({ pool });
  const result = await store.create({ id: 'new-id', type: 'draft.create', effect: 'internal', idempotencyKey: 'idempotency-0001' });
  assert.equal(result.id, 'task-1');
  assert.equal(pool.calls.length, 2);
});

test('claimNext uses transaction, SKIP LOCKED, lease and increments attempts', async () => {
  const pool = makePool({ clientQuery: async sql => ({ rows: sql.includes('RETURNING task.*') ? [{ ...row, state: 'running', attempts: 1, lease_owner: 'worker-a' }] : [] }) });
  const store = new PostgresTaskStore({ pool, leaseSeconds: 90 });
  const claimed = await store.claimNext({ workerId: 'worker-a' });
  assert.equal(claimed.state, 'running');
  assert.equal(claimed.leaseOwner, 'worker-a');
  const sql = pool.clientCalls.map(x => x.sql).join('\n');
  assert.match(sql, /BEGIN/);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(sql, /lease_until/);
  assert.match(sql, /COMMIT/);
  assert.equal(pool.clientCalls.at(-1).sql, 'RELEASE');
});

test('claimNext rolls back on database error and validates worker id', async () => {
  const pool = makePool({ clientQuery: async sql => { if (sql.includes('WITH candidate')) throw new Error('db down'); return { rows: [] }; } });
  const store = new PostgresTaskStore({ pool });
  await assert.rejects(() => store.claimNext({ workerId: 'worker-a' }), /db down/);
  assert.ok(pool.clientCalls.some(x => x.sql === 'ROLLBACK'));
  await assert.rejects(() => store.claimNext({ workerId: '' }), /workerId/);
});

test('update allowlists columns and rejects invalid states', async () => {
  const pool = makePool({ query: async () => ({ rows: [row] }) });
  const store = new PostgresTaskStore({ pool });
  await assert.rejects(() => store.update('task-1', { state: 'arbitrary-sql' }), /Estado/);
  await store.update('task-1', { state: 'queued', approval: { approved: true } });
  assert.match(pool.calls[0].sql, /approval = \$3::jsonb/);
  assert.equal(pool.calls[0].sql.includes('arbitrary-sql'), false);
});

test('list clamps requested limit and uses a parameter', async () => {
  const pool = makePool();
  const store = new PostgresTaskStore({ pool, maxListLimit: 50 });
  await store.list({ limit: 99999 });
  assert.deepEqual(pool.calls[0].params, [50]);
  assert.match(pool.calls[0].sql, /LIMIT \$1/);
});
