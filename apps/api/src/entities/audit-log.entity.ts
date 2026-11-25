import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn
} from 'typeorm';

@Entity('audit_log')
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ nullable: true })
  user_id: string;

  @Column({ type: 'text' })
  action: string;

  @Column({ type: 'text' })
  table_name: string;

  @Column({ type: 'text', nullable: true })
  record_id: string;

  @Column({ type: 'jsonb', nullable: true })
  before: object;

  @Column({ type: 'jsonb', nullable: true })
  after: object;

  @CreateDateColumn()
  ts: Date;
}
