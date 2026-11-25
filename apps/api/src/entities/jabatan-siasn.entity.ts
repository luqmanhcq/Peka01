import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn
} from 'typeorm';

@Entity('jabatan_siasn')
export class JabatanSiasn {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  jenis: string;

  @Column({ type: 'text' })
  nama_asli: string;

  @Column({ type: 'text' })
  nama_norm: string;

  @Column({ type: 'varchar', length: 4, nullable: true })
  jenjang: string;

  @Column({ type: 'int', nullable: true })
  bup_usai: number;

  @Column({ type: 'varchar', length: 20, nullable: true })
  cepat_kode: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  kode_menpan: string;

  @Column({ type: 'varchar', length: 2, nullable: true })
  status: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
