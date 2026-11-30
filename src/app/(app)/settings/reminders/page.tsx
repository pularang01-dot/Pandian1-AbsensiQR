import type { Metadata } from "next";
import { BellRing, CheckCircle2, MinusCircle } from "lucide-react";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/page-header";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { SimpleForm } from "@/components/settings/simple-form";
import { loadSettings, str } from "@/lib/data/settings";
import { loadClasses, loadYears, pickYear } from "@/lib/data/lookups";
import { loadProfileNames } from "@/lib/data/teachers";
import { emailConfigured, pushConfigured } from "@/lib/reminders/channels";
import { MAX_BODY, MAX_TITLE, PLACEHOLDERS, SYSTEM_TEMPLATES } from "@/lib/reminders/templates";
import { formatTanggal } from "@/lib/utils";
import { saveReminderSettingsAction, sendRemindersNowAction } from "./actions";

export const metadata: Metadata = { title: "Pengingat Absensi" };
export const dynamic = "force-dynamic";

function Check({ name, label, hint, checked }: { name: string; label: string; hint?: string; checked: boolean }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-brand" />
      <span><span className="font-medium">{label}</span>{hint && <span className="mt-0.5 block text-ink-muted">{hint}</span>}</span>
    </label>
  );
}

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-2.5 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /> : <MinusCircle className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />}
      <span><span className="font-medium">{label}: </span><span className="text-ink-muted">{detail}</span></span>
    </li>
  );
}

type Run = { id: string; created_at: string; trigger: string; audience: string; scope_note: string | null; result: { skippedReason?: string; recipients?: { parents: number; teachers: number }; inapp?: number; email?: { sent: number; failed: number; noAddress?: number }; push?: { sent: number; failed: number; noDevice?: number }; errorSamples?: string[] } };

