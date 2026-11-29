# Pengingat absensi: email dan notifikasi HP

Fitur ini mengirim pengingat ke:
- **Wali murid** yang siswanya belum tercatat hari ini dan belum punya pengajuan izin atau sakit.
- **Wali kelas** yang kelasnya masih punya siswa belum tercatat.

Saluran: notifikasi dalam aplikasi (selalu), email, dan notifikasi push yang tampil di bagian atas layar HP.
Semuanya MATI bawaan. Super Admin menyalakannya di **Pengaturan > Pengingat absensi**.

## 1. Pasang paket (sekali saja, di komputer Anda)
```
npm install nodemailer web-push
npm install -D @types/nodemailer @types/web-push
```

## 2. Jalankan migrasi
Di Supabase SQL Editor, jalankan hanya `supabase/migrations/030_reminders.sql`.

## 3. Email (Gmail)
1. Akun Google pengirim harus memakai verifikasi 2 langkah.
2. Buat **Kata sandi aplikasi** di myaccount.google.com > Keamanan > Kata sandi aplikasi.
3. Di Vercel > Settings > Environment Variables isi: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER` (alamat Gmail), `SMTP_PASS` (kata sandi aplikasi, BUKAN kata sandi Gmail), `EMAIL_FROM` (misalnya `Absensi SDN Pandian 1 <alamat@gmail.com>`).
4. Gmail membatasi sekitar 500 email per hari. Cukup untuk sekolah ini, tetapi jangan dipakai untuk hal lain.

## 4. Notifikasi HP (Web Push)
1. Buat kunci sekali: `npx web-push generate-vapid-keys`.
2. Isi di Vercel: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (kunci publik), `VAPID_PRIVATE_KEY` (kunci privat, rahasia), `VAPID_SUBJECT` (`mailto:` diikuti email admin).
3. Redeploy.
4. Setiap wali murid dan guru menekan **Aktifkan notifikasi** di menu Notifikasi pada HP masing-masing. Tanpa itu, notifikasi layar HP tidak sampai (email dan dalam aplikasi tetap sampai).
5. iPhone: notifikasi hanya bekerja bila aplikasi dibuka dari ikon di Layar Utama (Bagikan > Tambahkan ke Layar Utama), iOS 16.4 atau lebih baru.
6. Notifikasi push hanya bekerja pada versi yang sudah di-deploy (HTTPS), tidak pada `npm run dev`.

## 5. Jadwal otomatis
`vercel.json` menjadwalkan `/api/cron/reminders` pukul 02.00 UTC (09.00 WIB) Senin sampai Jumat. Vercel paket gratis hanya mengizinkan satu kali per hari dan waktunya bisa bergeser sampai sekitar satu jam. Jam tidak dapat diubah dari halaman pengaturan; ubah `schedule` di `vercel.json` bila perlu. Pengiriman dilewati bila hari itu libur atau fitur dimatikan, dan setiap penerima hanya dikirimi sekali sehari.

## 6. Isi pesan
Bawaan memakai template sistem. Super Admin dapat memilih **Tulis sendiri** dengan kata pengganti `{nama_siswa}`, `{kelas}`, `{jumlah}`, `{tanggal}`, `{sekolah}`.

## Catatan privasi dan keamanan
- Pesan hanya memuat nama siswa dan kelas milik wali murid itu sendiri, tanpa status kesehatan atau data lain.
- Kunci SMTP dan VAPID privat hanya dipakai di server dan tidak pernah dikirim ke browser.
- Setiap pengiriman tercatat di riwayat (siapa, kapan, hasil) dan perubahan pengaturan tercatat di Aktivitas.
- QR tidak dipakai untuk apa pun di fitur ini.