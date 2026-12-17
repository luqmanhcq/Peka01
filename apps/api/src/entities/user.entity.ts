import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { Unit } from './unit.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ unique: true }) username: string;
  @Column({ type: 'text' }) password_hash: string;
  @Column({ type: 'text' }) nama: string;
  @Column({ type: 'varchar', length: 30 })
  role: 'admin' | 'operator' | 'upt_kesehatan' | 'operator_pendidikan';
  @Column({ default: true }) aktif: boolean;

  @Column({ name: 'scope_unit_id', type: 'uuid', nullable: true })
  scopeUnitId: string | null;

  @Column({ name: 'scope_kecamatan', type: 'text', nullable: true })
  scopeKecamatan: string | null;

  @ManyToOne(() => Unit, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'scope_unit_id' })
  scopeUnit: Unit | null;

  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}