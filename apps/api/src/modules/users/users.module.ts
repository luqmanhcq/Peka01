import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { User } from '../../entities/user.entity';
import { Opd } from '../../entities/opd.entity';
import { Unit } from '../../entities/unit.entity';

@Module({
  imports: [TypeOrmModule.forFeature([User, Opd, Unit])],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService]
})
export class UserModule {}
