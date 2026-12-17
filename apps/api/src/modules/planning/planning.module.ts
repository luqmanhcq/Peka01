import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';
import { ProgressTrackerService } from '../../common/progress-tracker.service';
import { JabatanSatuan } from '../../entities/jabatan-satuan.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';
import { Jabatan } from '../../entities/jabatan.entity';
import { Asn } from '../../entities/asn.entity';
import { UnitTree } from '../../entities/unit-tree.entity';
import { OrganigramNode } from '../../entities/organigram-node.entity';

@Module({
  imports: [TypeOrmModule.forFeature([JabatanSatuan, Opd, Unit, Jabatan, Asn, UnitTree, OrganigramNode])],
  controllers: [PlanningController],
  providers: [PlanningService, ProgressTrackerService],
  exports: [PlanningService, ProgressTrackerService]
})
export class PlanningModule {}
