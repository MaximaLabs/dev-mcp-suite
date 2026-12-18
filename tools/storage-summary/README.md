# Storage summary baseline

Alat Rust ini menghitung enam angka untuk dashboard dari satu direktori lokal yang dipilih secara eksplisit. Jalankan dari direktori ini dengan Cargo stable dan Node 18 atau lebih baru.

```sh
cargo build --release --locked --offline
cargo test --locked --offline
node check.mjs
```

Untuk mengukur waktu dan memori di Linux dengan GNU time, jalankan `node check.mjs --bench`. Pengujian membuat data sintetis sementara dan menghapusnya setelah selesai. Untuk pemakaian mandiri, jalankan `target/release/storage-summary <storage-root>` dengan direktori yang sudah ada.

## Kontrak

- Keluaran JSON berisi `totals.notes`, `totals.journalProjects`, `totals.checkpoints`, `projectCount`, `noteProjects` dan `checkpointProjects`. Nama proyek hanya dipakai untuk deduplikasi lokal.
- Satu proyek dihitung sekali di gabungan vault, jurnal dan checkpoint. Catatan harus berupa berkas reguler berakhiran `.md`. Setiap direktori snapshot dihitung sebagai satu checkpoint.
- Pembacaan jurnal memakai blok 4 KiB dan berhenti pada baris pertama yang berisi data. Sama seperti penghitung Node, baris parsial tetap dihitung. Waktu aktivitas dan peringkat proyek tersedia lewat `stats --json`.
- Store yang belum dibuat menyumbang nol. Rust membutuhkan root yang ada dan direktori penyimpanan biasa. Gunakan data lokal tanpa symlink. Argumen salah menghasilkan kode 2. Kegagalan baca menghasilkan kode 1 dan pesan generik.

## Pengukuran lokal

Median 11 pengukuran sesudah satu pemanasan per kasus di Linux dengan Node 24.22.3 dan Rust 1.100.0 mode release. Dua kolom berikut mengukur keluaran enam angka yang sama dari proses Node yang sudah berjalan. Kolom kedua tersedia saat modul statistik mengekspor `computeStorageSummary`. Kolom terakhir mencakup peluncuran proses baru dan pembacaan JSON.

| Data sintetis | Node di proses aktif | Rust dipanggil dari Node |
| --- | ---: | ---: |
| Tiga proyek, dua entri dan satu jurnal berisi baris kosong | 0,164 ms | 1,587 ms |
| Tiga proyek, satu jurnal 100.000 baris dan satu jurnal dua entri | 0,099 ms | 1,996 ms |
| 256 proyek dengan masing-masing satu catatan, entri dan checkpoint | 6,060 ms | 6,900 ms |

Untuk jurnal panjang, CLI Rust mandiri membutuhkan 2,511 ms dan median RSS puncak 2.048 KiB. CLI Node membutuhkan 101,322 ms dan 99.216 KiB untuk laporan lengkap yang juga memproses waktu aktivitas dan peringkat. Kedua pengukuran CLI menyertakan waktu mulai proses dan GNU time. Cakupan kerja berbeda sehingga angka ini hanya menjadi acuan biaya masing-masing jalur.

## Keputusan

Pertahankan Rust sebagai alat baca-saja terpisah. Biaya proses baru masih lebih tinggi pada ketiga kasus. Sebelum integrasi, ukur pemakaian ulang proses atau binding lokal pada beban yang representatif, latensi p95, memori gabungan, dan dukungan lintas platform. Syarat pertama adalah kesetaraan enam angka dan kegagalan yang jelas saat data gagal dibaca.

Paket npm berjalan mandiri dengan Node. Untuk rollback, hentikan pemakaian alat ini dan gunakan `stats --json`. Menghapus alat beserta workflow kesetaraannya cukup untuk membatalkan eksperimen.
