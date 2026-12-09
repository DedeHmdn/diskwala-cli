# diskwala-cli

CLI Node.js tanpa dependensi untuk DiskWala: unggah file, ambil share link, cek metadata, dan unduh file lewat sesi web.

```
node diskwala.js upload video.mkv
# https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

## Status

| Perintah | Login | Diuji ke server asli |
|---|---|---|
| `info` | tidak | ya |
| `upload` | ya (cookie) | belum, butuh sesi nyata |
| `resolve` | ya (cookie) | belum, butuh sesi nyata |
| `download` | ya (cookie) | belum, butuh sesi nyata |

`info` jalan tanpa login karena `POST /file/temp_info` memang publik. Upload dan unduh tidak bisa tanpa sesi; alasannya di bawah.

## Kenapa butuh cookie

Hasil probe langsung ke API DiskWala (Desember 2026):

- `POST https://udapi.diskwala.com/api/v1/file/s3/presign` → `401 {"message":"Please login again"}`
- `POST .../file/add_file` → `401`, `POST .../file/get_files` → `401`, `POST .../file/sign` → `401`
- `POST https://api.diskwala.com/api/v2/android/np_lelo` → `401 {"error":"missing_token"}`
- `POST .../v2/android/token/refresh` → `401 {"error":"attestation_required"}`
- `POST .../v2/android/attest/verify` hanya menerima rantai sertifikat hardware Android
- `GET https://cdns3in.diskwala.com/<id>` → `403 x-dw-sig: missing`

Tanda tangan CDN dibuat aplikasi Android dari key di Keystore (`attest_key_alias`), lalu diverifikasi lewat attestation. Tidak ada jalur web atau API publik yang memberi URL unduhan langsung. Karena itu satu-satunya jalan dari Node adalah memakai cookie sesi web yang sudah login Google.

Cookie itu juga yang dipakai untuk upload: `presign` → `PUT` ke storage → `add_file`.

## Pasang

Butuh Node.js 18 atau lebih baru. Tidak ada `npm install`.

```bash
git clone https://github.com/DedeHmdn/diskwala-cli.git
cd diskwala-cli
node diskwala.js --help
```

## Ambil cookie

Panduan langkah demi langkah, termasuk contoh format cookie, ada di [TUTORIAL.md](TUTORIAL.md).

Singkatnya:

1. Buka `https://www.diskwala.com` dan login dengan Google.
2. Buka DevTools → Application → Cookies → `https://www.diskwala.com`.
3. Salin cookie sesi (biasanya bernama `token`) sebagai `nama=nilai`.
4. Simpan dan cek:

```bash
node diskwala.js auth --cookie "token=eyJ..."
```

Cookie disimpan di `~/.config/diskwala/cookie` dengan mode `0600`. Bisa juga memberi file:

```bash
node diskwala.js auth --cookie-file cookies.txt
```

`--cookie-file` menerima tiga format: header mentah (`token=...`), `cookies.txt` Netscape, dan JSON export EditThisCookie.

Cookie ini setara password akun. Jangan di-commit, jangan dibagikan.

## Pakai

Upload:

```bash
node diskwala.js upload video.mkv
node diskwala.js upload video.mkv --name "Episode 01.mkv"
node diskwala.js upload video.mkv --json
```

Metadata tanpa login:

```bash
node diskwala.js info https://www.diskwala.com/app/6aaf568817fa9fcfda4c128a
```

Cari URL unduhan:

```bash
node diskwala.js resolve https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

Unduh:

```bash
node diskwala.js download https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
node diskwala.js download 6b17b8dc1c3d066e0e3b7bd5 -o film.mkv --force
```

Untuk file orang lain yang object key-nya tidak terlihat dari sesi kamu:

```bash
node diskwala.js download <url> --key "<s3Key>"
```

## Perintah

```
upload <file>          Unggah, cetak share URL
info <url|id>          Metadata publik
resolve <url|id>       Cetak URL unduhan
download <url|id>      Unduh ke disk
auth                   Validasi cookie tersimpan
```

Opsi:

```
--cookie <string>      Header Cookie mentah
--cookie-file <path>   File cookie (mentah / Netscape / JSON)
-o, --out <path>       Path hasil unduhan
--name <nama>          Nama file saat upload
--key <s3Key>          Object key untuk file milik orang lain
--force                Timpa file yang sudah ada
--json                 Keluaran JSON
```

Environment: `DISKWALA_COOKIE`, `DISKWALA_API`, `DISKWALA_WEB`.

## Cara kerja

Upload:

1. `POST /file/s3/presign` body `{method:"PUT", key:<nama>}` → `{url, key}`.
2. `PUT` isi file ke `url` dengan `Content-Length`.
3. `POST /file/add_file` body `{type,name,s3Key,size,extension,s3Company:"cloudflare",source:"dashboard"}` → `_id`.
4. Share URL: `https://www.diskwala.com/app/<_id>`.

Object key dicatat di `~/.config/diskwala/index.json`, jadi `download` untuk file yang baru diunggah tidak perlu mencari key lagi.

Unduh:

1. `POST /file/temp_info` body `{id}` → nama, ukuran, tipe.
2. `POST /file/sign` body `{id}` → URL bertanda tangan.
3. Kalau tidak ada, `POST /file/s3/presign` body `{method:"GET", key}` → URL S3.
4. `GET` URL, ikuti redirect, tulis ke `<nama>.part-<pid>`, lalu `rename`.

Kalau dua-duanya ditolak, CLI menampilkan status HTTP dari masing-masing jalur.

## Batasan

- Upload memakai satu `PUT`, bukan multipart. Batas 4 GB, sama seperti aplikasi web.
- Nama file bisa disamarkan server dengan tanda bintang; CLI memakai nama itu apa adanya.
- Key file orang lain tidak diberikan ke sesi lain. Tanpa `--key`, `download` hanya jalan untuk file yang kamu unggah.
- Cookie kedaluwarsa seperti sesi browser biasa; login ulang kalau `auth` gagal.

## Catatan verifikasi

`info`, alur upload (`presign` → `PUT` → `add_file`), dan resolusi key diuji terhadap server DiskWala asli sampai batas `401` (tanpa sesi) dan terhadap mock server untuk alur penuh, termasuk perbandingan byte hasil unduhan.

`/file/sign` terkonfirmasi ada karena membalas `401`, bukan `404`. Isi responsnya belum pernah dilihat karena tidak ada akun DiskWala di mesin build. Kalau `/file/sign` mengembalikan URL CDN bertanda tangan, unduhan jalan langsung; kalau tidak, CLI jatuh ke `presign GET`.

## Lisensi

MIT
