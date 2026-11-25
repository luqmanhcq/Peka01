import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity('asn')
export class Asn {
  @PrimaryColumn({ type: 'varchar', length: 18 })
  nip: string;

  @Column({ type: 'text' })
  nama: string;

  @Column({ type: 'varchar', length: 20 })
  jenis: string; // CPNS/PNS/PPPK (dinormalisasi)

  @Column({ type: 'varchar', nullable: true })
  jenis_jabatan: string;

  @Column({ type: 'text', nullable: true })
  unor_nama: string;

  @Column({ type: 'text', nullable: true })
  unor_induk_nama: string;

  @Column({ type: 'varchar', nullable: true })
  jabatan_nama: string;

  @Column({ type: 'date', nullable: true })
  tgl_lahir: Date;

  @Column({ type: 'date', nullable: true })
  tmt_jabatan: Date;

  @Column({ type: 'date', nullable: true })
  tmt_pensiun: Date;

  @Column({ type: 'uuid', nullable: true })
  jabatan_satuan_id: string;

  // v2.1
  @Column({ type: 'jsonb', nullable: true })
  raw_data: Record<string, any>;

  @Column({ type: 'varchar', length: 20, nullable: true })
  kelas_jabatan: string;

  @Column({ type: 'int', nullable: true })
  bup_umur: number;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  sync_status: string;

  @Column({ type: 'timestamptz', nullable: true })
  last_synced_at: Date;

  @Column({ type: 'text', nullable: true })
  match_note: string;

  // v2.5: unit-aware resolve audit
  @Column({ type: 'varchar', length: 12, nullable: true })
  match_unit: string; // 'exact' | 'fuzzy' | 'null'

  @Column({ type: 'uuid', nullable: true })
  unit_id: string;

  // v2.8: mapping status & scoring
  @Column({ type: 'varchar', length: 20, default: 'unmapped' })
  mapping_status: string; // 'linked' | 'auto' | 'review' | 'exception'

  @Column({ type: 'varchar', length: 30, nullable: true })
  match_source: string; // tier1-id, tier2-unit, tier3-jab, tier4-name, tier5-auto-create, manual-required, no-unit

  @Column({ type: 'int', nullable: true })
  match_confidence: number; // 0-100

  @Column({ type: 'varchar', length: 60, nullable: true })
  jabatan_simeg_id: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  unor_simeg_id: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  unorinduk_simeg_id: string;

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updated_at: Date;
}
