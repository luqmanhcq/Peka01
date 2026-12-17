import { IsArray, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CellItemDto } from '../../planning/dto/planning.dto';

export class SubmitUsulanDto {
  @IsOptional() @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CellItemDto)
  items?: CellItemDto[];
}

export class UpdateStatusDto {
  @IsIn(['revisi', 'verifikasi_dinas'])
  status: 'revisi' | 'verifikasi_dinas';

  @IsOptional() @IsString()
  catatan?: string;
}