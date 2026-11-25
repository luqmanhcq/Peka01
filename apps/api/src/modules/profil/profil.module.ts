import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProfilController } from './profil.controller';
import { ProfilDaerahService } from './profil.service';
import { LaporanService } from './laporan.service';
import { Opd } from '../../entities/opd.entity';
import { PlanningModule } from '../planning/planning.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Opd]),
    PlanningModule,
  ],
  controllers: [ProfilController],
  providers: [ProfilDaerahService, LaporanService],
})
export class ProfilModule {}
