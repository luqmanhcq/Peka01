-- 0039: Hardening refresh_token
-- 1) Satu token_hash hanya satu baris (deteksi duplikasi/replay lebih mudah).
-- 2) Bersihkan token kedaluwarsa lama agar tabel tidak membengkak.
-- Rotasi & cleanup rutin dilakukan aplikasi (AuthService); index unik mencegah duplikat.

DELETE FROM refresh_token
 WHERE expires_at < now() - interval '7 days';

CREATE UNIQUE INDEX IF NOT EXISTS uq_refresh_token_hash
  ON refresh_token (token_hash);
