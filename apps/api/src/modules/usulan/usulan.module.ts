import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsulanController } from './usulan.controller';
import { UsulanService } from './usulan.service';
import { PlanningModule } from '../planning/planning.module';

@Module({
  imports: [TypeOrmModule.forFeature([]), PlanningModule],
  controllers: [UsulanController],
  providers: [UsulanService],
  exports: [UsulanService]
})
export class UsulanModule {}