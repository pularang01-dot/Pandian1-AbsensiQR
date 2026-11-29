/** Isi pesan pengingat. Template sistem dipakai bila Super Admin tidak menulis teks sendiri. */
export type Audience = "parents" | "teachers";
export type MessageVars = { nama_siswa: string; kelas: string; jumlah: number; tanggal: string; sekolah: string };

export const PLACEHOLDERS: { key: keyof MessageVars; hint: string; audience: string }[] = [
  { key: "nama_siswa", hint: "Nama siswa (beberapa anak dipisah koma)", audience: "Wali murid" },
  { key: "kelas", hint: "Nama kelas", audience: "Wali murid dan wali kelas" },
  { key: "jumlah", hint: "Jumlah siswa yang belum tercatat", audience: "Wali kelas" },
  { key: "tanggal", hint: "Tanggal hari ini", audience: "Semua" },
  { key: "sekolah", hint: "Nama sekolah", audience: "Semua" },
];

export const SYSTEM_TEMPLATES: Record<Audience, { title: string; body: string }> = {
  parents: {
    title: "Siswa belum tercatat hadir",
    body: "{nama_siswa} belum tercatat hadir hari ini ({tanggal}). Bila ananda sakit atau berhalangan, mohon ajukan izin lewat aplikasi Pandian Smart Attendance. Terima kasih. {sekolah}",
  },
  teachers: {
    title: "Absensi kelas belum lengkap",
    body: "Absensi kelas {kelas} tanggal {tanggal} belum lengkap: {jumlah} siswa belum tercatat. Mohon lengkapi lewat menu Absen Kelas. {sekolah}",
  },
};

export const MAX_TITLE = 80;
export const MAX_BODY = 400;

export function fill(template: string, vars: MessageVars): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k as keyof MessageVars]) : m));
}

export function renderMessage(
  audience: Audience,
  mode: "system" | "custom",
  custom: { title: string; body: string } | null,
  vars: MessageVars,
): { title: string; body: string } {
  const base = SYSTEM_TEMPLATES[audience];
  const useCustom = mode === "custom" && custom && custom.title.trim() && custom.body.trim();
  const t = useCustom ? custom : base;
  return { title: fill(t.title, vars).slice(0, 120), body: fill(t.body, vars).slice(0, 600) };
}