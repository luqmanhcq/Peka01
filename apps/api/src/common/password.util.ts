import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);

/** Kebijakan password backend (create/reset/change). Null = valid. */
export function validatePassword(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 8) {
    return 'Password minimal 8 karakter';
  }
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return 'Password harus mengandung huruf dan angka';
  }
  return null;
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(pw, salt, 32).toString('hex');
  return `${salt}$${hash}`;
}

/** Versi async — tidak memblokir event loop saat login bersamaan. */
export async function hashPasswordAsync(pw: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(pw, salt, 32)) as Buffer;
  return `${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  try {
    const [salt, hash] = String(stored || '').split('$');
    if (!salt || !hash || hash.length !== 64) return false;
    const h = scryptSync(pw, salt, 32).toString('hex');
    const a = Buffer.from(h);
    const b = Buffer.from(hash);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Versi async — dipakai login agar tidak memblokir event loop. */
export async function verifyPasswordAsync(pw: string, stored: string): Promise<boolean> {
  try {
    const [salt, hash] = String(stored || '').split('$');
    if (!salt || !hash || hash.length !== 64) return false;
    const derived = (await scryptAsync(pw, salt, 32)) as Buffer;
    const expected = Buffer.from(hash, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
