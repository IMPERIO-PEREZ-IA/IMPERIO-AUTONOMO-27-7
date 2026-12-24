# IMPERIO BRAIN — núcleo experimental

Este directorio contiene un primer núcleo aislado para organizar tareas. Todavía no está conectado al servidor HTTP, a Render, a una base de datos ni a un planificador.

## Estado de esta etapa

- Cola en memoria para pruebas locales.
- Registro explícito de manejadores permitidos por tipo de tarea.
- Idempotencia básica dentro del almacenamiento en memoria.
- Estados: `pending_approval`, `queued`, `running`, `succeeded`, `failed`.
- Aprobación humana obligatoria antes de ejecutar.
- Las tareas con efectos externos requieren una aprobación explícita adicional.
- Ejecución manual de una tarea por llamada a `runNext()`.
- Sin ejecución automática, reintentos automáticos, publicación ni conexiones externas.

## Ejecutar pruebas

Con Node.js 22 o superior:

```bash
node --test brain/engine.test.js
```

## Ejemplo de integración local

```js
const { createBrainEngine } = require('./brain/engine');

const brain = createBrainEngine({
  handlers: {
    'draft.create': async ({ topic }) => ({ draft: 'Borrador para: ' + topic })
  }
});

const task = await brain.enqueue({
  type: 'draft.create',
  effect: 'internal',
  idempotencyKey: 'draft-topic-0001',
  payload: { topic: 'Noticias de tecnología' }
});

await brain.approve(task.id, { approvedBy: 'owner' });
const result = await brain.runNext();
```

## Próximas etapas técnicas

1. Diseñar e implementar un adaptador de persistencia duradera tras inspeccionar el esquema y las dependencias de la base de datos existente.
2. Añadir recuperación de tareas interrumpidas, leases, límites de concurrencia y política de reintentos idempotentes.
3. Añadir un scheduler desactivado por defecto, con zona horaria y ventanas de ejecución explícitas.
4. Integrar autenticación y autorización del propietario en endpoints separados.
5. Incorporar auditoría, límites de coste y controles de aprobación por acción.
6. Añadir pruebas de integración y despliegue de prueba únicamente después de aprobación independiente.

## Límites de seguridad

- No guardar secretos, tokens ni credenciales dentro de tareas o del repositorio.
- No ejecutar código arbitrario indicado en el payload.
- No publicar, enviar mensajes ni modificar sistemas externos sin autorización explícita por tarea.
- No habilitar el scheduler ni la ejecución en segundo plano por defecto.
- La implementación actual usa memoria del proceso: los trabajos se pierden al reiniciar. No es adecuada para producción ni para operación 24/7.


## Adaptador PostgreSQL (preparado, no conectado)

Consulta [POSTGRES-ADAPTER.md](./POSTGRES-ADAPTER.md) para el contrato del adaptador, el esquema aislado y los límites operativos. El adaptador requiere un pool PostgreSQL inyectado; no lee secretos ni abre conexiones por sí mismo. La migración SQL está preparada para revisión, pero no se ha ejecutado. Las pruebas del adaptador usan un pool simulado y se ejecutan mediante GitHub Actions en esta rama.
