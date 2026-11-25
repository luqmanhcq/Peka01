import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('simpeg_token')
export class SimpegToken {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column({ type: 'text' })
  token: string;

  @Column({ type: 'timestamptz' })
  expires_at: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  refreshed_at: Date;
}
