import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  OneToMany
} from 'typeorm';

@Entity('opd')
export class Opd {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  kode: string;

  @Column({ type: 'text' })
  nama: string;

  @Column({ type: 'text', nullable: true })
  unor_induk: string;

  @CreateDateColumn()
  created_at: Date;
}