export default async function RemindersPage() {
  await requireRole(["super_admin"]);
  const supabase = await createClient();
  const s = await loadSettings();
  const years = await loadYears();
  const classes = (await loadClasses(pickYear(years)?.id)).filter((c) => c.is_active);
  const names = await loadProfileNames(classes.map((c) => c.homeroom_teacher_id ?? ""));
  const teacherOpts = [...new Map(classes.filter((c) => c.homeroom_teacher_id && names.get(c.homeroom_teacher_id)?.active).map((c) => [c.homeroom_teacher_id as string, c])).values()]
    .map((c) => ({ id: c.homeroom_teacher_id as string, label: `${names.get(c.homeroom_teacher_id as string)?.name} (${classes.filter((x) => x.homeroom_teacher_id === c.homeroom_teacher_id).map((x) => x.name).join(", ")})` }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));

  const [{ data: runRows }, { count: devices }] = await Promise.all([
    supabase.from("reminder_runs").select("id, created_at, trigger, audience, scope_note, result").order("created_at", { ascending: false }).limit(12),
    supabase.from("push_subscriptions").select("id", { count: "exact", head: true }),
  ]);
  const runs = (runRows ?? []) as unknown as Run[];
  const on = (k: string, d = false) => (typeof s[k] === "boolean" ? (s[k] as boolean) : d);
  const custom = s["reminders.message_mode"] === "custom";

  return (
    <div className="max-w-3xl">
      <PageHeader title="Pengingat absensi" description="Mengingatkan wali murid yang siswanya belum tercatat hari ini, dan wali kelas yang absensi kelasnya belum lengkap. Hanya Super Admin yang dapat mengatur dan mengirim." />

      <section className="card mb-6 p-5 sm:p-6">
        <h2 className="mb-3 text-base font-semibold">Kesiapan saluran</h2>
        <ul className="space-y-2">
          <Status ok label="Notifikasi dalam aplikasi" detail="selalu tersedia (menu Notifikasi)." />
          <Status ok={emailConfigured()} label="Email" detail={emailConfigured() ? "sudah dikonfigurasi di server." : "belum dikonfigurasi. Isi SMTP_HOST, SMTP_USER, SMTP_PASS, dan EMAIL_FROM di Vercel (lihat docs/REMINDERS_SETUP.md)."} />
          <Status ok={pushConfigured()} label="Notifikasi di layar HP" detail={pushConfigured() ? `siap. ${devices ?? 0} perangkat sudah mengaktifkan.` : "belum dikonfigurasi. Isi kunci VAPID di Vercel (lihat docs/REMINDERS_SETUP.md)."} />
        </ul>
      </section>

      <section className="card mb-6 p-5 sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold"><BellRing className="h-5 w-5 text-brand" aria-hidden />Pengaturan</h2>
        <SimpleForm action={saveReminderSettingsAction}>
          <fieldset className="space-y-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-sm font-medium">Saklar</legend>
            <Check name="enabled" label="Pengingat aktif" hint="Saklar utama. Bila dimatikan, tidak ada pengingat yang dikirim, baik otomatis maupun manual." checked={on("reminders.enabled")} />
            <Check name="auto" label="Kirim otomatis setiap hari sekolah" hint="Berjalan sekitar pukul 09.00 WIB pada hari Senin sampai Jumat, dan dilewati bila hari itu libur. Setiap penerima hanya dikirimi sekali sehari. Pengiriman manual tetap bisa kapan saja." checked={on("reminders.auto")} />
          </fieldset>
          <fieldset className="space-y-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-sm font-medium">Dikirim lewat</legend>
            <Check name="email" label="Email (Gmail atau SMTP lain)" checked={on("reminders.email", true)} />
            <Check name="push" label="Notifikasi di layar HP" hint="Hanya sampai ke orang yang sudah menekan Aktifkan notifikasi di menu Notifikasi pada HP mereka." checked={on("reminders.push", true)} />
            <p className="text-xs text-ink-muted">Notifikasi dalam aplikasi selalu ikut dikirim.</p>
          </fieldset>
          <fieldset className="space-y-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-sm font-medium">Dikirim ke</legend>
            <Check name="to_parents" label="Wali murid" hint="Bila siswanya belum tercatat hari ini dan belum ada pengajuan izin atau sakit." checked={on("reminders.to_parents", true)} />
            <Check name="to_teachers" label="Wali kelas" hint="Bila di kelasnya masih ada siswa yang belum tercatat." checked={on("reminders.to_teachers", true)} />
          </fieldset>

          <fieldset className="space-y-4 rounded-lg border border-line p-4">
            <legend className="px-1 text-sm font-medium">Isi pesan</legend>
            <div className="flex flex-wrap gap-3">
              <label className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm"><input type="radio" name="message_mode" value="system" defaultChecked={!custom} className="h-5 w-5 accent-brand" />Pakai template sistem</label>
              <label className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm"><input type="radio" name="message_mode" value="custom" defaultChecked={custom} className="h-5 w-5 accent-brand" />Tulis sendiri</label>
            </div>
            <div className="rounded-lg bg-canvas p-3 text-sm">
              <p className="mb-1 font-medium">Template sistem</p>
              <p className="text-ink-muted"><span className="font-medium text-ink">Wali murid:</span> {SYSTEM_TEMPLATES.parents.title}. {SYSTEM_TEMPLATES.parents.body}</p>
              <p className="mt-1.5 text-ink-muted"><span className="font-medium text-ink">Wali kelas:</span> {SYSTEM_TEMPLATES.teachers.title}. {SYSTEM_TEMPLATES.teachers.body}</p>
            </div>
            <div className="grid gap-4">
              <Field label="Judul untuk wali murid" htmlFor="parent_title"><Input id="parent_title" name="parent_title" maxLength={MAX_TITLE} defaultValue={str(s["reminders.parent_title"])} /></Field>
              <Field label="Pesan untuk wali murid" htmlFor="parent_body"><Textarea id="parent_body" name="parent_body" rows={3} maxLength={MAX_BODY} defaultValue={str(s["reminders.parent_body"])} /></Field>
              <Field label="Judul untuk wali kelas" htmlFor="teacher_title"><Input id="teacher_title" name="teacher_title" maxLength={MAX_TITLE} defaultValue={str(s["reminders.teacher_title"])} /></Field>
              <Field label="Pesan untuk wali kelas" htmlFor="teacher_body"><Textarea id="teacher_body" name="teacher_body" rows={3} maxLength={MAX_BODY} defaultValue={str(s["reminders.teacher_body"])} /></Field>
            </div>
            <div className="text-xs text-ink-muted">
              <p className="mb-1 font-medium text-ink">Kata pengganti yang bisa dipakai di pesan:</p>
              <ul className="space-y-0.5">{PLACEHOLDERS.map((p) => <li key={p.key}><code className="rounded bg-canvas px-1.5 py-0.5">{`{${p.key}}`}</code> {p.hint} ({p.audience})</li>)}</ul>
            </div>
          </fieldset>
        </SimpleForm>
      </section>

      <section className="card mb-6 p-5 sm:p-6">
        <h2 className="mb-1 text-base font-semibold">Kirim sekarang</h2>
        <p className="mb-4 text-sm text-ink-muted">Mengirim pengingat saat ini juga hanya kepada yang memang belum tercatat hari ini. Tunduk pada saklar Pengingat aktif dan saluran yang dipilih di atas. Pengiriman manual boleh diulang.</p>
        <SimpleForm action={sendRemindersNowAction} submitLabel="Kirim pengingat">
          <Field label="Tujuan" htmlFor="target" required>
            <Select id="target" name="target" defaultValue="parents_all">
              <option value="parents_all">Semua wali murid yang siswanya belum tercatat</option>
              <option value="parents_class">Wali murid pada satu kelas</option>
              <option value="teachers_all">Semua wali kelas yang kelasnya belum lengkap</option>
              <option value="teacher_one">Satu wali kelas</option>
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Kelas (untuk tujuan satu kelas)" htmlFor="class_id">
              <Select id="class_id" name="class_id" defaultValue=""><option value="">Pilih kelas</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </Field>
            <Field label="Wali kelas (untuk tujuan satu wali kelas)" htmlFor="teacher_id">
              <Select id="teacher_id" name="teacher_id" defaultValue=""><option value="">Pilih wali kelas</option>{teacherOpts.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select>
            </Field>
          </div>
        </SimpleForm>
      </section>

      <details className="card group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <span className="min-w-0">
            <span className="block text-base font-semibold">Riwayat pengiriman</span>
            <span className="mt-0.5 block truncate text-sm text-ink-muted">
              {runs.length === 0 ? "Belum ada pengiriman." : `Terakhir: ${formatTanggal(runs[0].created_at, "d MMM yyyy, HH:mm")} (${runs[0].trigger === "auto" ? "otomatis" : "manual"})`}
            </span>
          </span>
          {runs.length > 0 && <span className="shrink-0 text-sm font-medium text-brand group-open:hidden">Lihat</span>}
          {runs.length > 0 && <span className="hidden shrink-0 text-sm font-medium text-brand group-open:inline">Tutup</span>}
        </summary>
        {runs.length > 0 && (
          <ul className="max-h-72 divide-y divide-line overflow-y-auto border-t border-line">
            {runs.map((r) => (
              <li key={r.id} className="px-5 py-2.5 text-xs sm:px-6">
                <p className="tabular font-medium">{formatTanggal(r.created_at, "d MMM, HH:mm")} <span className="font-normal text-ink-muted">| {r.trigger === "auto" ? "Otomatis" : "Manual"}{r.scope_note ? `, ${r.scope_note}` : ""}</span></p>
                <p className="mt-0.5 text-ink-muted">
                  {r.result.skippedReason
                    ? r.result.skippedReason
                    : `${r.result.recipients?.parents ?? 0} wali murid, ${r.result.recipients?.teachers ?? 0} wali kelas | aplikasi ${r.result.inapp ?? 0} | email ${r.result.email?.sent ?? 0}${r.result.email?.failed ? ` (${r.result.email.failed} gagal)` : ""} | push ${r.result.push?.sent ?? 0}${r.result.push?.noDevice ? ` (${r.result.push.noDevice} belum aktif)` : ""}`}
                </p>
                {r.result.errorSamples && r.result.errorSamples.length > 0 && <p className="mt-0.5 line-clamp-2 break-words text-danger">Penyebab: {r.result.errorSamples.join(" | ")}</p>}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}