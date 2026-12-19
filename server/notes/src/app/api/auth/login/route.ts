import { AppError } from '../../../../lib/errors';
import { fail } from '../../../../lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Negar runs embedded inside NetWatch: authentication is handled by the main
 * NetWatch session. The standalone password login is disabled so it can never
 * create a parallel session or bypass NetWatch authentication.
 */
export async function POST() {
  return fail(
    new AppError(
      'NOT_FOUND',
      'Standalone notes login is disabled; sign in through NetWatch.',
      404,
    ),
  );
}
