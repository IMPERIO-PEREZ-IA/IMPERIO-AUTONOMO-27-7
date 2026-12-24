# Adaptador PostgreSQL de IMPERIO BRAIN

## Alcance

Este adaptador implementa un almacén PostgreSQL inyectado. No crea conexiones, no lee variables de entorno, no conoce credenciales de Neon/Render y no se importa desde `server.js`. La aplicación deberá construir e inyectar un pool compatible con `pg` en una fase posterior y autorizada.

## Objetos aislados

La migración `migrations/001_create_imperio_brain.sql` prepara únicamente:

- `imperio_brain.tasks`: tareas, aprobación, estado, idempotencia, intentos y lease.
- `imperio_brain.task_events`: registro append-only de reclamaciones y eventos.

No modifica las 21 tablas auditadas en `public`. La migración está versionada y se entrega como SQL estático para revisión; no hay ejecutor automático.

## Concurrencia y seguridad

- `claimNext()` reclama una tarea en una transacción con `FOR UPDATE SKIP LOCKED`.
- El lease limita reclamaciones simultáneas y permite diseñar recuperación controlada.
- Las consultas usan parámetros; los campos actualizables pasan por una lista permitida.
- La clave de idempotencia tiene restricción única.
- El adaptador no ejecuta handlers ni acciones externas.
- La aprobación humana sigue siendo responsabilidad del motor; una tarea externa no debe entrar en cola ejecutable sin aprobación explícita.
- No hay scheduler, worker, endpoints HTTP ni publicación automática.

## Pruebas locales

Con Node.js 22 o superior:

```bash
node --test brain/postgres-store.test.js brain/engine.test.js
```

Las pruebas usan un pool simulado. No necesitan red, Neon, Render, credenciales ni una base real.

## Estado operativo

Preparado para revisión; todavía no está integrado al motor ni al servidor. No está conectado a Neon ni es apto para operación 24/7.

La instancia PostgreSQL auditada tenía plan gratuito con fecha de expiración indicada para el 13 de enero de 2027. Antes de cualquier integración real se debe verificar continuidad del servicio y confirmar el nombre de la variable de conexión sin revelar su valor.

## Aplicación futura

La migración no se debe ejecutar hasta recibir autorización separada para modificar la base. La conexión real, la integración del motor, la gestión de migraciones, la política de reintentos y la recuperación de leases requieren pruebas de integración y revisión de seguridad antes de cualquier despliegue.

No usar un rollback destructivo sobre una base con datos. Si se necesita revertir después de la aplicación, preparar una migración correctiva y preservar la evidencia/auditoría.
