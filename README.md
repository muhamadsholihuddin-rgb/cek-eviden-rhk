# RHK Final 2026

Aplikasi web untuk menghitung jumlah berkas eviden RHK 1 sampai 9 selama tahun 2026
dari tautan folder Google Drive tahunan.

## Cara pakai

1. Buka aplikasi, tempel tautan folder Google Drive RHK tahunan.
2. Folder harus dibuka lewat tautan: **Bagikan → Siapa saja yang memiliki link**
   (*Anyone with the link*). Subfolder di dalamnya ikut terbaca.
3. Klik **Cek Eviden**. Dashboard menampilkan total berkas, jumlah per RHK 1–9,
   penanda merah untuk RHK yang kosong, dan daftar berkas per RHK yang bisa dibuka.
4. Tombol **Salin Ringkasan** menyalin rekap teks siap tempel (mis. ke WhatsApp).

## Cara kerja

- HTML/CSS/JS statis (`index.html`) + fungsi serverless Vercel (`api/cek.js`).
- Folder publik dibaca tanpa login dan tanpa kunci API lewat tampilan folder
  tertanam Google Drive (`embeddedfolderview`), ditelusuri rekursif ke subfolder.
- Nomor RHK dikenali dari nama folder/berkas: `RHK 1`, `RHK1`, `1. ...`, `8.3 ...`, dst.
  Berkas di subfolder bulan dihitung ke RHK induknya.
- Berkas yang namanya menyebut tahun selain 2026 tidak dihitung.
- Tidak ada data pengguna yang disimpan.

## Deploy

Impor repo ini di [vercel.com/new](https://vercel.com/new), preset **Other**,
tanpa perintah build. Folder `api/` otomatis menjadi fungsi serverless.
