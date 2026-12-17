import { IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class AssignJabatanDto {
  @IsString()
  jabatanSatuanId: string;
}

export class UploadNipsDto {
  @IsArray() @IsString({ each: true })
  nips: string[];
}

export class CreateJabatanMapDto {
  @IsString()
  jabatan_id: string;

  @IsString()
  siasn_id: string;

  @IsOptional() @IsNumber() @Min(0) @Max(1)
  confidence?: number;
}

export class UpdateJabatanMapDto {
  @IsOptional() @IsNumber() @Min(0) @Max(1)
  confidence?: number;

  @IsOptional() @IsString()
  metode?: string;
}

export class DeleteJabatanMapDto {
  @IsString()
  id: string;
}

export class EnrichDto {
  @IsIn(['nip', 'opd', 'all', 'unit-unresolved', 'jab-unit-missing'])
  scope: 'nip' | 'opd' | 'all' | 'unit-unresolved' | 'jab-unit-missing';

  @IsOptional() @IsArray() @IsString({ each: true })
  nips?: string[];

  @IsOptional() @IsString()
  opdId?: string;
}

export class CreateMapDto {
  @IsIn(['jabatan', 'unor', 'unorinduk'])
  kind: 'jabatan' | 'unor' | 'unorinduk';

  @IsString()
  simeg_id: string;

  @IsString()
  sipeka_id: string;

  @IsOptional() @IsString()
  nama?: string;
}

export class UpdateMapDto {
  @IsOptional() @IsString()
  sipeka_id?: string;

  @IsOptional() @IsString()
  nama?: string;

  @IsOptional() @IsBoolean()
  review?: boolean;
}