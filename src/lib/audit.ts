import { getPool } from '@/db';

export async function logAdminAudit(
  action: string,
  targetType: string,
  targetId: number | null,
  ip: string
): Promise<void> {
  try {
    await getPool().query(
      'INSERT INTO admin_audit (action, target_type, target_id, ip) VALUES ($1, $2, $3, $4)',
      [action, targetType, targetId, ip]
    );
  } catch (e) {
    console.error('[audit] failed to log', action, e);
  }
}
