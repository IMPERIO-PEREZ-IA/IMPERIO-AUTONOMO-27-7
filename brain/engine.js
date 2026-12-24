const TERMINAL_STATES = new Set(['succeeded', 'failed']);
const TASK_STATES = new Set(['pending_approval', 'queued', 'running', ...TERMINAL_STATES]);

function makeId() {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

class InMemoryTaskStore {
  constructor() {
    this.tasks = new Map();
    this.idempotency = new Map();
  }

  async create(task) {
    if (this.idempotency.has(task.idempotencyKey)) {
      return this.tasks.get(this.idempotency.get(task.idempotencyKey));
    }
    this.tasks.set(task.id, task);
    this.idempotency.set(task.idempotencyKey, task.id);
    return task;
  }

  async get(id) {
    return this.tasks.get(id) ?? null;
  }

  async list() {
    return [...this.tasks.values()];
  }

  async update(id, patch) {
    const current = this.tasks.get(id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.tasks.set(id, next);
    return next;
  }
}

function assertTask(task) {
  if (!task || typeof task !== 'object') throw new TypeError('La tarea debe ser un objeto.');
  if (typeof task.type !== 'string' || !/^[a-z][a-z0-9_.-]{1,79}$/.test(task.type)) {
    throw new TypeError('Tipo de tarea no válido.');
  }
  if (typeof task.idempotencyKey !== 'string' || task.idempotencyKey.trim().length < 8 || task.idempotencyKey.length > 160) {
    throw new TypeError('Se requiere una clave de idempotencia válida.');
  }
  if (task.effect !== 'internal' && task.effect !== 'external') {
    throw new TypeError('effect debe ser internal o external.');
  }
  if (task.payload !== undefined && (task.payload === null || typeof task.payload !== 'object' || Array.isArray(task.payload))) {
    throw new TypeError('payload debe ser un objeto JSON.');
  }
}

function createBrainEngine({ store = new InMemoryTaskStore(), handlers = {}, clock = () => new Date() } = {}) {
  let running = false;

  return {
    async enqueue(input) {
      assertTask(input);
      const now = clock().toISOString();
      const task = {
        id: makeId(),
        type: input.type,
        payload: input.payload ?? {},
        effect: input.effect,
        idempotencyKey: input.idempotencyKey,
        state: 'pending_approval',
        approval: null,
        result: null,
        error: null,
        createdAt: now,
        updatedAt: now
      };
      return store.create(task);
    },

    async approve(id, { approveExternal = false, approvedBy } = {}) {
      if (typeof approvedBy !== 'string' || !approvedBy.trim()) {
        throw new Error('La aprobación debe identificar al aprobador.');
      }
      const task = await store.get(id);
      if (!task) throw new Error('Tarea no encontrada.');
      if (task.state !== 'pending_approval') throw new Error('La tarea no está pendiente de aprobación.');
      if (task.effect === 'external' && approveExternal !== true) {
        throw new Error('La tarea externa requiere autorización explícita para esa acción.');
      }
      return store.update(id, {
        state: 'queued',
        approval: {
          approved: true,
          approvedBy: approvedBy.trim(),
          approvedAt: clock().toISOString(),
          externalActionApproved: task.effect === 'external' && approveExternal === true
        }
      });
    },

    async runNext() {
      if (running) throw new Error('El motor ya está ejecutando una tarea.');
      running = true;
      try {
        const tasks = await store.list();
        const task = tasks.find(item => item.state === 'queued');
        if (!task) return null;

        if (!task.approval?.approved) {
          await store.update(task.id, { state: 'failed', error: 'La tarea no tiene aprobación válida.' });
          return store.get(task.id);
        }
        if (task.effect === 'external' && task.approval.externalActionApproved !== true) {
          await store.update(task.id, { state: 'failed', error: 'Falta autorización explícita para la acción externa.' });
          return store.get(task.id);
        }

        const handler = handlers[task.type];
        if (typeof handler !== 'function') {
          await store.update(task.id, { state: 'failed', error: 'No existe un manejador registrado para este tipo.' });
          return store.get(task.id);
        }

        await store.update(task.id, { state: 'running', startedAt: clock().toISOString() });
        try {
          const result = await handler(task.payload, { taskId: task.id, approval: task.approval });
          await store.update(task.id, {
            state: 'succeeded',
            result: result ?? null,
            finishedAt: clock().toISOString()
          });
        } catch (error) {
          await store.update(task.id, {
            state: 'failed',
            error: String(error?.message || 'Error de ejecución').slice(0, 500),
            finishedAt: clock().toISOString()
          });
        }
        return store.get(task.id);
      } finally {
        running = false;
      }
    },

    async getTask(id) {
      return store.get(id);
    },

    async listTasks() {
      return store.list();
    },

    status() {
      return {
        enabled: false,
        executionMode: 'manual-only',
        persistence: store instanceof InMemoryTaskStore ? 'memory-only' : 'adapter-defined',
        schedulerEnabled: false,
        externalActionsEnabled: false,
        note: 'Núcleo experimental aislado. No se inicia automáticamente ni realiza acciones externas.'
      };
    }
  };
}

module.exports = { createBrainEngine, InMemoryTaskStore, TASK_STATES };
