import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne
} from 'typeorm';

@Entity('jabatan_satuan')
export class JabatanSatuan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'jabatan_id' })
  jabatan_id: string;

  @Column({ name: 'unit_id' })
  unit_id: string;

  @Column({ name: 'opd_id' })
  opd_id: string;

  @Column({ default: 0 })
  abk: number;

  @Column({ name: 'no', type: 'int4', nullable: true })
  no: number | null;

  @CreateDateColumn()
  created_at: Date;

  // v2.8: slot identity
  @Column({ name: 'source_sheet', length: 100, nullable: true })
  source_sheet: string;

  @Column({ name: 'simeg_unorinduk_id', length: 60, nullable: true })
  simeg_unorinduk_id: string;

  @Column({ name: 'slot_source', type: 'varchar', length: 20, default: 'peta' })
  slot_source: string; // 'peta' | 'auto' | 'manual'

  @Column({ name: 'slot_status', type: 'varchar', length: 20, default: 'active' })
  slot_status: string; // 'active' | 'archived'

  @Column({ name: 'bezetting_cpns', type: 'int', default: 0 })
  bezetting_cpns: number;

  @Column({ name: 'bezetting_pns', type: 'int', default: 0 })
  bezetting_pns: number;

  @Column({ name: 'bezetting_pppk', type: 'int', default: 0 })
  bezetting_pppk: number;

  @Column({ name: 'grup_unor_nama', length: 150, nullable: true })
  grup_unor_nama: string;

  @Column({ name: 'is_auto', type: 'bool', default: false })
  is_auto: boolean;

  @Column({ name: 'grup_unit_id', type: 'uuid', nullable: true })
  grup_unit_id: string;

  @Column({ name: 'urut_grup', type: 'int4', default: 999999 })
  urut_grup: number;

  @Column({ name: 'keterangan', type: 'text', nullable: true })
  keterangan: string;

  @Column({ name: 'simeg_jabatan_id', length: 60, nullable: true })
  simeg_jabatan_id: string;

  @Column({ name: 'simeg_unor_id', length: 60, nullable: true })
  simeg_unor_id: string;
}
