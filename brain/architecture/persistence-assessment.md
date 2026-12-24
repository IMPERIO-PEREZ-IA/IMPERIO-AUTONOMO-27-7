# IMPERIO BRAIN — evaluación de persistencia

Fecha de revisión: 2026-12-24

## Hallazgos verificados en `main`

- El repositorio contiene `server.js`, `package.json`, `index.html` y `README.md`.
- `package.json` declara únicamente `@aws-sdk/client-s3`; no declara cliente PostgreSQL, Neon, SQLite ni ORM.
- `server.js` configura HTTP, autenticación del propietario mediante variables de entorno, proveedor de IA y Cloudflare R2. No contiene conexión SQL ni operaciones de base de datos.
- No se encontró una carpeta de migraciones ni un esquema SQL en el árbol raíz revisado.
- El almacenamiento R2 es almacenamiento de objetos; no sustituye la persistencia transaccional necesaria para la cola de tareas.

## Estado del núcleo experimental

La rama `feature/imperio-brain-core` contiene una cola en memoria y un motor manual con aprobación. No está conectado al servidor, a una base de datos ni a un scheduler. Las tareas se pierden al reiniciar el proceso.

## Decisión técnica pendiente

No se debe crear una base de datos nueva ni asumir un proveedor. Antes de implementar el adaptador duradero hay que identificar, mediante inspección autorizada de solo lectura:

1. Qué instancia PostgreSQL/Neon existente está autorizada para compartir IMPERIO AUTÓNOMO.
2. Qué esquemas y tablas ya existen y qué proyectos los utilizan.
3. Qué mecanismo de conexión está previsto en el entorno de Render (solo nombres de variables; nunca imprimir valores secretos).
4. Qué política de retención y separación de datos debe aplicarse a las tareas de BRAIN.

## Diseño recomendado para la siguiente fase

- Adaptador PostgreSQL inyectado al motor; no acoplar el motor a credenciales ni a Render.
- Tabla propia y aislada, por ejemplo `imperio_brain.tasks`, únicamente después de verificar que el esquema no existe y que el aislamiento es compatible.
- Restricción única para la clave de idempotencia.
- Reclamación atómica de tareas con transacciones y `FOR UPDATE SKIP LOCKED`, más lease y recuperación de trabajos vencidos.
- Registro de auditoría de aprobaciones, intentos y transiciones.
- Migraciones aditivas y reversibles; no modificar ni eliminar tablas existentes.
- Scheduler desactivado por defecto. Toda acción externa seguirá requiriendo aprobación explícita por tarea.

## Límites de esta evaluación

Esta revisión fue de código público del repositorio. No se consultó la base de datos real, los secretos de Render ni los valores de variables de entorno. No se creó ni modificó ninguna tabla, servicio, secreto o despliegue.
