import { sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { logError } from '../../../lib/logger';
import { ok } from '../../../lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return ok({
      ok: true,
      database: 'up',
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  } catch (error) {
    logError('health', error);
    return new Response(
      JSON.stringify({ ok: false, database: 'down', time: new Date().toISOString() }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      },
    );
  }
}
