import { AppError } from '../../../../lib/errors';
import { fail } from '../../../../lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Signing out is handled by the main NetWatch session (/api/auth/logout). */
export async function POST() {
  return fail(
    new AppError(
      'NOT_FOUND',
      'Standalone notes logout is disabled; sign out through NetWatch.',
      404,
    ),
  );
}
