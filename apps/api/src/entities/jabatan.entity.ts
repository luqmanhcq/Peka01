import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn
} from 'typeorm';

@Entity('jabatan')
export class Jabatan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  kode: string;

  @Column({ type: 'text' })
  nama: string;

  @Column({ type: 'text', nullable: true })
  kelas: string;

  @Column({ type: 'text', nullable: true })
  jenis: string;

  @CreateDateColumn()
  created_at: Date;
}
