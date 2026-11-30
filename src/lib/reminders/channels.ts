import "server-only";

/** Pengiriman email (SMTP, mis. Gmail) dan notifikasi push (Web Push). Semua rahasia dibaca dari environment server. */

export function emailConfigured(): boolean {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.EMAIL_FROM);
}

export function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

type Transport = { sendMail: (m: Record<string, unknown>) => Promise<unknown> };
let transport: Transport | null = null;

async function mailer(): Promise<Transport> {
  if (transport) return transport;
  const mod = (await import("nodemailer")) as unknown as { default?: typeof import("nodemailer") } & typeof import("nodemailer");
  const nodemailer = mod.default ?? mod;
  const port = Number(process.env.SMTP_PORT ?? 465);
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  }) as unknown as Transport;
  return transport;
}

export async function sendEmail(to: string, school: string, title: string, body: string, link: string): Promise<void> {
  const t = await mailer();
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#182230">
  <div style="background:#142B4A;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><div style="font-size:12px;opacity:.7">${esc(school)}</div><div style="font-size:18px;font-weight:700">Pandian Smart Attendance</div></div>
  <div style="border:1px solid #E5EAF0;border-top:0;padding:22px;border-radius:0 0 12px 12px">
    <h2 style="margin:0 0 10px;font-size:18px">${esc(title)}</h2>
    <p style="margin:0 0 18px;line-height:1.6;font-size:15px">${esc(body)}</p>
    <a href="${esc(link)}" style="display:inline-block;background:#3478D4;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:600;font-size:14px">Buka aplikasi</a>
    <p style="margin:22px 0 0;font-size:12px;color:#64748B">Email ini dikirim otomatis oleh sistem absensi sekolah. Mohon tidak membalas email ini.</p>
  </div></div>`;
  await t.sendMail({ from: process.env.EMAIL_FROM, to, subject: title, text: `${body}\n\nBuka aplikasi: ${link}`, html });
}

type Sub = { endpoint: string; p256dh: string; auth: string };
let vapidReady = false;

/** Mengembalikan "gone" bila langganan sudah tidak berlaku (harus dihapus). */
export async function sendPush(sub: Sub, title: string, body: string, url: string): Promise<"sent" | "gone"> {
  // web-push adalah paket CommonJS: bergantung pada pembungkus, modulnya ada di .default atau langsung di objek impor.
  const mod = (await import("web-push")) as unknown as { default?: typeof import("web-push") } & typeof import("web-push");
  const webpush = mod.default ?? mod;
  if (!vapidReady) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT as string, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY as string, process.env.VAPID_PRIVATE_KEY as string);
    vapidReady = true;
  }
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify({ title, body, url }), { TTL: 60 * 60 * 12, urgency: "high" });
    return "sent";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) return "gone";
    throw e;
  }
}