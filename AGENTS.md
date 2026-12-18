# AGENTS.md — Standar MaximaLabs (pelajaran Wingman-Clutch)

dev-mcp-suite — kandidat publik Codex for OSS. Jangan rename; bukti usage yang dinilai. Merge PR berurutan sesudah approval manusia, jangan bypass branch protection; npm publish hanya tag v* sesudah bump version.

## Standar repo (wajib)
- Metadata: deskripsi satu kalimat + status (aktif/legacy/arsip), homepage bila live, topics, lisensi eksplisit. Repo legacy punya README/CANONICAL penunjuk ke repo kanonis.
- README dua lapis: satu layar pintu depan (tagline, badge CI, live/status, Kenapa, Fitur, Cara jalan lokal, Struktur, Gerbang mutu, Deploy, Dokumentasi, Tim); detail panjang di `docs/`, bukan menumpuk di README.
- Branch: satu topik per PR, nama `feat/…` `fix/…` `docs/…` `chore/…`; branch terhapus otomatis sesudah merge; jangan menumpuk branch basi. Standar default `main` (rename repo lama sesudah freeze rilis berjalan).
- Commit: Conventional Commits berscope, mis. `feat(olympus): …`, `fix(pythia): …`. Tanpa atribusi AI (tanpa Co-authored-by bot / Generated-by) di commit & PR.
- Hygiene: artefak runtime (`*.pid`, log, DB lokal, target/) tidak di-commit. Secret tidak pernah di repo/chat/log/screenshot; credential lewat Vault/form owner write-only. Pola generik dokumen kantor boleh, nama klien/orang/PII tidak dipublikasikan.
- CI gerbang mutu: test + audit + hygiene (secret-pattern, artefak runtime, judul PR konvensional) hijau sebelum merge. Deploy 200/test hijau bukan bukti visual/beban/profit — evidence gate & penilaian Verry yang menentukan.
- Codebase & routing Inggris, clean URL; UI pengguna Bahasa Indonesia. Login 50/50, `/home` pra-login saja, sesudah login workspace, refresh tetap halaman sama (kecuali lockdown yang berlaku).
- Kerja lokal dulu, server hanya deployment/runtime. Integrasi eksternal mulai shadow read-only, flag tulis OFF; menyalakan tulis butuh gate + persetujuan eksplisit terpisah.
