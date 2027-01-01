import type { Queryable } from '../db/pool.ts'

/** Catat tindakan ke audit_log. `data` tidak boleh berisi password, token, atau isi foto. */
export async function audit(
  db: Queryable,
  actorUserId: number | null,
  action: string,
  entity: string,
  entityId: number | null,
  data: Record<string, unknown> = {},
): Promise<void> {
  await db.query(
    'insert into audit_log (actor_user_id, action, entity, entity_id, data) values ($1, $2, $3, $4, $5)',
    [actorUserId, action, entity, entityId, JSON.stringify(data)],
  )
}
