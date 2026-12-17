import { ForbiddenException } from '@nestjs/common';

/**
 * Helper otorisasi scope OPD terpusat.
 *
 * Role:
 * - admin: semua OPD (tanpa batas)
 * - operator: OPD-nya sendiri (user_opd)
 * - upt_kesehatan / operator_pendidikan: OPD-nya sendiri + dibatasi unit/kecamatan
 *   (resolveScopeUnitIds di PlanningService)
 *
 * Semua endpoint yang menerima `?opd=` dari client WAJIB melewati helper ini
 * agar role unit tidak bisa membaca OPD lain hanya dengan mengganti query param.
 */
export const UNIT_ROLES = ['upt_kesehatan', 'operator_pendidikan'];
export const OPD_SCOPED_ROLES = ['operator', ...UNIT_ROLES];

export function isUnitRole(user: any): boolean {
  return !!user && UNIT_ROLES.includes(user.role);
}

export function isOpdScopedRole(user: any): boolean {
  return !!user && OPD_SCOPED_ROLES.includes(user.role);
}

export function isAdmin(user: any): boolean {
  return !!user && user.role === 'admin';
}

/** True bila user boleh mengakses OPD tsb. Admin selalu boleh. */
export function canAccessOpd(user: any, opdId?: string | null): boolean {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (!opdId) return false;
  return Array.isArray(user.opdIds) && user.opdIds.includes(opdId);
}

/** Lempar 403 bila user tidak boleh mengakses OPD tsb. */
export function assertOpdAccess(user: any, opdId?: string | null): void {
  if (!canAccessOpd(user, opdId)) {
    throw new ForbiddenException('OPD tidak diizinkan');
  }
}

/**
 * Tentukan OPD efektif untuk request yang menerima `?opd=` opsional.
 * - admin: pakai yang diminta (boleh undefined = semua OPD, sesuai endpoint)
 * - role scoped (operator/unit): HANYA OPD sendiri; param apa pun diabaikan
 *   bila bukan miliknya → 403 bila secara eksplisit meminta OPD lain.
 *   Nilai 'all' untuk role scoped dipetakan ke OPD pertamanya (tidak pernah "semua").
 */
export function resolveScopedOpd(user: any, requestedOpdId?: string | null): string | undefined {
  if (isAdmin(user)) {
    return requestedOpdId && requestedOpdId !== 'all' ? requestedOpdId : undefined;
  }
  if (!isOpdScopedRole(user)) {
    throw new ForbiddenException('Akses ditolak');
  }
  const own: string[] = Array.isArray(user.opdIds) ? user.opdIds : [];
  if (!own.length) {
    throw new ForbiddenException('User tidak memiliki OPD');
  }
  if (requestedOpdId && requestedOpdId !== 'all' && !own.includes(requestedOpdId)) {
    throw new ForbiddenException('OPD tidak diizinkan');
  }
  return own[0];
}
