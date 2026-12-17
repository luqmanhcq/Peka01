import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PlanningModule } from './modules/planning/planning.module';
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/users/users.module';
import { JwtAuthGuard, RolesGuard } from './common/jwt-auth.guard';

import { Opd } from './entities/opd.entity';
import { Unit } from './entities/unit.entity';
import { Jabatan } from './entities/jabatan.entity';
import { JabatanSatuan } from './entities/jabatan-satuan.entity';
import { Asn } from './entities/asn.entity';
import { SimpegToken } from './entities/simpeg-token.entity';
import { User } from './entities/user.entity';
import { JabatanSiasn } from './entities/jabatan-siasn.entity';
import { JabatanMapping } from './entities/jabatan-mapping.entity';
import { AuditLog } from './entities/audit-log.entity';
import { UnitTree } from './entities/unit-tree.entity';
import { OrganigramNode } from './entities/organigram-node.entity';
import { SimpegModule } from './modules/simpeg/simpeg.module';
import { ProfilModule } from './modules/profil/profil.module';
import { UsulanModule } from './modules/usulan/usulan.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST || '127.0.0.1',
      port: 5432,
      username: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD, // wajib dari .env; fail-fast di main.ts
      database: process.env.DB_NAME || 'sipeka',
      entities: [Opd, Unit, Jabatan, JabatanSatuan, Asn, SimpegToken, User, JabatanSiasn, JabatanMapping, AuditLog, UnitTree, OrganigramNode],
      synchronize: false,
      logging: false,
      extra: { max: 20 }
    }),
    AuthModule,
    UserModule,
    SimpegModule,
    PlanningModule,
    ProfilModule,
    UsulanModule
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ]
})
export class AppModule {}
