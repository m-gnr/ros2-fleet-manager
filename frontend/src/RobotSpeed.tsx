import { useEffect, useRef, useState } from "react";
import { Gauge } from "lucide-react";
import { z } from "zod";
import { t } from "./i18n";
import { displayNumber } from "./presentation";

const speedReply = z.object({
  robot_id: z.string(),
  source_session_id: z.string(),
  speed_m_s: z.number().positive(),
  min_speed_m_s: z.number().positive(),
  max_speed_m_s: z.number().positive(),
});

export function RobotSpeed({ id, session, live }: { id: string; session: string; live: boolean }) {
  const url = `/api/robots/${encodeURIComponent(id)}/speed`;
  const [limit, setLimit] = useState<z.infer<typeof speedReply>>();
  const [draft, setDraft] = useState(0);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const requests = useRef<AbortController | null>(null);

  useEffect(() => {
    setLimit(undefined);
    setPending(false);
    setError(false);
    if (!live) return;
    const control = new AbortController();
    requests.current = control;
    void readSpeed(url, id, session, control.signal).then(value => {
      if (control.signal.aborted) return;
      setLimit(value);
      setDraft(value.speed_m_s);
    }).catch(() => { if (!control.signal.aborted) setError(true); });
    return () => {
      control.abort();
      requests.current = null;
    };
  }, [id, live, reload, session, url]);

  async function apply() {
    const signal = requests.current?.signal;
    if (!live || !limit || !signal || pending || draft === limit.speed_m_s) return;
    setPending(true);
    setError(false);
    try {
      const value = await readSpeed(url, id, session, signal, draft);
      if (signal.aborted) return;
      setLimit(value);
      setDraft(value.speed_m_s);
    } catch {
      if (signal.aborted) return;
      setLimit(undefined);
      setError(true);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  return <section className="detail-section" aria-label={t("Sürüş hız sınırı")}>
    <h4><Gauge size={12} aria-hidden="true" />{t("Sürüş hız sınırı")}
      {live && limit && <span>{displayNumber(limit.speed_m_s, 2)} m/s</span>}</h4>
    {live && limit ? <form className="robot-speed" onSubmit={event => { event.preventDefault(); void apply(); }}>
      <input type="range" aria-label={t("Sürüş hız sınırı")} aria-valuetext={`${displayNumber(draft, 2)} m/s`}
        min={limit.min_speed_m_s} max={limit.max_speed_m_s} step={0.01}
        value={draft} disabled={pending} onChange={event => setDraft(event.currentTarget.valueAsNumber)} />
      <output>{displayNumber(draft, 2)} m/s</output>
      <button type="submit" disabled={pending || draft === limit.speed_m_s}>
        {pending ? t("Hız ayarlanıyor") : t("Seçili robota uygula")}
      </button>
    </form> : <div className="robot-speed">
      <span role="status">{!live ? t("Kullanılamıyor") : error ? t("Hız sınırı doğrulanamadı") : t("Veri bekleniyor")}</span>
      {live && error && <button type="button" onClick={() => setReload(value => value + 1)}>{t("Hız sınırını yeniden oku")}</button>}
    </div>}
  </section>;
}

async function readSpeed(url: string, id: string, session: string, signal: AbortSignal, speed?: number) {
  const response = await fetch(url, {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
    ...(speed === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_session_id: session, speed_m_s: speed }),
    }),
  });
  if (!response.ok) throw new Error("Speed limit unavailable");
  const value = speedReply.parse(await response.json());
  if (value.robot_id !== id || value.source_session_id !== session
      || value.speed_m_s < value.min_speed_m_s || value.speed_m_s > value.max_speed_m_s
      || (speed !== undefined && value.speed_m_s !== speed)) throw new Error("Unverified speed limit");
  return value;
}
