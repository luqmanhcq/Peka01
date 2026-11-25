import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn
} from 'typeorm';
import { Unit } from './unit.entity';
import { Opd } from './opd.entity';

/**
 * v3.0: Peta struktur organisasi untuk bagan perencanaan.
 *
 * Dipisahkan dari tabel `unit` karena `unit` dihasilkan ulang saat import SimPEG.
 * Baris dengan source='manual' tidak akan ditimpa saat rebuild otomatis.
 */
@Entity('unit_tree')
export class UnitTree {
  @PrimaryColumn({ name: 'unit_id', type: 'uuid' })
  unit_id: string;

  @Column({ name: 'opd_id', type: 'uuid' })
  opd_id: string;

  @Column({ name: 'simeg_unor_id', type: 'text', nullable: true })
  simeg_unor_id: string | null;

  @Column({ name: 'parent_unit_id', type: 'uuid', nullable: true })
  parent_unit_id: string | null;

  @Column({ name: 'depth', type: 'smallint', default: 0 })
  depth: number;

  @Column({ name: 'source', type: 'varchar', length: 20, default: 'auto' })
  source:
    | 'slot'
    | 'asn'
    | 'map'
    | 'name'
    | 'local'
    | 'unor'
    | 'unor-name'
    | 'structure'
    | 'manual'
    | 'root'
    | 'none';

  @Column({ name: 'confidence', type: 'numeric', precision: 3, scale: 2, default: 0 })
  confidence: number;

  @Column({ name: 'unor_source', type: 'varchar', length: 20, nullable: true })
  unor_source: string | null;

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Unit, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'unit_id' })
  unit: Unit;

  @ManyToOne(() => Unit, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_unit_id' })
  parent: Unit;

  @ManyToOne(() => Opd, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'opd_id' })
  opd: Opd;
}
