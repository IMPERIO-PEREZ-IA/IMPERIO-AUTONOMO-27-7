'use strict';

const TASK_STATES = new Set(['pending_approval', 'queued', 'running', 'succeeded', 'failed']);
const PATCH_COLUMNS = Object.freeze({
  state: 'state',
  approval: 'approval',
  result: 'result',
  error: 'error',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
  leaseOwner: 'lease_owner',
  leaseUntil: 'lease_until',
  attempts: 'attempts'
});

function assertPool(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('Se requiere un pool PostgreSQL compatible con pg.');
  }
}

function mapTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.task_type,
    payload: row.payload,
    effect: row.effect,
    idempotencyKey: row.idempotency_key,
    state: row.state,
    approval: row.approval,
    result: row.result,
    error: row.error,
    attempts: row.attempts,
    leaseOwner: row.lease_owner,
    leaseUntil: row.lease_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at
  };
}

class PostgresTaskStore {
  constructor({ pool, leaseSeconds = 120, maxListLimit = 1000 } = {}) {
    assertPool(pool);
    if (!Number.isInteger(leaseSeconds) || leaseSeconds < 10 || leaseSeconds > 3600) {
      throw new RangeError('leaseSeconds debe estar entre 10 y 3600.');
    }
    this.pool = pool;
    this.leaseSeconds = leaseSeconds;
    this.maxListLimit = maxListLimit;
  }

  async create(task) {
    const result = await this.pool.query(
      `INSERT INTO imperio_brain.tasks
        (id, task_type, payload, effect, idempotency_key, state)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [task.id, task.type, JSON.stringify(task.payload ?? {}), task.effect, task.idempotencyKey, task.state || 'pending_approval']
    );
    if (result.rows[0]) return mapTask(result.rows[0]);
    const existing = await this.pool.query(
      'SELECT * FROM imperio_brain.tasks WHERE idempotency_key = $1',
      [task.idempotencyKey]
    );
    return mapTask(existing.rows[0]);
  }

  async get(id) {
    const result = await this.pool.query('SELECT * FROM imperio_brain.tasks WHERE id = $1', [id]);
    return mapTask(result.rows[0]);
  }

  async list({ limit = 200 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), this.maxListLimit);
    const result = await this.pool.query(
      'SELECT * FROM imperio_brain.tasks ORDER BY created_at ASC LIMIT $1',
      [safeLimit]
    );
    return result.rows.map(mapTask);
  }

  async update(id, patch) {
    const entries = Object.entries(patch).filter(([key]) => PATCH_COLUMNS[key]);
    if (!entries.length) return this.get(id);
    if (patch.state && !TASK_STATES.has(patch.state)) throw new TypeError('Estado de tarea no válido.');
    const values = [id];
    const sets = entries.map(([key, value]) => {
      values.push(['approval', 'result'].includes(key) && value !== null ? JSON.stringify(value) : value);
      const column = PATCH_COLUMNS[key];
      return `${column} = $${values.length}${['approval', 'result'].includes(key) ? '::jsonb' : ''}`;
    });
    sets.push('updated_at = NOW()');
    const result = await this.pool.query(
      `UPDATE imperio_brain.tasks SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );
    return mapTask(result.rows[0]);
  }

  // Atomic multi-worker claim. A task is never claimed by two workers at once.
  async claimNext({ workerId }) {
    if (typeof workerId !== 'string' || !workerId.trim() || workerId.length > 120) {
      throw new TypeError('workerId es obligatorio y debe tener como máximo 120 caracteres.');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `WITH candidate AS (
           SELECT id FROM imperio_brain.tasks
           WHERE state = 'queued'
             AND (lease_until IS NULL OR lease_until < NOW())
           ORDER BY created_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         UPDATE imperio_brain.tasks AS task
         SET state = 'running',
             lease_owner = $1,
             lease_until = NOW() + ($2 * INTERVAL '1 second'),
             attempts = attempts + 1,
             started_at = COALESCE(started_at, NOW()),
             updated_at = NOW()
         FROM candidate
         WHERE task.id = candidate.id
         RETURNING task.*`,
        [workerId.trim(), this.leaseSeconds]
      );
      if (result.rows[0]) {
        await client.query(
          `INSERT INTO imperio_brain.task_events (task_id, event_type, actor, details)
           VALUES ($1, 'claimed', $2, $3::jsonb)`,
          [result.rows[0].id, workerId.trim(), JSON.stringify({ leaseSeconds: this.leaseSeconds })]
        );
      }
      await client.query('COMMIT');
      return mapTask(result.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async recordEvent({ taskId, eventType, actor, details = {} }) {
    const result = await this.pool.query(
      `INSERT INTO imperio_brain.task_events (task_id, event_type, actor, details)
       VALUES ($1, $2, $3, $4::jsonb) RETURNING id, task_id, event_type, actor, details, created_at`,
      [taskId, eventType, actor, JSON.stringify(details)]
    );
    return result.rows[0] || null;
  }
}

module.exports = { PostgresTaskStore, mapTask };
