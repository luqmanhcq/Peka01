import { IsOptional, IsString, IsNumber, IsBoolean, ValidateNested, IsArray, IsInt, Min, Max, IsIn } from 'class-validator';
import { Type } from 'class-transformer';

export class SaveProfilDto {
  @IsOptional() @IsString()
  nama_daerah?: string;

  @IsOptional() @IsString()
  kondisi_geografis?: string;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999)
  luas_daratan?: number | null;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999)
  luas_perairan?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(9999)
  jumlah_kecamatan?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(99999)
  jumlah_kelurahan_desa?: number | null;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999999999)
  pad?: number | null;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999999999)
  belanja_aparatur?: number | null;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999999999)
  belanja_publik?: number | null;

  @IsOptional() @IsNumber()
  @Min(0) @Max(999999999999999)
  pdrb?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(99999999)
  jumlah_penduduk?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(999999)
  jml_kebutuhan?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(999999)
  jml_pns?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(999999)
  jml_cpns?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(999999)
  jml_pppk?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(999999)
  jml_asn?: number | null;

  @IsOptional() @IsInt() @Min(0) @Max(99)
  bup_ta?: number | null;
}

export class UpdateDocStatusDto {
  @IsString() @IsIn(['ditandatangani', 'diajukan', 'diterima'])
  status: string;
}