import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfigured, pushConfigured, sendEmail, sendPush } from "./channels";
import { renderMessage, type Audience } from "./templates";

export type RunOptions = {
  trigger: "auto" | "manual";
  audience: "parents" | "teachers" | "all";
  /** Batasi pada satu kelas (wali murid kelas itu, atau wali kelasnya). */
  classId?: string | null;
  /** Batasi pada satu wali kelas (hanya kelas yang ia ampu). */
  teacherId?: string | null;
  runBy?: string | null;
};

export type RunResult = {
  ok: boolean;
  skippedReason?: string;
  unrecordedStudents: number;
  recipients: { parents: number; teachers: number };
  inapp: number;
  email: { sent: number; failed: number; noAddress: number; off: boolean };
  push: { sent: number; failed: number; noDevice: number; off: boolean };
  alreadySent: number;
  /** Contoh pesan galat (maks. 3, tanpa duplikat) agar penyebab kegagalan terlihat. */
  errorSamples: string[];
};

const EMPTY: RunResult = {
  ok: true, unrecordedStudents: 0, recipients: { parents: 0, teachers: 0 }, inapp: 0, alreadySent: 0, errorSamples: [],
  email: { sent: 0, failed: 0, noAddress: 0, off: false }, push: { sent: 0, failed: 0, noDevice: 0, off: false },
};

const short = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 280);

async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error("Gagal membaca data.");
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

