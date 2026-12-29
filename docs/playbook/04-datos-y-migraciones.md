# 4. Datos y migraciones

**Regla madre: los datos del dueño nunca se pierden.** Ventas, fiado, costos e historial son su negocio. Detalle
completo en [`supabase/README.md`](../../supabase/README.md) § «Los datos del dueño no se pierden».

## En el dispositivo (backend local)
- Cada campo nuevo que se guarda sube `SCHEMA_VERSION` y trae una **migración de los datos guardados con su prueba**: los
  datos viejos se ven igual después de actualizar la app.
- Los datos grandes se parten por mes (ventas y movimientos), así un cobro no reescribe años de historia.
- Fotos y archivos van aparte del estado. El respaldo (`.json`) los incluye y la unión de respaldos no borra nada.

## En la nube (Supabase / Postgres)
1. **Las migraciones solo agregan.** `src/data/migrationSafety.test.ts` falla con `drop`, `truncate`, `delete`, `update`
   o un cambio de tipo fuera de funciones. Si de verdad hace falta: respaldo, la línea
   `-- aprobado-borra-datos: <motivo>` y el motivo en PROGRESS.
2. **Respaldo antes de tocar.** `scripts/db-apply.sh` respalda todas las tablas antes de aplicar, y si el respaldo falla
   no cambia nada. `scripts/db-restore.sh` restaura en una sola transacción (y antes respalda el estado actual).
3. **Una migración aplicada no se edita:** va una nueva.
4. **La base repite las reglas de la app.** Las funciones SQL validan lo mismo que `src/domain/`, por ejemplo
   `pos_pin_problem` = `pinProblem` y `pos_yape_problem` = `yapeProblem`. Así un cliente modificado no rompe nada.
5. **Inventario de objetos.** `scripts/db-check.sql` lista cada tabla, función y vista. En modo estricto falla si existe
   algo que no está en la lista, o al revés. Una migración nueva suma lo que crea.
6. **Seguridad por defecto:** RLS en cada tabla, `revoke execute … from public, anon` en cada función, y permisos que
   siguen las casillas del dueño (no solo «es admin»).
7. **Pruebas en un Postgres desechable.** `bash scripts/sql-test.sh` levanta un Postgres 16 temporal (ICU es-PE), aplica
   todo, corre las pruebas, el `db-check` estricto y un ciclo respaldo → desastre → restauración. CI hace lo mismo.

## Secretos y datos reales
- El repositorio es público: **ninguna clave en el código**. Van en `.env.local` (fuera de git) y como secretos del
  Worker o de Supabase.
- Antes de cada commit se revisa que ningún valor de `.env.local` aparezca en lo que se va a subir.
- Nunca se imprime una cadena de conexión ni una clave, ni siquiera en la consola del agente.
- Respaldos, facturas reales (con DNI y direcciones) y datos de clientes van en `.cache/` (ignorado por git), nunca a un
  chat ni a un servicio externo.
- Las pruebas y los e2e usan siempre el backend local y datos de ejemplo, aunque `.env.local` diga «nube».
