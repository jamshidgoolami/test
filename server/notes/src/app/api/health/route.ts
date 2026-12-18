import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '../../../lib/db';
import { logError } from '../../../lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return NextResponse.json({
      ok: true,
      database: 'up',
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  } catch (error) {
    logError('health', error);
    return NextResponse.json(
      { ok: false, database: 'down', time: new Date().toISOString() },
      { status: 503 },
    );
  }
}
