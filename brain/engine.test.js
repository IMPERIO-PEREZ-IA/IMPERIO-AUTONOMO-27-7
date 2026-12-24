const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrainEngine } = require('./engine');

test('las tareas nuevas esperan aprobación humana', async () => {
  const brain = createBrainEngine();
  const task = await brain.enqueue({
    type: 'draft.create',
    effect: 'internal',
    idempotencyKey: 'draft-test-0001',
    payload: { topic: 'Prueba' }
  });
  assert.equal(task.state, 'pending_approval');
  assert.equal((await brain.runNext()), null);
});

test('la clave de idempotencia evita duplicados', async () => {
  const brain = createBrainEngine();
  const input = { type: 'draft.create', effect: 'internal', idempotencyKey: 'same-task-key-01' };
  const first = await brain.enqueue(input);
  const second = await brain.enqueue(input);
  assert.equal(first.id, second.id);
});

test('las tareas externas requieren aprobación explícita', async () => {
  const brain = createBrainEngine();
  const task = await brain.enqueue({
    type: 'social.publish',
    effect: 'external',
    idempotencyKey: 'social-publish-001'
  });
  await assert.rejects(() => brain.approve(task.id, { approvedBy: 'owner' }), /autorización explícita/);
  const approved = await brain.approve(task.id, { approvedBy: 'owner', approveExternal: true });
  assert.equal(approved.state, 'queued');
  assert.equal(approved.approval.externalActionApproved, true);
});

test('solo ejecuta tipos con manejador registrado', async () => {
  const brain = createBrainEngine({ handlers: { 'draft.create': async payload => ({ title: payload.title }) } });
  const task = await brain.enqueue({
    type: 'draft.create',
    effect: 'internal',
    idempotencyKey: 'draft-run-test-01',
    payload: { title: 'Borrador' }
  });
  await brain.approve(task.id, { approvedBy: 'owner' });
  const finished = await brain.runNext();
  assert.equal(finished.state, 'succeeded');
  assert.deepEqual(finished.result, { title: 'Borrador' });
});

test('el estado deja claro que no hay scheduler ni persistencia duradera', () => {
  const status = createBrainEngine().status();
  assert.equal(status.schedulerEnabled, false);
  assert.equal(status.persistence, 'memory-only');
  assert.equal(status.enabled, false);
});
