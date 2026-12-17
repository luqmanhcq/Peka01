import {
  IsInt, IsOptional, IsString, IsArray, ValidateNested, IsBoolean,
  IsNumber, Min, Max, IsIn, IsEnum, IsUUID
} from 'class-validator';
import { Type } from 'class-transformer';

// --- Tahun Perencanaan ---
export class CreateYearDto {
  @IsInt() @Min(2020) @Max(2035)
  tahun: number;
}

export class UpdateJadwalDto {
  @IsOptional() @IsString()
  editMulai?: string | null;

  @IsOptional() @IsString()
  editSelesai?: string | null;

  @IsOptional() @IsString()
  kirimMulai?: string | null;

  @IsOptional() @IsString()
  kirimSelesai?: string | null;
}

// --- Group Order ---
export class SaveGroupOrderDto {
  @IsOptional() @IsUUID()
  opdId?: string;

  @IsOptional() @IsArray() @IsString({ each: true })
  orderedGroupKeys?: string[];
}

export class ResetGroupOrderDto {
  @IsOptional() @IsUUID()
  opdId?: string;
}

// --- Cell Payload ---
export class CellItemDto {
  @IsUUID()
  jabatanSatuanId: string;

  // Opsional: item prioritas-saja dari UI tidak membawa tahunTarget
  // (lihat buildDirtyItems di DetailPage.tsx). Service memvalidasi kombinasi field.
  @IsOptional() @IsInt() @Min(2020) @Max(2035)
  tahunTarget?: number;

  @IsOptional() @IsInt() @Min(0) @Max(9999)
  pensiun?: number;

  @IsOptional() @IsInt() @Min(0) @Max(9999)
  kebutuhan?: number;

  @IsOptional() @IsInt() @Min(0) @Max(9999)
  prioritas?: number | null;
}

export class SaveCellsDto {
  @IsUUID()
  opdId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CellItemDto)
  items: CellItemDto[];
}

// --- Lock/Unlock ---
export class LockOpdDto {
  @IsUUID()
  opdId: string;
}

// --- ABK ---
export class SaveAbkDto {
  @IsUUID()
  jabatanSatuanId: string;

  @IsInt() @Min(0) @Max(9999)
  abk: number;
}

export class SaveAbkBulkDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaveAbkDto)
  items: SaveAbkDto[];
}

// --- Snapshot ---
export class SnapshotRebuildDto {
  @IsOptional() @IsUUID()
  opdId?: string;
}

// --- Mapping Manual ---
export class SetManualDto {
  @IsOptional() @IsBoolean()
  confirmOverAbk?: boolean;
}

export class UnassignManualDto {
  @IsString()
  nip: string;
}

export class AssignBulkItemDto {
  @IsString()
  nip: string;

  @IsUUID()
  jabatanSatuanId: string;
}

export class AssignBulkDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AssignBulkItemDto)
  items: AssignBulkItemDto[];

  @IsOptional() @IsBoolean()
  confirmOverAbk?: boolean;
}

// --- Create Slot ---
export class CreateSlotDto {
  @IsUUID()
  opdId: string;

  @IsUUID()
  unitId: string;

  @IsUUID()
  jabatanId: string;

  @IsInt() @Min(0) @Max(9999)
  abk: number;

  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(9999, { each: true })
  pensiun?: number[];

  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(9999, { each: true })
  kebutuhan?: number[];

  @IsOptional() @IsInt() @Min(0) @Max(9999)
  prioritas?: number | null;
}

// --- Slot Options ---
export class SlotOptionsQueryDto {
  @IsOptional() @IsUUID()
  opdId?: string;

  @IsOptional() @IsString()
  q?: string;

  @IsOptional() @IsInt() @Min(1) @Max(500)
  limit?: number;
}

// --- Mapping Candidates ---
export class MappingCandidatesQueryDto {
  @IsOptional() @IsInt() @Min(1) @Max(200)
  limit?: number;
}

// --- List Mapping Manual ---
export class ListMappingManualQueryDto {
  @IsOptional() @IsString()
  opd?: string;

  @IsOptional() @IsBoolean()
  includeAuto?: boolean;

  @IsOptional() @IsIn(['all', 'unmapped'])
  unit?: 'all' | 'unmapped';
}