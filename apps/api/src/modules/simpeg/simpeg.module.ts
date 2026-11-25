import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { SimpegController } from './simpeg.controller';
import { SimpegService } from './simpeg.service';
import { SimpegWorker } from './simpeg.worker';
import { SimegMapService } from './simeg-map.service';
import { SimegMapCache } from './simeg-map-cache.service';
import { SimpegToken } from '../../entities/simpeg-token.entity';
import { Asn } from '../../entities/asn.entity';
import { JabatanSatuan } from '../../entities/jabatan-satuan.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { Jabatan } from '../../entities/jabatan.entity';
import { JabatanSiasn } from '../../entities/jabatan-siasn.entity';
import { JabatanMapping } from '../../entities/jabatan-mapping.entity';
import { AuditLog } from '../../entities/audit-log.entity';

@Module({
  imports: [
    HttpModule,
    TypeOrmModule.forFeature([
      SimpegToken,
      Asn,
      JabatanSatuan,
      Opd,
      Unit,
      Jabatan,
      JabatanSiasn,
      JabatanMapping,
      AuditLog,
    ]),
  ],
  controllers: [SimpegController],
  providers: [SimpegService, SimpegWorker, SimegMapService, SimegMapCache],
  exports: [SimpegService, SimegMapService, SimegMapCache],
})
export class SimpegModule {}
