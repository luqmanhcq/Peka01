import { IsBoolean, IsOptional, IsString, IsIn, IsArray, IsUUID, MinLength, MaxLength } from 'class-validator';

export const USER_ROLES = ['admin', 'operator', 'upt_kesehatan', 'operator_pendidikan'] as const;
export type UserRole = typeof USER_ROLES[number];

export class CreateUserDto {
  @IsString() @MinLength(3) @MaxLength(50)
  username: string;

  @IsString() @MinLength(1) @MaxLength(100)
  nama: string;

  @IsIn(USER_ROLES)
  role: UserRole;

  @IsString() @MinLength(8) @MaxLength(200)
  password: string;

  @IsOptional() @IsArray() @IsString({ each: true })
  opdIds?: string[];

  @IsOptional() @IsBoolean()
  aktif?: boolean;

  @IsOptional() @IsIn(['SD', 'SMP'])
  jenjang?: 'SD' | 'SMP';

  // scopeUnitId/scopeKecamatan divalidasi service (unit lookup + daftar kecamatan)
  // karena frontend mengirim ''/null untuk "tidak ada scope" — @IsUUID akan menolak ''.
  @IsOptional() @IsString()
  scopeUnitId?: string | null;

  @IsOptional() @IsString()
  scopeKecamatan?: string | null;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100)
  nama?: string;

  @IsOptional() @IsIn(USER_ROLES)
  role?: UserRole;

  @IsOptional() @IsBoolean()
  aktif?: boolean;

  @IsOptional() @IsArray() @IsString({ each: true })
  opdIds?: string[];

  @IsOptional() @IsString()
  scopeUnitId?: string | null;

  @IsOptional() @IsString()
  scopeKecamatan?: string | null;
}

export class ResetPasswordDto {
  @IsString() @MinLength(8) @MaxLength(200)
  newPassword: string;
}

export class ChangePasswordDto {
  @IsString() @MinLength(1)
  oldPassword: string;

  @IsString() @MinLength(8) @MaxLength(200)
  newPassword: string;
}