# Panduan Migrasi Server / Hosting SIPEKA

Dokumen ini merangkum cara memindahkan aplikasi dan database ke server baru dengan aman.

## 1. Prinsip utama

**Gunakan dump database, bukan menjalankan ulang migration lama.**

Database saat ini sudah dibersihkan dari tabel backup/temporary. Isi dump sudah mencakup schema, data, index, constraint, trigger, view `js_bezetting`, dan function.

> Versi PostgreSQL tujuan **harus sama atau lebih baru** dari sumber (saat ini PG 18).
> `pg_restore` dari versi lebih baru ke versi lebih lama tidak didukung.

## 2. Backup & restore

Di server lama:

```bash
pg_dump -Fc -U postgres -h 127.0.0.1 -f sipeka_prod.dump sipeka
```

Di server baru:

```bash
createdb -U postgres sipeka
pg_restore -U postgres -d sipeka sipeka_prod.dump
```

Cadangan lain tersedia di `document/backup/*.dump`.

## 3. Tabel yang dipakai aplikasi (aman/perlu dibawa)

`asn`, `jabatan_satuan`, `unit`, `opd`, `jabatan`, `jabatan_mapping`, `jabatan_siasn`,
`simeg_map`, `simeg_unor`, `simeg_unor_parent`, `unit_tree`, `organigram_node`,
`simpeg_result`, `simpeg_sync_queue`, `simpeg_token`, `simpeg_rl_state`,
`planning_year`, `planning_cell`, `planning_snapshot`, `planning_lock`,
`planning_group_order`, `planning_prioritas`, `rekap_template_row`,
`profil_daerah`, `planning_doc_archive`, `users`, `user_opd`, `refresh_token`,
`audit_log`, `nip_import_log`, `mapping_manual`.

Satu tabel opsional masih ada: `excel_peta` (data mentah import Excel, 9.029 baris, tidak dipakai runtime). Bisa ditinggalkan atau diekspor dulu ke CSV.

## 4. Yang TIDAK perlu dilakukan

- **Jangan jalankan ulang** `migrate-v*.sql`, `fix-*.sql`, `migrate-pensiun-kebutuhan.sql`.
  Semua adalah script historis bertahap, sebagian tidak idempotent.
- **Jangan jalankan** `import-*.js` / `import-*.py` kecuali ingin membangun data dari nol dari `document/*.xlsx`/JSON.
- `migrate-v3.6-nama-lengkap.sql` + `import-gelar-nama-lengkap.js` sudah dijalankan; hasilnya ada di dump.
- Tabel `jabatan_alias` dan `formula_config` sudah dihapus karena legacy. **Jangan meng-run migration lama** yang mengisi keduanya.

## 5. File yang ikut disalin

- `apps/api/.env` — kredensial DB, JWT, SIMPEG, PORT.
- `apps/api/templates/laporan-perencanaan.xlsx` — template cetak.
- `apps/db/*.json` (mis. `satker-unit-map.json`) — dibutuhkan bila import ulang.
- `document/backup/*.dump` — cadangan rollback.
- `jalankan-sipeka.sh`, `apps/api/ecosystem.config.js` — **path absolut harus disesuaikan** dengan direktori server baru.

## 6. Aplikasi

```bash
# API
cd apps/api && npm ci && npm run build

# Web
cd apps/web && npm ci && npm run build
```

Node.js yang dipakai saat ini: **v24**.

## 7. Verifikasi setelah restore / deploy

1. `curl http://localhost:3000/api/health` → `{"status":"ok"}`
2. Login admin & operator.
3. `GET /planning/years`, `GET /planning/:tahun/detail`, `GET /profil/rekap/:tahun`.
4. Unduh Excel (admin) dan PDF (operator).
5. Cek log `apps/api/api-run.log` tidak ada error baru.

## 8. Keamanan sebelum produksi

Wajib diganti di `.env`:

- `JWT_SECRET` (default: `change-this-secret-in-production`)
- password database
- kredensial SIMPEG
