"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole, requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { asUuid } from "@/lib/data/lookups";
import { friendlyDbError, zodFieldErrors, type ActionState } from "@/lib/validation/common";
import { MAX_BODY, MAX_TITLE } from "@/lib/reminders/templates";
import { runReminders, type RunOptions, type RunResult } from "@/lib/reminders/run";

const settingsSchema = z
  .object({
    mode: z.enum(["system", "custom"]),
    parent_title: z.string().trim().max(MAX_TITLE, `Judul maksimal ${MAX_TITLE} karakter.`),
    parent_body: z.string().trim().max(MAX_BODY, `Isi pesan maksimal ${MAX_BODY} karakter.`),
    teacher_title: z.string().trim().max(MAX_TITLE, `Judul maksimal ${MAX_TITLE} karakter.`),
    teacher_body: z.string().trim().max(MAX_BODY, `Isi pesan maksimal ${MAX_BODY} karakter.`),
  })
  .refine((v) => v.mode === "system" || (v.parent_title && v.parent_body && v.teacher_title && v.teacher_body), {
    path: ["parent_body"],
    message: "Untuk pesan buatan sendiri, isi judul dan pesan untuk wali murid dan wali kelas.",
  });

/** Hanya Super Admin. Perubahan pengaturan tercatat otomatis di audit oleh trigger system_settings. */
export async function saveReminderSettingsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireRole(["super_admin"]);
  const parsed = settingsSchema.safeParse({
    mode: fd.get("message_mode") === "custom" ? "custom" : "system",
    parent_title: String(fd.get("parent_title") ?? ""),
    parent_body: String(fd.get("parent_body") ?? ""),
    teacher_title: String(fd.get("teacher_title") ?? ""),
    teacher_body: String(fd.get("teacher_body") ?? ""),
  });
  if (!parsed.success) return { ok: false, fieldErrors: zodFieldErrors(parsed.error) };
  const v = parsed.data;
  const on = (k: string) => fd.get(k) === "on";
  const entries: Record<string, unknown> = {
    "reminders.enabled": on("enabled"),
    "reminders.auto": on("auto"),
    "reminders.email": on("email"),
    "reminders.push": on("push"),
    "reminders.to_parents": on("to_parents"),
    "reminders.to_teachers": on("to_teachers"),
    "reminders.message_mode": v.mode,
    "reminders.parent_title": v.parent_title, "reminders.parent_body": v.parent_body,
    "reminders.teacher_title": v.teacher_title, "reminders.teacher_body": v.teacher_body,
  };
  const supabase = await createClient();
  const { error } = await supabase.from("system_settings").upsert(Object.entries(entries).map(([key, value]) => ({ key, value, updated_by: user.id })), { onConflict: "key" });
  if (error) return { ok: false, message: friendlyDbError(error) };
  revalidatePath("/settings/reminders");
  return { ok: true, message: "Pengaturan pengingat tersimpan." };
}

function describeRun(r: RunResult): string {
  if (r.skippedReason) return r.skippedReason;
  const parts = [
    `${r.recipients.parents} wali murid dan ${r.recipients.teachers} wali kelas dipilih (${r.unrecordedStudents} siswa belum tercatat)`,
    `${r.inapp} notifikasi dalam aplikasi`,
    r.email.off ? "email: tidak aktif atau belum dikonfigurasi" : `email: ${r.email.sent} terkirim${r.email.failed ? `, ${r.email.failed} gagal` : ""}${r.email.noAddress ? `, ${r.email.noAddress} tanpa alamat` : ""}`,
    r.push.off ? "push: tidak aktif atau belum dikonfigurasi" : `push: ${r.push.sent} terkirim${r.push.failed ? `, ${r.push.failed} gagal` : ""}${r.push.noDevice ? `, ${r.push.noDevice} belum mengaktifkan` : ""}`,
  ];
  const errs = r.errorSamples?.length ? ` Penyebab: ${r.errorSamples.join(" | ")}` : "";
  return `${parts.join(". ")}.${errs}`;
}

/** Kirim sekarang (manual). Tetap tunduk pada saklar utama "Pengingat aktif". */
export async function sendRemindersNowAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireRole(["super_admin"]);
  const target = String(fd.get("target") ?? "");
  const classId = asUuid(String(fd.get("class_id") ?? ""));
  const teacherId = asUuid(String(fd.get("teacher_id") ?? ""));

  let opts: RunOptions;
  switch (target) {
    case "parents_all": opts = { trigger: "manual", audience: "parents", runBy: user.id }; break;
    case "parents_class":
      if (!classId) return { ok: false, fieldErrors: { class_id: "Pilih kelas." } };
      opts = { trigger: "manual", audience: "parents", classId, runBy: user.id }; break;
    case "teachers_all": opts = { trigger: "manual", audience: "teachers", runBy: user.id }; break;
    case "teacher_one":
      if (!teacherId) return { ok: false, fieldErrors: { teacher_id: "Pilih wali kelas." } };
      opts = { trigger: "manual", audience: "teachers", teacherId, runBy: user.id }; break;
    default: return { ok: false, message: "Pilih tujuan pengiriman." };
  }

  try {
    const r = await runReminders(opts);
    revalidatePath("/settings/reminders");
    return { ok: !r.skippedReason, message: describeRun(r) };
  } catch (e) {
    return { ok: false, message: `Pengiriman gagal: ${String((e as Error).message ?? e).slice(0, 160)}` };
  }
}

const subSchema = z.object({
  endpoint: z.string().url().max(1000).startsWith("https://"),
  p256dh: z.string().min(10).max(300),
  auth: z.string().min(10).max(100),
  ua: z.string().max(300).optional(),
});

/** Dipanggil pengguna mana pun untuk perangkatnya sendiri (dijaga RLS: user_id = auth.uid()). */
export async function savePushSubscriptionAction(input: unknown): Promise<ActionState> {
  const user = await requireUser();
  const parsed = subSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Data langganan tidak valid." };
  const supabase = await createClient();
  await supabase.from("push_subscriptions").delete().eq("endpoint", parsed.data.endpoint);
  const { error } = await supabase.from("push_subscriptions").insert({ user_id: user.id, endpoint: parsed.data.endpoint, p256dh: parsed.data.p256dh, auth: parsed.data.auth, user_agent: parsed.data.ua ?? null });
  if (error) return { ok: false, message: "Gagal menyimpan. Coba lagi." };
  return { ok: true, message: "Notifikasi diaktifkan di perangkat ini." };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<ActionState> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("push_subscriptions").delete().eq("endpoint", String(endpoint).slice(0, 1000));
  if (error) return { ok: false, message: "Gagal menonaktifkan." };
  return { ok: true, message: "Notifikasi dimatikan di perangkat ini." };
}