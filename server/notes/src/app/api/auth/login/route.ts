import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AppError } from '../../../../lib/errors';
import { parseOrThrow } from '../../../../lib/validation/schemas';
import { assertSameOrigin, fail } from '../../../../lib/api';
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from '../../../../lib/auth-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const loginSchema = z.object({ password: z.string().min(1).max(500) });

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const password = process.env.NEGAR_PASSWORD;
    if (!password) throw new AppError('AUTH_DISABLED', 'Password protection is not enabled', 400);
    const contentType = request.headers.get('content-type') ?? '';
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Request body must be JSON', 415);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError('INVALID_JSON', 'Request body must be valid JSON', 400);
    }
    const input = parseOrThrow(loginSchema, body);
    const expected = Buffer.from(password, 'utf8');
    const actual = Buffer.from(input.password, 'utf8');
    const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!matches) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      throw new AppError('INVALID_CREDENTIALS', 'Password is not correct', 401);
    }
    const expires = String(Date.now() + SESSION_TTL_SECONDS * 1000);
    const signature = createHmac('sha256', password).update(expires).digest('hex');
    const forwardedProto = request.headers.get('x-forwarded-proto') ?? '';
    const secure = forwardedProto.split(',')[0].trim() === 'https' || new URL(request.url).protocol === 'https:';
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, `${expires}.${signature}`, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    return fail(error);
  }
}
