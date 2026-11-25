import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn
} from 'typeorm';
import { Opd } from './opd.entity';

/** v3.1: Node pohon organisasi perencanaan (sumber: excel-to-json.json). */
@Entity('organigram_node')
export class OrganigramNode {
  @PrimaryColumn({ name: 'node_key', type: 'text' })
  node_key: string;

  @Column({ name: 'opd_id', type: 'uuid' })
  opd_id: string;

  @Column({ name: 'node_id', type: 'text' })
  node_id: string;

  @Column({ name: 'node_kind', type: 'varchar', length: 20 })
  node_kind: 'root' | 'jabatan' | 'unit';

  @Column({ type: 'text' })
  nama: string;

  @Column({ name: 'parent_key', type: 'text', nullable: true })
  parent_key: string | null;

  @Column({ type: 'smallint' })
  level: number;

  @Column({ name: 'abk_total', type: 'integer', default: 0 })
  abk_total: number;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sort_order: number;

  @Column({ type: 'text', nullable: true })
  source: string | null;

  @Column({ name: 'opd_nama', type: 'text', nullable: true })
  opd_nama: string | null;

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;

  @ManyToOne(() => Opd, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'opd_id' })
  opd: Opd;
}