type AssignRow = {
  student_id: string; class_id: string;
  students: { id: string; full_name: string; status: string } | { id: string; full_name: string; status: string }[] | null;
  classes: { id: string; name: string; is_active: boolean; homeroom_teacher_id: string | null } | { id: string; name: string; is_active: boolean; homeroom_teacher_id: string | null }[] | null;
};
const first = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export async function runReminders(opts: RunOptions): Promise<RunResult> {
  const admin = createAdminClient();
  const result: RunResult = JSON.parse(JSON.stringify(EMPTY));

  const { data: settingRows } = await admin.from("system_settings").select("key, value");
  const S = Object.fromEntries((settingRows ?? []).map((r) => [r.key as string, r.value as unknown]));
  const on = (k: string, d = false) => (typeof S[k] === "boolean" ? (S[k] as boolean) : d);
  const text = (k: string) => (typeof S[k] === "string" ? (S[k] as string) : "");

  const finish = async (r: RunResult, note: string | null) => {
    await admin.from("reminder_runs").insert({ trigger: opts.trigger, audience: opts.audience, scope_note: note, run_by: opts.runBy ?? null, result: r });
    return r;
  };

  if (!on("reminders.enabled")) return finish({ ...result, ok: false, skippedReason: "Fitur pengingat sedang dinonaktifkan di pengaturan." }, null);
  if (opts.trigger === "auto" && !on("reminders.auto")) return finish({ ...result, ok: false, skippedReason: "Pengiriman otomatis dimatikan di pengaturan." }, null);

  const { data: todayRow } = await admin.rpc("school_today");
  const today = String(todayRow);
  const { data: isDay } = await admin.rpc("is_school_day", { d: today });
  if (isDay === false) return finish({ ...result, ok: false, skippedReason: "Hari ini bukan hari sekolah (libur atau di luar hari sekolah)." }, null);
  const goLive = text("attendance.go_live_date");
  if (goLive && today < goLive) return finish({ ...result, ok: false, skippedReason: "Aplikasi belum memasuki tanggal mulai dipakai." }, null);

  const wantParents = opts.audience !== "teachers" && on("reminders.to_parents", true);
  const wantTeachers = opts.audience !== "parents" && on("reminders.to_teachers", true);
  if (!wantParents && !wantTeachers) return finish({ ...result, ok: false, skippedReason: "Penerima yang dipilih dimatikan di pengaturan." }, null);

  const emailOn = on("reminders.email", true) && emailConfigured();
  const pushOn = on("reminders.push", true) && pushConfigured();
  result.email.off = !emailOn;
  result.push.off = !pushOn;

  // Siswa aktif beserta kelasnya.
  const assigns = await fetchAll<AssignRow>((f, t) =>
    admin.from("student_class_assignments")
      .select("student_id, class_id, students!inner(id, full_name, status), classes!inner(id, name, is_active, homeroom_teacher_id)")
      .is("end_date", null).range(f, t) as unknown as PromiseLike<{ data: AssignRow[] | null; error: unknown }>);

  let pool = assigns.filter((a) => first(a.students)?.status === "active" && first(a.classes)?.is_active);
  if (opts.classId) pool = pool.filter((a) => a.class_id === opts.classId);
  if (opts.teacherId) pool = pool.filter((a) => first(a.classes)?.homeroom_teacher_id === opts.teacherId);

  // Siswa yang sudah punya catatan hari ini, atau punya pengajuan izin yang belum ditolak untuk hari ini, tidak diingatkan.
  const { data: sess } = await admin.from("attendance_sessions").select("id").eq("session_date", today).maybeSingle();
  const recorded = new Set<string>();
  if (sess?.id) {
    const rows = await fetchAll<{ student_id: string }>((f, t) => admin.from("attendance_records").select("student_id").eq("session_id", sess.id).range(f, t));
    rows.forEach((r) => recorded.add(r.student_id));
  }
  const { data: perms } = await admin.from("permission_requests").select("student_id").lte("start_date", today).gte("end_date", today).in("status", ["pending", "under_review", "needs_clarification", "approved"]);
  (perms ?? []).forEach((p) => recorded.add(p.student_id as string));

  const missing = pool.filter((a) => !recorded.has(a.student_id));
  result.unrecordedStudents = missing.length;
  if (missing.length === 0) return finish({ ...result, ok: true, skippedReason: "Semua siswa sudah tercatat. Tidak ada yang perlu diingatkan." }, null);

  const school = text("school.name") || "SDN PANDIAN 1 SUMENEP";
  const mode = text("reminders.message_mode") === "custom" ? "custom" : "system";
  const custom = (a: Audience) => ({ title: text(`reminders.${a === "parents" ? "parent" : "teacher"}_title`), body: text(`reminders.${a === "parents" ? "parent" : "teacher"}_body`) });
  const tanggal = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date(`${today}T12:00:00+07:00`));
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");

  type Target = { userId: string; audience: Audience; title: string; body: string; link: string };
  const targets: Target[] = [];

  if (wantParents) {
    const studentIds = [...new Set(missing.map((m) => m.student_id))];
    const links: { student_id: string; parents: { profile_id: string } | { profile_id: string }[] | null }[] = [];
    for (let i = 0; i < studentIds.length; i += 200) {
      const { data } = await admin.from("parent_student_links").select("student_id, parents!inner(profile_id)").eq("is_active", true).in("student_id", studentIds.slice(i, i + 200));
      links.push(...((data ?? []) as unknown as typeof links));
    }
    const byParent = new Map<string, { names: string[]; classes: Set<string> }>();
    const info = new Map(missing.map((m) => [m.student_id, { name: first(m.students)?.full_name ?? "", cls: first(m.classes)?.name ?? "" }]));
    for (const l of links) {
      const pid = first(l.parents)?.profile_id;
      const st = info.get(l.student_id);
      if (!pid || !st) continue;
      const e = byParent.get(pid) ?? { names: [], classes: new Set<string>() };
      e.names.push(st.name); e.classes.add(st.cls);
      byParent.set(pid, e);
    }
    for (const [uid, e] of byParent) {
      const m = renderMessage("parents", mode, custom("parents"), { nama_siswa: e.names.join(", "), kelas: [...e.classes].join(", "), jumlah: e.names.length, tanggal, sekolah: school });
      targets.push({ userId: uid, audience: "parents", ...m, link: `${base}/parent/dashboard` });
    }
    result.recipients.parents = byParent.size;
  }

  if (wantTeachers) {
    const byClass = new Map<string, { name: string; teacher: string | null; n: number }>();
    for (const m of missing) {
      const c = first(m.classes);
      if (!c) continue;
      const e = byClass.get(c.id) ?? { name: c.name, teacher: c.homeroom_teacher_id, n: 0 };
      e.n += 1; byClass.set(c.id, e);
    }
    const byTeacher = new Map<string, { classes: string[]; n: number }>();
    for (const e of byClass.values()) {
      if (!e.teacher) continue;
      const t = byTeacher.get(e.teacher) ?? { classes: [], n: 0 };
      t.classes.push(e.name); t.n += e.n; byTeacher.set(e.teacher, t);
    }
    for (const [uid, t] of byTeacher) {
      const m = renderMessage("teachers", mode, custom("teachers"), { nama_siswa: "", kelas: t.classes.join(", "), jumlah: t.n, tanggal, sekolah: school });
      targets.push({ userId: uid, audience: "teachers", ...m, link: `${base}/attendance/class` });
    }
    result.recipients.teachers = byTeacher.size;
  }

  // Hanya akun aktif.
  const ids = targets.map((t) => t.userId);
  const active = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from("profiles").select("id").eq("is_active", true).in("id", ids.slice(i, i + 200));
    (data ?? []).forEach((p) => active.add(p.id as string));
  }
  let list = targets.filter((t) => active.has(t.userId));

  // Pengiriman otomatis tidak boleh ganda dalam sehari.
  if (opts.trigger === "auto" && list.length > 0) {
    const { data: done } = await admin.from("reminder_log").select("user_id, audience").eq("log_date", today).eq("trigger", "auto").eq("channel", "inapp");
    const doneSet = new Set((done ?? []).map((d) => `${d.audience}:${d.user_id}`));
    const before = list.length;
    list = list.filter((t) => !doneSet.has(`${t.audience}:${t.userId}`));
    result.alreadySent = before - list.length;
  }

  const emails = new Map<string, string>();
  if (emailOn) {
    for (const t of list) {
      try {
        const { data } = await admin.auth.admin.getUserById(t.userId);
        if (data.user?.email) emails.set(t.userId, data.user.email);
      } catch { /* dibiarkan: dihitung sebagai tanpa alamat */ }
    }
  }
  const subs = new Map<string, { id: string; endpoint: string; p256dh: string; auth: string }[]>();
  if (pushOn && list.length > 0) {
    const uids = list.map((t) => t.userId);
    for (let i = 0; i < uids.length; i += 200) {
      const { data } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", uids.slice(i, i + 200));
      for (const s of data ?? []) { const a = subs.get(s.user_id as string) ?? []; a.push(s as never); subs.set(s.user_id as string, a); }
    }
  }

  const log: { log_date: string; trigger: string; audience: string; user_id: string; channel: string; status: string; error: string | null }[] = [];
  const sample = (label: string, e: unknown) => {
    const m = `${label}: ${short(e)}`;
    if (result.errorSamples.length < 3 && !result.errorSamples.includes(m)) result.errorSamples.push(m);
  };
  const add = (t: Target, channel: string, status: string, error: string | null = null) => log.push({ log_date: today, trigger: opts.trigger, audience: t.audience, user_id: t.userId, channel, status, error });

  for (const t of list) {
    // 1) Dalam aplikasi (selalu).
    const { error: nerr } = await admin.from("notifications").insert({ user_id: t.userId, type: "attendance_reminder", title: t.title, body: t.body, link: t.audience === "parents" ? "/parent/dashboard" : "/attendance/class" });
    if (nerr) add(t, "inapp", "failed", short(nerr.message)); else { add(t, "inapp", "sent"); result.inapp += 1; }

    // 2) Email.
    if (emailOn) {
      const to = emails.get(t.userId);
      if (!to) { result.email.noAddress += 1; add(t, "email", "skipped", "Tidak ada alamat email"); }
      else {
        try { await sendEmail(to, school, t.title, t.body, t.link || base || "/"); result.email.sent += 1; add(t, "email", "sent"); }
        catch (e) { result.email.failed += 1; add(t, "email", "failed", short(e)); sample("Email", e); }
      }
    }

    // 3) Notifikasi push.
    if (pushOn) {
      const list2 = subs.get(t.userId) ?? [];
      if (list2.length === 0) { result.push.noDevice += 1; add(t, "push", "skipped", "Belum mengaktifkan notifikasi"); }
      else {
        let any = false;
        for (const s of list2) {
          try {
            const r = await sendPush(s, t.title, t.body, t.audience === "parents" ? "/parent/dashboard" : "/attendance/class");
            if (r === "gone") await admin.from("push_subscriptions").delete().eq("id", s.id); else any = true;
          } catch (e) { result.push.failed += 1; add(t, "push", "failed", short(e)); sample("Push", e); }
        }
        if (any) { result.push.sent += 1; add(t, "push", "sent"); }
      }
    }
  }

  if (log.length > 0) await admin.from("reminder_log").insert(log);
  const note = [opts.classId ? "satu kelas" : "", opts.teacherId ? "satu wali kelas" : ""].filter(Boolean).join(", ") || null;
  return finish(result, note);
}