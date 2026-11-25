import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ unique: true }) username: string;
  @Column({ type: 'text' }) password_hash: string;
  @Column({ type: 'text' }) nama: string;
  @Column({ type: 'varchar', length: 15 }) role: 'admin' | 'operator';
  @Column({ default: true }) aktif: boolean;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
