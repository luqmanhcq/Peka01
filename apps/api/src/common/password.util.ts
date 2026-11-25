import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(pw, salt, 32).toString('hex');
  return `${salt}$${hash}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const h = scryptSync(pw, salt, 32).toString('hex');
  return timingSafeEqual(Buffer.from(h), Buffer.from(hash));
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
