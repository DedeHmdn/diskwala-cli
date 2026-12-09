# Tutorial lengkap

Panduan dari nol sampai file terunggah dan bisa diunduh lagi. Semua contoh cookie di bawah **palsu**; jangan pakai nilainya.

## 1. Yang perlu disiapkan

- Node.js 18+ (`node -v`)
- Git
- Akun Google yang bisa login ke `https://www.diskwala.com`
- Browser desktop (Chrome, Edge, atau Firefox) untuk mengambil cookie

```bash
git clone https://github.com/DedeHmdn/diskwala-cli.git
cd diskwala-cli
node diskwala.js --help
```

Tidak ada `npm install`. Tool ini hanya memakai modul bawaan Node.

## 2. Kenapa perlu cookie

Upload dan unduh di DiskWala dijaga sesi. Tanpa sesi:

- `presign`, `add_file`, `get_files`, `file/sign` → `401 Please login again`
- `np_lelo` Android → `401 missing_token`
- CDN `cdns3in.diskwala.com` → `403 x-dw-sig: missing`

Cookie sesi web adalah jalan terpendek. `info` tetap bisa tanpa cookie.

## 3. Ambil cookie dari browser

### Chrome / Edge

1. Buka `https://www.diskwala.com`, klik **Sign in**, login dengan Google.
2. Setelah masuk dashboard, tekan `F12`.
3. Tab **Network**, isi filter `udapi.diskwala.com`.
4. Klik salah satu menu di dashboard (misalnya **My Files**) supaya muncul request.
5. Klik request itu → **Headers** → **Request Headers** → baris `cookie:`.
6. Klik kanan nilainya → **Copy value**.

Nilainya seperti:

```
token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjY2MDAwMDAwMDAwMDAwMDAwMDAwMDAwMCIsImVtYWlsIjoiY29udG9oQGV4YW1wbGUuY29tIiwiaWF0IjoxNzk2Nzg5MDAwfQ.CONTOH_SIGNATURE_BUKAN_TOKEN_ASLI; _ga=GA1.1.123456789.1796789000
```

Itu **contoh**. Token asli jauh lebih panjang dan tanda tangannya acak.

Kalau tidak ada request `udapi`, pakai cara kedua:

1. Tab **Application** → **Storage** → **Cookies** → `https://www.diskwala.com`.
2. Cari cookie bernama `token` (bisa juga `jwt` atau `__Secure-token`).
3. Salin kolom **Value**, tulis sebagai `token=<value>`.

### Firefox

1. Login di `https://www.diskwala.com`.
2. `F12` → **Storage** → **Cookies** → `https://www.diskwala.com`.
3. Salin cookie `token` → `token=<value>`.

### Banyak cookie sekaligus

Kalau tidak yakin cookie mana yang dipakai, salin **seluruh** baris `cookie:` dari DevTools. Tool menerima header mentah apa adanya:

```
token=eyJ...; _ga=GA1.1...; g_state={"i_l":0}
```

## 4. Simpan dan cek cookie

```bash
node diskwala.js auth --cookie "token=eyJ..."
```

Kalau benar:

```
login OK: Nama Kamu
```

Cookie disimpan di `~/.config/diskwala/cookie` dengan permission `0600`. Perintah berikutnya tidak perlu `--cookie` lagi.

Cek isi yang tersimpan:

```bash
cat ~/.config/diskwala/cookie
```

## 5. Format file cookie

### A. Header mentah

`cookies.txt`:

```
token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjY2MDAwMDAwMDAwMDAwMDAwMDAwMDAwMCJ9.CONTOH
```

```bash
node diskwala.js auth --cookie-file cookies.txt
```

### B. Netscape cookies.txt

Pisahkan kolom dengan **tab**, bukan spasi:

```
.diskwala.com	TRUE	/	TRUE	1831349663	token	eyJhbGciOiJIUzI1NiJ9.CONTOH
.diskwala.com	TRUE	/	FALSE	1831349663	_ga	GA1.1.123456789.1796789000
```

Kolom: `domain`, `includeSubdomains`, `path`, `secure`, `expiry`, `name`, `value`.

### C. JSON export (EditThisCookie / Cookie-Editor)

```json
[
  {
    "domain": ".diskwala.com",
    "name": "token",
    "value": "eyJhbGciOiJIUzI1NiJ9.CONTOH",
    "path": "/",
    "secure": true,
    "httpOnly": true,
    "expirationDate": 1831349663
  }
]
```

Tool memfilter domain `diskwala.com` / `diskwala.net` otomatis.

## 6. Upload

