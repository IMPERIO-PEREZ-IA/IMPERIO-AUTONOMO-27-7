# IMPERIO BRAIN — evaluación de persistencia

Fecha de revisión: 2026-12-24

## Hallazgos de código en `main`

- El repositorio contiene `server.js`, `package.json`, `index.html` y `README.md`.
- `package.json` declara únicamente `@aws-sdk/client-s3`; no declara cliente PostgreSQL, Neon, SQLite ni ORM.
- `server.js` configura HTTP, autenticación del propietario mediante variables de entorno, proveedor de IA y Cloudflare R2. No contiene conexión SQL ni operaciones de base de datos.
- No se encontró una carpeta de migraciones ni un esquema SQL en el árbol raíz revisado.
- R2 es almacenamiento de objetos; no sustituye la persistencia transaccional de la cola de tareas.

## Inspección autorizada de PostgreSQL (solo lectura)

Instancia localizada en el workspace Render `My Workspace`:
- Nombre: `imperio-perez-ai-db`
- Database name: `imperio_perez_ai_db`
- ID Render: `dpg-dcfjkkbl550s739bnnd0-a`
- Estado: `available`
- Plan: `free`
- Región: `oregon`
- Fecha de expiración indicada por Render: `2027-01-13T00:37:37Z`

Catálogo consultado mediante transacciones de solo lectura:
- Solo aparece el esquema de aplicación `public`; no existe `imperio_brain`.
- Se encontraron 21 tablas existentes, todas en `public`.
- Las tablas existentes cubren identidad/autenticación, perfiles, mensajes, publicaciones, moderación, colaboradores, créditos y biblioteca de imágenes. Por tanto, no se deben reutilizar ni alterar para almacenar trabajos de BRAIN.
- Se inspeccionaron metadatos de columnas, tipos, nulabilidad, índices y restricciones. No se consultaron filas de usuarios, mensajes, códigos, tokens, contraseñas ni otros datos de aplicación.
- No se ejecutó DDL ni DML: no se creó esquema, tabla, índice ni registro; no se modificó ni eliminó información.

## Relación entre Render API y la base

El servicio Render `imperio-autonomo-27-7-api` existe y despliega la rama `main`. La lista de variables directas muestra únicamente `FRONTEND_ORIGIN`. Render indica que las variables heredadas de grupos no aparecen en esa lista; por ello no se puede confirmar todavía si el servicio recibe una URL de base de datos desde un grupo compartido. No se inspeccionaron ni expusieron valores secretos.

## Estado del núcleo experimental

La rama `feature/imperio-brain-core` contiene una cola en memoria y un motor manual con aprobación. No está conectado al servidor, a una base de datos ni a un scheduler. Las tareas se pierden al reiniciar el proceso.

## Decisión técnica recomendada

- No crear una base de datos nueva: ya existe una instancia PostgreSQL disponible.
- Mantener aislados los datos de BRAIN mediante un esquema separado `imperio_brain`, sin tocar las 21 tablas de `public`.
- Antes de crear ese esquema, confirmar la ruta de conexión real del servicio (incluidos grupos de variables, sin leer valores secretos) y revisar el impacto de la fecha de expiración de la instancia.
- Diseñar tabla de tareas con clave de idempotencia única, estados, aprobaciones, lease, contador de intentos, timestamps y auditoría.
- Reclamar trabajos mediante transacciones y `FOR UPDATE SKIP LOCKED`; recuperar trabajos con lease vencido de forma idempotente.
- Migraciones aditivas y reversibles. No modificar ni eliminar tablas existentes.
- Scheduler desactivado por defecto. Las acciones externas seguirán requiriendo aprobación explícita por tarea.

## Límites

Esta revisión fue de metadatos de catálogo y configuración no secreta. No se leyó contenido de tablas ni secretos de Render. No se creó ni modificó ninguna tabla, servicio, secreto, variable o despliegue.
