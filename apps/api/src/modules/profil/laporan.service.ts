import { Injectable, BadRequestException } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { ProfilDaerahService } from './profil.service';
import { PlanningService } from '../planning/planning.service';
import { REKAP_GRUP, REKAP_KOLOM, REKAP_BUP_LABEL } from './rekap-kolom';

interface LaporanOptions {
  tahun: number;
  opdIds?: string[];
  includeProfil: boolean;
  isAdmin: boolean;
}

const NAMA_KABUPATEN = 'LAMONGAN';

/** v3.5: Pembuat laporan PERENCANAAN (Excel dari template + PDF dari server). */
@Injectable()
export class LaporanService {
  constructor(
    private profilService: ProfilDaerahService,
    private planningService: PlanningService,
  ) {}

  private templatePath(): string {
    return (
      process.env.REPORT_TEMPLATE_PATH ||
      path.join(process.cwd(), 'templates', 'laporan-perencanaan.xlsx')
    );
  }

  private async collect(options: LaporanOptions, rekapMode: 'auto' | 'template' = 'auto') {
    const singleOpd = options.opdIds?.length === 1 ? options.opdIds[0] : undefined;
    const [profil, rekap, report] = await Promise.all([
      options.includeProfil
        ? this.profilService.getProfil(options.tahun)
        : Promise.resolve(null),
      rekapMode === 'template'
        ? this.profilService.rekapTemplate(options.tahun, singleOpd)
        : this.profilService.rekap(options.tahun, singleOpd),
      this.planningService.getReportRows(options.tahun, options.opdIds),
    ]);
    return { profil, rekap, rows: report.rows, groups: report.groups };
  }

