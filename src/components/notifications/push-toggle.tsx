"use client";

import { useEffect, useState } from "react";
import { BellRing, BellOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { removePushSubscriptionAction, savePushSubscriptionAction } from "@/app/(app)/settings/reminders/actions";

function keyToUint8(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Mengaktifkan notifikasi yang tampil di bagian atas layar HP, bahkan saat aplikasi tertutup. */
export function PushToggle({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<"checking" | "unsupported" | "denied" | "off" | "on">("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!publicKey || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      try {
        const reg = await navigator.serviceWorker.ready;
        setState((await reg.pushManager.getSubscription()) ? "on" : "off");
      } catch { setState("unsupported"); }
    })();
  }, [publicKey]);

  async function enable() {
    if (!publicKey) return;
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "denied" : "off"); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToUint8(publicKey) }));
      const j = sub.toJSON();
      const r = await savePushSubscriptionAction({ endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, ua: navigator.userAgent.slice(0, 250) });
      if (r.ok) { setState("on"); toast.success(r.message); } else toast.error(r.message ?? "Gagal mengaktifkan.");
    } catch { toast.error("Gagal mengaktifkan notifikasi di perangkat ini."); }
    finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await removePushSubscriptionAction(sub.endpoint); await sub.unsubscribe(); }
      setState("off");
      toast.success("Notifikasi dimatikan di perangkat ini.");
    } catch { toast.error("Gagal mematikan notifikasi."); }
    finally { setBusy(false); }
  }

  if (state === "checking") return null;
  const msg: Record<string, string> = {
    unsupported: "Perangkat atau peramban ini belum mendukung notifikasi. Di iPhone, buka aplikasi dari ikon di Layar Utama (Bagikan, lalu Tambahkan ke Layar Utama), kemudian coba lagi.",
    denied: "Notifikasi diblokir di peramban. Izinkan lewat pengaturan situs, lalu muat ulang halaman.",
    off: "Aktifkan agar pengingat muncul sebagai notifikasi di bagian atas layar HP Anda.",
    on: "Notifikasi aktif di perangkat ini. Pengingat akan muncul di bagian atas layar HP.",
  };
  return (
    <section aria-label="Notifikasi di perangkat" className="card mb-4 flex flex-wrap items-center justify-between gap-4 p-4">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${state === "on" ? "bg-success/10 text-success" : "bg-brand-light text-brand"}`}>
          {state === "on" ? <BellRing className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">Notifikasi di perangkat ini</p>
          <p className="mt-0.5 max-w-xl text-sm text-ink-muted">{msg[state]}</p>
        </div>
      </div>
      {state === "off" && <Button onClick={enable} loading={busy}>Aktifkan notifikasi</Button>}
      {state === "on" && <Button variant="outline" onClick={disable} loading={busy}>Matikan</Button>}
    </section>
  );
}