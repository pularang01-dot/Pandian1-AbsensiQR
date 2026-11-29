import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runReminders } from "@/lib/reminders/run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Pengingat otomatis harian (Vercel Cron, lihat vercel.json). Dilindungi CRON_SECRET seperti /api/keepalive.
 * Kode di runReminders memeriksa sendiri: fitur menyala, mode otomatis menyala, dan hari ini hari sekolah.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, message: "CRON_SECRET belum diatur di environment." }, { status: 503 });
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return NextResponse.json({ ok: false }, { status: 401 });

  try {
    const r = await runReminders({ trigger: "auto", audience: "all" });
    return NextResponse.json({ ok: r.ok, skipped: r.skippedReason ?? null, recipients: r.recipients, inapp: r.inapp, email: r.email.sent, push: r.push.sent });
  } catch {
    return NextResponse.json({ ok: false, message: "Pengiriman pengingat gagal." }, { status: 500 });
  }
}