  private fmtNumber(v: any): string {
    const n = Number(v) || 0;
    return new Intl.NumberFormat('id-ID', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  }

  private setIf(ws: ExcelJS.Worksheet, addr: string, value: any) {
    if (value !== undefined && value !== null && value !== '') ws.getCell(addr).value = value;
  }

  // ------------------------------------------------------------------
  // EXCEL
  // ------------------------------------------------------------------

  async buildExcel(options: LaporanOptions): Promise<Buffer> {
    const tpl = this.templatePath();
    if (!fs.existsSync(tpl)) {
      throw new BadRequestException(`Template laporan tidak ditemukan: ${tpl}`);
    }
    const { profil, rekap, groups } = await this.collect(options, 'template');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tpl);

    const junk = wb.getWorksheet('Sheet1');
    if (junk) wb.removeWorksheet(junk.id);

    const pd = wb.getWorksheet('PROFIL DAERAH');
    if (!options.includeProfil) {
      if (pd) wb.removeWorksheet(pd.id);
    } else if (pd && profil?.data) {
      this.fillProfil(pd, profil.data, rekap);
    }

    this.fillRekap(wb.getWorksheet('REKAP'), rekap, options);
    this.fillPerencanaan(wb.getWorksheet('PERNCANAAN'), groups, options);

    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  private fillProfil(ws: ExcelJS.Worksheet, p: any, rekap: any) {
    this.setIf(ws, 'E6', `: ${p.nama_daerah || NAMA_KABUPATEN}`);
    this.setIf(ws, 'E10', `: ${p.kondisi_geografis || 'Daratan & Kelautan'}`);
    this.setIf(ws, 'F12', Number(p.luas_daratan) || 0);
    this.setIf(ws, 'F13', Number(p.luas_perairan) || 0);
    this.setIf(ws, 'E17', `: ${p.jumlah_kecamatan ?? ''}`);
    this.setIf(ws, 'E18', `: ${p.jumlah_kelurahan_desa ?? ''}`);
    this.setIf(ws, 'E22', `: ${this.fmtNumber(p.pad)}`);
    this.setIf(ws, 'E23', `: ${this.fmtNumber(p.belanja_aparatur)}`);
    this.setIf(ws, 'E24', `: ${this.fmtNumber(p.belanja_publik)}`);
    if (p.pdrb != null) this.setIf(ws, 'E25', `: ${p.pdrb}`);
    this.setIf(ws, 'E29', Number(p.jumlah_penduduk) > 0 ? `: ${this.fmtNumber(p.jumlah_penduduk)} jiwa` : ': -');

    // PROFIL PEGAWAI: E = kebutuhan (REKAP T..AB), F = pegawai (PNS + PPPK).
    // Kolom G (BUP) sengaja dibiarkan mengikuti nilai template.
    const sum = (key: string) =>
      (rekap?.rows || []).reduce((a: number, r: any) => a + (Number(r[key]) || 0), 0);
    const kategori: [number, string, string][] = [
      [37, 'keb_madya', 'pns_jpt_madya'],
      [38, 'keb_pratama', 'pns_jpt_pratama'],
      [40, 'keb_admin', 'pns_admin'],
      [41, 'keb_pengawas', 'pns_pawas'],
      [42, 'keb_pelaksana', 'pelaksana'],
      [43, 'keb_fungsional', 'fungsional'],
      [44, 'keb_guru', 'guru'],
      [45, 'keb_kesehatan', 'kesehatan'],
    ];
    const pppkKey: Record<number, string> = {
      37: 'pppk_madya', 38: 'pppk_pratama', 42: 'pppk_pelaksana',
      43: 'pppk_fungsional', 44: 'pppk_guru', 45: 'pppk_kesehatan',
    };
    for (const [row, kebKey, pnsKey] of kategori) {
      const keb = sum(kebKey);
      const peg = sum(pnsKey) + (pppkKey[row] ? sum(pppkKey[row]) : 0);
      ws.getCell(`E${row}`).value = keb || '-';
      ws.getCell(`F${row}`).value = peg || '-';
    }
  }

  private fillRekap(ws: ExcelJS.Worksheet, rekap: any, options: LaporanOptions) {
    if (!ws) return;
    const signature = ws.getCell('S106').value;
    const rows: any[] = rekap?.rows || [];
    const v = (x: any) => Number(x) || 0;

    // Bersihkan area data lama (template: baris 9-85) + tanda tangan.
    for (let r = 9; r <= 106; r++) {
      for (let c = 1; c <= 30; c++) ws.getCell(r, c).value = null;
    }

    const pnsCols: [number, string][] = [
      [4, 'pns_jpt_madya'], [5, 'pns_jpt_pratama'], [6, 'pns_admin'],
      [7, 'pns_pawas'], [8, 'guru'], [9, 'kesehatan'],
      [10, 'fungsional'], [11, 'pelaksana'],
    ];
    const pppkCols: [number, string][] = [
      [13, 'pppk_madya'], [14, 'pppk_pratama'], [15, 'pppk_guru'],
      [16, 'pppk_kesehatan'], [17, 'pppk_fungsional'], [18, 'pppk_pelaksana'],
    ];
    const kebCols: [number, string][] = [
      [20, 'keb_madya'], [21, 'keb_pratama'], [22, 'keb_admin'],
      [23, 'keb_pengawas'], [24, 'keb_guru'], [25, 'keb_kesehatan'],
      [26, 'keb_fungsional'], [27, 'keb_pelaksana'],
    ];

    rows.forEach((row, i) => {
      const r = 9 + i;
      ws.getCell(r, 1).value = row.no != null ? row.no : i + 1;
      ws.getCell(r, 2).value = row.unit;
      // C = TIPE OPD: dikosongkan mengikuti template.
      for (const [c, k] of pnsCols) ws.getCell(r, c).value = v(row[k]);
      ws.getCell(r, 12).value = v(row.pns_jumlah);
      for (const [c, k] of pppkCols) ws.getCell(r, c).value = v(row[k]);
      ws.getCell(r, 19).value = v(row.pppk_jumlah);
      for (const [c, k] of kebCols) ws.getCell(r, c).value = v(row[k]);
      ws.getCell(r, 28).value = v(row.kebutuhan);
      ws.getCell(r, 29).value = v(row.bup); // AC = BUP Th. 2026
    });

    const last = 8 + Math.max(rows.length, 1);
    const totalCols = [
      'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L',
      'M', 'N', 'O', 'P', 'Q', 'R', 'S',
      'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC',
    ];
    for (const col of totalCols) {
      ws.getCell(`${col}8`).value = { formula: `SUM(${col}9:${col}${last})` };
    }
    ws.getCell('AD8').value = { formula: 'S8+L8' };

    const signRow = last + 2;
    if (signature !== null && signature !== undefined) {
      ws.getCell(`S${signRow}`).value = signature as any;
      try {
        ws.mergeCells(`S${signRow}:AC${signRow}`);
      } catch {
        /* merge sudah ada / tidak perlu */
      }
    }
  }

  /** Warna header grup: kuning ASISTEN, biru BAGIAN/OPD, hijau SD/SMP/PUSKESMAS. */
  private warnaHeaderGrup(group: any): string | null {
    const nama = String(group?.unit ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
    if (/^ASISTEN\b/.test(nama)) return 'FFFFFF00';
    // Root pemerintah daerah (KABUPATEN LAMONGAN — PEMIMPIN DAERAH) ikut biru.
    if (/^BAGIAN\b/.test(nama) || /^PEMIMPIN DAERAH\b/.test(nama)) return 'FFDDEBF7';
    const opd = String(group?.opdName ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
    if (group?.isOpd === true || (opd && nama === opd)) return 'FFDDEBF7';
    if (/^(SD|SMP)\b/.test(nama) || /^(SDN|SMPN)\b/.test(nama) || /^PUSKESMAS\b/.test(nama)) {
      return 'FFE2F0D9';
    }
    return null;
  }

  /**
   * ExcelJS membagi objek style antar sel yang memiliki styleId sama.
   * Tanpa kloning ini, mengubah fill satu sel akan mengubah semua sel
   * yang kebetulan memakai style yang sama (ini penyebab warna "liar").
   */
  private kloningStyle(cell: ExcelJS.Cell) {
    (cell as any).style = { ...((cell as any).style || {}) };
  }

  /** Hapus fill pada satu sel (dipakai hanya di area data PERNCANAAN). */
  private hapusFill(ws: ExcelJS.Worksheet, r: number, c: number) {
    const cell = ws.getCell(r, c);
    this.kloningStyle(cell);
    cell.fill = { type: 'pattern', pattern: 'none' } as any;
  }

  /** Isi seluruh baris header grup (A..Q) dengan warna yang ditentukan. */
  private warnaiHeaderGrup(ws: ExcelJS.Worksheet, r: number, argb: string) {
    for (let c = 1; c <= 17; c++) {
      const cell = ws.getCell(r, c);
      this.kloningStyle(cell);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb },
      } as any;
    }
  }

  /** Tulis satu baris data PERNCANAAN (kolom C..Q). */
  private tulisBarisPerencanaan(ws: ExcelJS.Worksheet, r: number, row: any) {
    const val = (v: any) => Number(v) || 0;
    ws.getCell(r, 3).value = val(row.abk);
    ws.getCell(r, 4).value = val(row.pns);
    ws.getCell(r, 5).value = val(row.cpns);
    ws.getCell(r, 6).value = val(row.pppk);
    ws.getCell(r, 7).value = val(row.bezettingTotal);
    for (let k = 0; k < 5; k++) {
      ws.getCell(r, 8 + k).value = val(row.pensiun?.[k]);
      ws.getCell(r, 13 + k).value = val(row.kebutuhan?.[k]);
    }
  }

  /**
   * Grup sudah dihitung di getReportRows() dengan aturan yang sama seperti
   * menu Perencanaan: satu groupKey = satu blok bernomor, jabatan di bawahnya.
   */
  private fillPerencanaan(ws: ExcelJS.Worksheet, groups: any[], options: LaporanOptions) {
    if (!ws) return;
    const signature = ws.getCell('L6575').value;
    const withOpd = !options.opdIds || options.opdIds.length !== 1;
    const totalBaris = (groups || []).reduce(
      (n: number, g: any) => n + 1 + (g.rows?.length || 0), 0
    );
    const last = Math.max(7 + totalBaris, 7);
    const clearUntil = Math.max(6575, last + 2);

    // Data bisa lebih panjang dari template (cap 6575). Perpanjang baris
    // dengan menyalin gaya baris data pertama agar tetap rapi saat dicetak.
    if (clearUntil > 6575) {
      const src = ws.getRow(8);
      for (let r = 6576; r <= clearUntil; r++) {
        const dst = ws.getRow(r);
        (dst as any).style = (src as any).style;
        dst.height = src.height;
        src.eachCell({ includeEmpty: true }, (cell: any, c: number) => {
          dst.getCell(c).style = cell.style;
        });
      }
    }

    // Baris 1..7 sengaja tidak disentuh (judul tabel & jumlah keseluruhan
    // tetap memakai warna template). Bersihkan warna lama hanya di area data.
    for (let r = 8; r <= clearUntil; r++) {
      for (let c = 1; c <= 17; c++) {
        ws.getCell(r, c).value = null;
        this.hapusFill(ws, r, c);
      }
    }

    let r = 8;
    for (const group of groups || []) {
      if (!group.rows?.length) continue;

      // Header grup (BIDANG / BAGIAN / SUB BAGIAN / UNIT) — hanya sekali,
      // sebagai label; angkanya ditaruh di baris jabatan masing-masing agar
      // jabatan pertama (mis. BUPATI) tidak hilang dari cetakan.
      ws.getCell(r, 1).value = group.no;
      ws.getCell(r, 2).value = withOpd ? `${group.opdName} — ${group.unit}` : group.unit;
      for (let c = 3; c <= 17; c++) ws.getCell(r, c).value = 0;
      const warna = this.warnaHeaderGrup(group);
      if (warna) this.warnaiHeaderGrup(ws, r, warna);
      r++;

      // Semua jabatan anggota grup (tanpa nomor), termasuk jabatan pertama.
      for (const row of group.rows) {
        ws.getCell(r, 1).value = null;
        ws.getCell(r, 2).value = row.jabatan;
        this.tulisBarisPerencanaan(ws, r, row);
        r++;
      }
    }

    const lastReal = Math.max(r - 1, 7);
    for (let c = 3; c <= 17; c++) {
      const col = ws.getColumn(c).letter;
      ws.getCell(`${col}7`).value = { formula: `SUM(${col}8:${col}${lastReal})` };
    }
    const signRow = lastReal + 2;
    if (signature !== null && signature !== undefined) {
      ws.getCell(`L${signRow}`).value = signature as any;
      try {
        ws.mergeCells(`L${signRow}:Q${signRow}`);
      } catch {
        /* ignore */
      }
    }
  }

  // ------------------------------------------------------------------
  // PDF
  // ------------------------------------------------------------------

  async buildPdf(options: LaporanOptions): Promise<Buffer> {
    const { profil, rekap, rows, groups } = await this.collect(options);
    const opdId = options.opdIds?.length === 1 ? options.opdIds[0] : undefined;
    const opdName =
      options.opdIds?.length === 1
        ? groups?.[0]?.opdName || (await this.profilService.getOpdNama(opdId!)) || 'OPD'
        : 'Seluruh OPD';
    const pejabat = !options.isAdmin && opdId
      ? await this.profilService.getPejabatOpd(opdId)
      : null;
    const rekapScoped: any[] = !options.isAdmin && opdId
      ? ((await this.profilService.rekapTemplate(options.tahun, opdId)).rows || [])
          .filter((r: any) => r.opdId === opdId)
      : [];
    const doc = new PDFDocument({
      size: 'A3',
      layout: 'landscape',
      margin: 28,
      info: {
        Title: `Laporan Perencanaan Kebutuhan ASN Tahun ${options.tahun}`,
        Author: 'SIPEKA',
      },
    });
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', resolve);
      doc.on('error', reject);

      doc.font('Helvetica-Bold').fontSize(16)
        .text(`LAPORAN PERENCANAAN KEBUTUHAN ASN TAHUN ${options.tahun}`, { align: 'center' });
      doc.font('Helvetica').fontSize(10).text(`${opdName} KABUPATEN LAMONGAN`, { align: 'center' });
      doc.moveDown();

      if (!options.isAdmin) {
        const th = groups?.[0]?.rows?.[0]?.tahunKolom ||
          [options.tahun, options.tahun + 1, options.tahun + 2, options.tahun + 3, options.tahun + 4];
        // Urutan mengikuti view Perencanaan: ABK, CPNS, PNS, PPPK, JUMLAH, pensiun, kebutuhan.
        const angka = (r: any): number[] => [
          Number(r.abk) || 0, Number(r.cpns) || 0, Number(r.pns) || 0,
          Number(r.pppk) || 0, Number(r.bezettingTotal) || 0,
          ...(r.pensiun || []).map((v: any) => Number(v) || 0),
          ...(r.kebutuhan || []).map((v: any) => Number(v) || 0),
        ];
        const nol = angka({ abk: 0, cpns: 0, pns: 0, pppk: 0, bezettingTotal: 0, pensiun: th.map(() => 0), kebutuhan: th.map(() => 0) });
        const data: (string | number)[][] = [];
        const fills: (string | null)[] = [];
        for (const g of groups || []) {
          if (!g.rows?.length) continue;
          data.push([g.no, g.unit, ...nol]);
          fills.push(this.warnaHeaderGrup(g));
          for (const r of g.rows) {
            data.push([null, r.jabatan, ...angka(r)]);
            fills.push(null);
          }
        }
        this.drawTabelPerencanaan(doc, th, data, fills);
        this.tulisTtd(doc, pejabat);

        // Rekap di halaman bawah, dengan margin lebih kecil agar tabel lebih lebar.
        doc.addPage();
        this.drawRekapPdf(doc, rekapScoped, options.tahun, opdName, 10);
        this.tulisTtd(doc, pejabat);
      } else {
        if (options.includeProfil && profil?.data) {
          const p = profil.data;
          doc.font('Helvetica-Bold').fontSize(11).text('PROFIL DAERAH');
          doc.font('Helvetica').fontSize(9).text(
            [
              `Nama Kabupaten    : ${p.nama_daerah || NAMA_KABUPATEN}`,
              `Kondisi Geografis : ${p.kondisi_geografis || '-'}`,
              `Luas Daratan      : ${this.fmtNumber(p.luas_daratan)} Km²`,
              `Luas Perairan     : ${this.fmtNumber(p.luas_perairan)} Km²`,
              `Jumlah Kecamatan  : ${p.jumlah_kecamatan ?? '-'}`,
              `Jumlah Penduduk   : ${Number(p.jumlah_penduduk) > 0 ? this.fmtNumber(p.jumlah_penduduk) + ' jiwa' : '-'}`,
            ].join('\n'),
          );
          doc.moveDown();
        }

        const rekapRows: any[] = rekap?.rows || [];
        this.drawRekapAdmin(doc, rekapRows);
        doc.addPage();

        doc.addPage();
        const th = rows[0]?.tahunKolom || [options.tahun, options.tahun + 1, options.tahun + 2, options.tahun + 3, options.tahun + 4];
        const rencanaRows: (string | number)[][] = rows.map((r, i) => [
          i + 1,
          options.opdIds?.length === 1 ? r.unit : `${r.opdName} — ${r.unit}`,
          r.jabatan,
          Number(r.abk) || 0,
          Number(r.pns) || 0,
          Number(r.cpns) || 0,
          Number(r.pppk) || 0,
          Number(r.bezettingTotal) || 0,
          ...(r.pensiun || []).map((v: any) => Number(v) || 0),
          ...(r.kebutuhan || []).map((v: any) => Number(v) || 0),
        ]);
        this.drawTable(
          doc,
          ['NO', 'UNIT', 'JABATAN', 'ABK', 'PNS', 'CPNS', 'PPPK', 'JML', ...th.map((t: number) => `P${t}`), ...th.map((t: number) => `K${t}`)],
          rencanaRows,
          [34, 150, 210, 45, 45, 45, 45, 45, 52, 52, 52, 52, 52, 52, 52, 52, 52, 52],
        );
      }

      doc.end();
    });
    return Buffer.concat(chunks);
  }

  /** Admin: seluruh kolom sheet REKAP, dibagi 3 blok agar tetap terbaca di A3. */
  private drawRekapAdmin(doc: PDFKit.PDFDocument, rows: any[]) {
    const no = (r: any, i: number) => r.no != null ? r.no : i + 1;
    const unit = (r: any) => String(r.unit || '');

    doc.font('Helvetica-Bold').fontSize(11).text('REKAPITULASI — PNS (KEADAAN 31 JANUARI)');
    const pnsKeys = ['pns_jpt_madya', 'pns_jpt_pratama', 'pns_admin', 'pns_pawas',
      'guru', 'kesehatan', 'fungsional', 'pelaksana', 'pns_jumlah'];
    this.drawTable(doc,
      ['NO', 'UNIT ORGANISASI', 'Madya', 'Pratama', 'Admin', 'Pengawas', 'Guru', 'Kesehatan', 'Fungsional', 'Pelaksana', 'JUMLAH'],
      rows.map((r, i) => [no(r, i), unit(r), ...pnsKeys.map((k) => Number(r[k]) || 0)]),
      [34, 330, 78, 78, 78, 78, 78, 78, 78, 78, 80]);

    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).text('REKAPITULASI — PPPK (KEADAAN 31 JANUARI)');
    const pppkKeys = ['pppk_madya', 'pppk_pratama', 'pppk_guru', 'pppk_kesehatan',
      'pppk_fungsional', 'pppk_pelaksana', 'pppk_jumlah'];
    this.drawTable(doc,
      ['NO', 'UNIT ORGANISASI', 'Madya', 'Pratama', 'Guru', 'Kesehatan', 'Fungsional', 'Pelaksana', 'JUMLAH'],
      rows.map((r, i) => [no(r, i), unit(r), ...pppkKeys.map((k) => Number(r[k]) || 0)]),
      [34, 360, 90, 90, 90, 90, 90, 90, 92]);

    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).text('REKAPITULASI — KEBUTUHAN ASN & BUP');
    const kebKeys = ['keb_madya', 'keb_pratama', 'keb_admin', 'keb_pengawas',
      'keb_guru', 'keb_kesehatan', 'keb_fungsional', 'keb_pelaksana', 'kebutuhan'];
    this.drawTable(doc,
      ['NO', 'UNIT ORGANISASI', 'Madya', 'Pratama', 'Admin', 'Pengawas', 'Guru', 'Kesehatan', 'Fungsional', 'Pelaksana', 'JUMLAH', 'BUP'],
      rows.map((r, i) => [no(r, i), unit(r), ...kebKeys.map((k) => Number(r[k]) || 0), Number(r.bup) || 0]),
      [34, 300, 72, 72, 72, 72, 72, 72, 72, 72, 76, 66]);
  }

  /** Operator: ringkasan dulu, baru rincian per unit dengan label ramah baca. */
  private drawRekapOperator(doc: PDFKit.PDFDocument, rows: any[], totals: any) {
    const v = (x: any) => Number(x) || 0;
    doc.font('Helvetica-Bold').fontSize(11).text('RINGKASAN OPD');
    this.drawTable(doc,
      ['PNS', 'CPNS', 'PPPK', 'JUMLAH ASN', 'KEBUTUHAN', 'BUP'],
      [[v(totals.pns), v(totals.cpns), v(totals.pppk), v(totals.pns_jumlah), v(totals.kebutuhan), v(totals.bup)]],
      [140, 120, 140, 160, 180, 140]);
    doc.moveDown();
    doc.font('Helvetica-Bold').fontSize(11).text('RINCIAN PER UNIT KERJA');
    this.drawTable(doc,
      ['UNIT KERJA', 'PNS', 'CPNS', 'PPPK', 'JUMLAH', 'KEBUTUHAN', 'BUP'],
      rows.map((r) => [r.unit, v(r.pns), v(r.cpns), v(r.pppk), v(r.pns_jumlah), v(r.kebutuhan), v(r.bup)]),
      [430, 100, 90, 100, 110, 140, 90]);
  }

  /**
   * Halaman REKAP untuk PDF operator — kolom & urutan sama persis dengan
   * view Rekap (REKAP_GROUPS), hanya baris milik OPD operator.
   */
  private drawRekapPdf(
    doc: PDFKit.PDFDocument,
    rows: any[],
    tahun: number,
    opdName: string,
    marginX = 10,
  ) {
    doc.y += 20; // turunkan seluruh blok (judul + tabel), bukan tabel saja
    doc.font('Helvetica-Bold').fontSize(11)
      .text(`REKAPITULASI DATA KEPEGAWAIAN TAHUN ${tahun}`, { align: 'center' });
    doc.font('Helvetica').fontSize(10)
      .text(`${opdName} KABUPATEN LAMONGAN`, { align: 'center' });
    // Jarak singkat antara judul dan tabel
    doc.text('', { align: 'center' });
    doc.text('', { align: 'center' });
    const rowH = 14;
    const widths = [26, 250, 60, ...REKAP_KOLOM.map(() => 30), 60];
    const pageW = doc.page.width - marginX * 2;
    const scale = Math.min(1, pageW / widths.reduce((a, b) => a + b, 0));
    const w = widths.map((x) => x * scale);
    const left = marginX + (pageW - w.reduce((a, b) => a + b, 0)) / 2;
    const xAt = (i: number) => left + w.slice(0, i).reduce((a, b) => a + b, 0);
    const box = (x: number, y: number, width: number, height = rowH) => {
      doc.rect(x, y, width, height).stroke();
    };
    const span = (y: number, teks: string, from: number, to: number, height = rowH, size = 6) => {
      const x = xAt(from);
      const width = w.slice(from, to).reduce((a, b) => a + b, 0);
      box(x, y, width, height);
      doc.font('Helvetica-Bold').fontSize(size).text(teks, x + 1, y + (height === rowH ? 4 : 9), {
        width: width - 2, align: 'center',
      });
    };

    let y = doc.y + 4;
    doc.save().lineWidth(0.8).strokeColor('#000000');
    span(y, 'NO', 0, 1, rowH * 2);
    span(y, 'UNIT ORGANISASI', 1, 2, rowH * 2);
    span(y, 'TIPE OPD', 2, 3, rowH * 2);
    let c = 3;
    for (const g of REKAP_GRUP) {
      span(y, g.label, c, c + g.columns.length);
      c += g.columns.length;
    }
    span(y, REKAP_BUP_LABEL, c, c + 1, rowH * 2);
    y += rowH;

    doc.save().lineWidth(0.6).strokeColor('#000000');
    REKAP_KOLOM.forEach((kol, i) => {
      const x = xAt(3 + i);
      box(x, y, w[3 + i]);
      doc.font('Helvetica-Bold').fontSize(5.5).text(kol.label, x + 1, y + 4, {
        width: w[3 + i] - 2, align: 'center',
      });
    });
    doc.restore();
    doc.restore(); // kembalikan state header pertama
    y += rowH;

    const tulisBaris = (cells: (string | number)[], tebal = false) => {
      doc.save().lineWidth(0.6).strokeColor('#000000');
      for (let i = 0; i < w.length; i++) {
        const x = xAt(i);
        box(x, y, w[i]);
        doc.font(tebal ? 'Helvetica-Bold' : 'Helvetica').fontSize(5.5).fillColor('black')
          .text(String(cells[i] ?? ''), x + 1, y + 3, {
            width: w[i] - 2, align: i === 1 ? 'left' : 'center',
            ellipsis: true, height: rowH - 2,
          });
      }
      doc.restore();
      y += rowH;
    };

    const fmt = (v: any) => (Number(v) || 0).toLocaleString('id-ID');
    rows.forEach((r, i) => {
      tulisBaris([
        i + 1, r.unit ?? '', r.tipe_opd || '-',
        ...REKAP_KOLOM.map((kol) => fmt(r[kol.key])),
        fmt(r.bup),
      ]);
    });

    const total = REKAP_KOLOM.map((kol) =>
      rows.reduce((n: number, r: any) => n + (Number(r[kol.key]) || 0), 0)
    );
    const totalBup = rows.reduce((n: number, r: any) => n + (Number(r.bup) || 0), 0);
    tulisBaris([
      '', 'JUMLAH SELURUHNYA', '', ...total.map(fmt), fmt(totalBup),
    ], true);
  }

  /**
   * Tabel PERNCANAAN untuk PDF operator: header dua level mengikuti view
   * Perencanaan dan setiap sel diberi grid agar mudah dibaca.
   */
  private drawTabelPerencanaan(
    doc: PDFKit.PDFDocument,
    th: number[],
    rows: (string | number)[][],
    fills: (string | null)[],
  ) {
    const rowH = 15;
    const widths = [34, 330, 45, 45, 45, 45, 55, ...th.map(() => 45), ...th.map(() => 50)];
    const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const scale = Math.min(1, pageW / widths.reduce((a, b) => a + b, 0));
    const w = widths.map((x) => x * scale);
    const total = w.reduce((a, b) => a + b, 0);
    // Pusatkan tabel secara horizontal agar margin kiri & kanan sama.
    const left = doc.page.margins.left + (pageW - total) / 2;
    const xAt = (i: number) => left + w.slice(0, i).reduce((a, b) => a + b, 0);
    const box = (x: number, y: number, width: number, height = rowH) => {
      doc.rect(x, y, width, height).stroke();
    };
    const spanLabel = (y: number, text: string, from: number, to: number, height = rowH) => {
      const x = xAt(from);
      const width = w.slice(from, to).reduce((a, b) => a + b, 0);
      box(x, y, width, height);
      doc.font('Helvetica-Bold').fontSize(7).text(text, x + 2, y + (height === rowH ? 4 : 9), {
        width: width - 4, align: 'center',
      });
    };
    const header1 = (y: number) => {
      doc.save().lineWidth(1).strokeColor('#000000');
      // Kolom tanpa sub-header digabung ke bawah (rowspan 2) agar lebih rapi.
      spanLabel(y, 'NO', 0, 1, rowH * 2);
      spanLabel(y, 'NAMA UNIT ORGANISASI DAN NAMA JABATAN', 1, 2, rowH * 2);
      spanLabel(y, 'ABK', 2, 3, rowH * 2);
      spanLabel(y, 'Bezetting', 3, 6);
      spanLabel(y, 'JUMLAH', 6, 7, rowH * 2);
      spanLabel(y, 'Pensiun', 7, 7 + th.length);
      spanLabel(y, 'Kebutuhan', 7 + th.length, 7 + 2 * th.length);
      doc.restore();
    };
    const header2 = (y: number) => {
      doc.save().lineWidth(0.8).strokeColor('#000000');
      const labels: Record<number, string> = { 3: 'CPNS', 4: 'PNS', 5: 'PPPK' };
      th.forEach((t, i) => {
        labels[7 + i] = String(t);
        labels[7 + th.length + i] = String(t);
      });
      for (let c = 0; c < w.length; c++) {
        // 0,1,2,6 sudah menyatu di baris pertama (rowspan).
        if (c === 0 || c === 1 || c === 2 || c === 6) continue;
        const x = xAt(c);
        box(x, y, w[c]);
        doc.font('Helvetica-Bold').fontSize(6.5).text(labels[c] ?? '', x + 1, y + 4, {
          width: w[c] - 2, align: 'center',
        });
      }
      doc.restore();
    };

    let y = doc.y;
    header1(y); y += rowH;
    header2(y); y += rowH;

    // Baris total tepat di bawah header, sebelum data.
    const jumlah: number[] = w.map(() => 0);
    for (const row of rows) {
      for (let c = 2; c < w.length; c++) jumlah[c] += Number(row[c]) || 0;
    }
    doc.save();
    doc.rect(left, y, total, rowH).fill('#F1F5F9');
    doc.restore();
    doc.save().lineWidth(0.7).strokeColor('#000000');
    for (let c = 0; c < w.length; c++) {
      const x = xAt(c);
      box(x, y, w[c]);
      const teks = c === 0 ? '' : c === 1
        ? 'JUMLAH SELURUHNYA'
        : jumlah[c].toLocaleString('id-ID');
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor('black').text(teks, x + 2, y + 3, {
        width: w[c] - 4, align: c === 1 ? 'left' : 'center',
        ellipsis: true, height: rowH - 2,
      });
    }
    doc.restore();
    y += rowH;

    let idx = 0;
    for (const row of rows) {
      if (y + rowH > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        y = doc.page.margins.top;
        header1(y); y += rowH;
        header2(y); y += rowH;
      }
      const fill = fills[idx++];
      if (fill) {
        doc.save();
        doc.rect(left, y, total, rowH).fill(this.warnaPdf(fill));
        doc.restore();
      }
      doc.save().lineWidth(0.7).strokeColor('#000000');
      for (let c = 0; c < w.length; c++) {
        const x = xAt(c);
        box(x, y, w[c]);
        const cell = row[c] ?? '';
        doc.font('Helvetica').fontSize(6.5).fillColor('black').text(String(cell), x + 2, y + 3, {
          width: w[c] - 4, align: c === 1 ? 'left' : 'center',
          ellipsis: true, height: rowH - 2,
        });
      }
      doc.restore();
      y += rowH;
    }
  }

  private warnaPdf(argb: string): string {
    return `#${argb.slice(-6)}`;
  }

  /** Blok tanda tangan: teks rata kiri, ditempatkan di sisi paling kanan halaman. */
  /** EYD: huruf kapital di awal kata, kecuali kata kecil seperti "dan". */
  private eydJudul(teks: string): string {
    const kecil = new Set([
      'dan', 'di', 'dari', 'yang', 'ke', 'untuk', 'pada', 'dalam',
      'atau', 'juga', 'bagi', 'dengan', 'tentang', 'oleh',
    ]);
    return String(teks || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .map((kata, i) =>
        i > 0 && kecil.has(kata)
          ? kata
          : kata.charAt(0).toUpperCase() + kata.slice(1)
      )
      .join(' ');
  }

  private tulisTtd(doc: PDFKit.PDFDocument, pejabat: { jabatan: string; nama: string; nip: string } | null) {
    const tanggal = new Intl.DateTimeFormat('id-ID', {
      day: 'numeric', month: 'long', year: 'numeric',
    }).format(new Date());
    const lines = [
      `Lamongan, ${tanggal}`,
      this.eydJudul(pejabat?.jabatan || '-'),
      '', '', '', '', // 4 enter
      pejabat?.nama || '-',
      `NIP. ${pejabat?.nip || '-'}`,
    ];
    const lebarBlok = 340;
    const x = doc.page.width - doc.page.margins.right - lebarBlok;
    let y = doc.y + 16;
    if (y + lines.length * 14 > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      y = doc.page.margins.top + 16;
    }
    doc.font('Helvetica').fontSize(9).fillColor('black');
    for (const line of lines) {
      doc.text(line, x, y, { width: lebarBlok, align: 'left' });
      y += 14;
    }
  }

  private drawTable(
    doc: PDFKit.PDFDocument,
    headers: string[],
    rows: (string | number)[][],
    widths: number[],
    rowFills: (string | null)[] = [],
  ) {
    const top = doc.y;
    const rowH = 15;
    const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const scale = Math.min(1, pageW / widths.reduce((a, b) => a + b, 0));
    const w = widths.map((x) => x * scale);

    const header = (y: number) => {
      doc.font('Helvetica-Bold').fontSize(7);
      let x = doc.page.margins.left;
      headers.forEach((h, i) => {
        doc.text(String(h), x + 2, y + 3, { width: w[i] - 4, align: 'center' });
        x += w[i];
      });
      doc.moveTo(doc.page.margins.left, y + rowH).lineTo(doc.page.margins.left + w.reduce((a, b) => a + b, 0), y + rowH).stroke();
    };

    let y = top;
    let idx = 0;
    header(y);
    y += rowH;
    doc.font('Helvetica').fontSize(6.5);
    for (const row of rows) {
      if (y + rowH > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        y = doc.page.margins.top;
        header(y);
        y += rowH;
        doc.font('Helvetica').fontSize(6.5);
      }
      const fill = rowFills[idx++];
      if (fill) {
        doc.save();
        doc.rect(doc.page.margins.left, y, w.reduce((a, b) => a + b, 0), rowH)
          .fill(this.warnaPdf(fill));
        doc.restore();
      }
      let x = doc.page.margins.left;
      row.forEach((cell, i) => {
        doc.text(String(cell ?? ''), x + 2, y + 3, {
          width: w[i] - 4,
          align: typeof cell === 'number' ? 'right' : 'left',
          ellipsis: true,
          height: rowH - 2,
        });
        x += w[i];
      });
      y += rowH;
    }
  }
}
