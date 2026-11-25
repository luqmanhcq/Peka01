import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn
} from 'typeorm';

@Entity('jabatan_mapping')
export class JabatanMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'jabatan_id', type: 'uuid' })
  jabatan_id: string;

  @Column({ name: 'siasn_id', type: 'uuid' })
  siasn_id: string;

  @Column({ type: 'varchar', length: 20 })
  metode: string; // 'auto' | 'alias' | 'manual' | 'fuzzy'

  @Column({ type: 'int', nullable: true })
  confidence: number;

  @CreateDateColumn()
  created_at: Date;
}
