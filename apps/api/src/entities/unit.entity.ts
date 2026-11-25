import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn
} from 'typeorm';

@Entity('unit')
export class Unit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  opd_id: string;

  @Column({ nullable: true })
  parent_id: string;

  @Column()
  kode: string;

  @Column({ type: 'text', nullable: true })
  nama: string;

  @Column({ type: 'smallint', nullable: true })
  level: number;

  @CreateDateColumn()
  created_at: Date;
}