```bash
node diskwala.js upload video.mkv
```

Contoh keluaran:

```
https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
video.mkv - 184 MB - key video.mkv
```

Baris pertama (stdout) adalah share URL. Baris kedua (stderr) info file dan object key.

Opsi:

```bash
node diskwala.js upload video.mkv --name "Episode 01.mkv"
node diskwala.js upload video.mkv --json
```

Contoh `--json`:

```json
{
  "id": "6b17b8dc1c3d066e0e3b7bd5",
  "url": "https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5",
  "key": "video.mkv",
  "name": "video.mkv",
  "size": 193139712,
  "type": "video/x-matroska"
}
```

Object key dicatat di `~/.config/diskwala/index.json`, jadi download file itu nanti tidak perlu mencari key.

## 7. Cek metadata tanpa login

```bash
node diskwala.js info https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

```
id       : 6b17b8dc1c3d066e0e3b7bd5
nama     : video.mkv
ukuran   : 184 MB
tipe     : video/x-matroska
uploader : Nama Uploader
share    : https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

Nama file bisa disamarkan server dengan tanda bintang. Itu dari DiskWala, bukan tool.

## 8. Resolve dan download

Cetak URL unduhan saja:

```bash
node diskwala.js resolve https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

Unduh:

```bash
node diskwala.js download https://www.diskwala.com/app/6b17b8dc1c3d066e0e3b7bd5
```

```
tersimpan: /home/kamu/video.mkv (184 MB)
```

Pilih path dan timpa file lama:

```bash
node diskwala.js download 6b17b8dc1c3d066e0e3b7bd5 -o film.mkv --force
```

File ditulis ke `film.mkv.part-<pid>` dulu, lalu di-`rename`. Unduhan yang putus tidak meninggalkan file setengah jadi dengan nama akhir.

Untuk file milik orang lain yang key-nya tidak terlihat dari sesi kamu:

```bash
node diskwala.js download <url> --key "object-key-dari-pemilik"
```

## 9. Alur yang disarankan

```bash
# sekali
node diskwala.js auth --cookie "token=eyJ..."

# tiap kali
node diskwala.js upload video.mkv
node diskwala.js info <share-url>
node diskwala.js download <share-url>
```

## 10. Kalau gagal

| Pesan | Arti | Solusi |
|---|---|---|
| `HTTP 401 Please login again` | Cookie kosong / kedaluwarsa | Ambil cookie baru, `auth` ulang |
| `HTTP 401 (cookie sesi tidak valid)` | Cookie ada tapi ditolak | Pastikan menyalin cookie `www.diskwala.com`, bukan domain lain |
| `HTTP 403 ... x-dw-sig` | URL CDN minta tanda tangan aplikasi | Kirim output lengkap; jalur `sign`/`presign` tidak menghasilkan URL yang diterima |
| `object key ... tidak tersedia` | File orang lain | Pakai `--key`, atau unduh lewat aplikasi DiskWala |
| `file sudah ada` | Path tujuan sudah terisi | `--force` |
| `file kosong tidak bisa diunggah` | Ukuran 0 byte | Isi file dulu |
| `melebihi batas 4 GB` | Batas satu PUT | Pecah file |
| `tidak ada cookie diskwala di ...` | File cookie salah domain | Pastikan domain `.diskwala.com` |

Debug manual:

```bash
node diskwala.js auth --cookie "token=..." --json
curl -i -X POST https://udapi.diskwala.com/api/v1/file/temp_info \
  -H 'content-type: application/json' \
  -H 'origin: https://www.diskwala.com' \
  -d '{"id":"6aaf568817fa9fcfda4c128a"}'
```

## 11. Keamanan

- Cookie sesi = akses penuh ke akun. Jangan kirim ke chat publik, screenshot, atau commit.
- Tool menyimpan cookie di `~/.config/diskwala/cookie` mode `0600`.
- Hapus dengan `rm ~/.config/diskwala/cookie` kapan saja.
- Logout dari DiskWala membatalkan cookie di server.

## 12. Batasan yang jujur

- Upload memakai satu `PUT`, bukan multipart. Batas 4 GB.
- Nama file dari server bisa bertanda bintang.
- Download file orang lain butuh object key; key tidak diberikan ke sesi lain.
- `/file/sign` sudah dipastikan ada (balas `401`, bukan `404`), tetapi isi responsnya belum pernah dilihat tanpa akun nyata. Kalau jalur itu tidak memberi URL, tool jatuh ke `presign GET`.
- CDN `cdns3in` tetap menolak request tanpa `x-dw-sig` yang dibuat aplikasi Android.
