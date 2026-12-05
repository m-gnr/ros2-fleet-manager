import { useEffect, useRef, useState } from "react";
import { BatteryCharging } from "lucide-react";
import { z } from "zod";
import { t } from "./i18n";
import { percentLabel } from "./presentation";

const socPercent = z.number().min(0).max(100);
const socReply = z.object({
  robot_id: z.string(),
  source_session_id: z.string(),
  battery_session_id: z.string().min(1),
  soc_percent: socPercent,
  low_soc_percent: socPercent.optional(),
  charge_reserve_soc_percent: z.number().nonnegative().optional(),
  applied_soc_percent: socPercent.optional(),
});

export function RobotDemoSoc({ id, session, live }: { id: string; session: string; live: boolean }) {
  const url = `/api/robots/${encodeURIComponent(id)}/sim/soc`;
  const [state, setState] = useState<z.infer<typeof socReply>>();
  const [draft, setDraft] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [applied, setApplied] = useState<number>();
  const [reload, setReload] = useState(0);
  const requests = useRef<AbortController | null>(null);

  useEffect(() => {
    setState(undefined);
    setPending(false);
    setError(false);
    setApplied(undefined);
    if (!live) return;
    const control = new AbortController();
    requests.current = control;
    void loadSoc(url, id, session, control.signal).then(value => {
      if (control.signal.aborted) return;
      setState(value);
      setDraft(Math.round(value.soc_percent));
    }).catch(() => { if (!control.signal.aborted) setError(true); });
    return () => {
      control.abort();
      requests.current = null;
    };
  }, [id, live, reload, session, url]);

  const valid = draft !== null && Number.isInteger(draft) && draft >= 0 && draft <= 100;
  const threshold = state?.low_soc_percent;
  const reserve = state?.charge_reserve_soc_percent;
  const lowPreset = threshold === undefined ? undefined : Math.ceil(threshold) - 1;

  async function apply() {
    const signal = requests.current?.signal;
    if (!live || !state || !signal || pending || !valid) return;
    setPending(true);
    setApplied(undefined);
    try {
      const value = await loadSoc(url, id, session, signal, {
        request_id: crypto.randomUUID(),
        source_session_id: session,
        battery_session_id: state.battery_session_id,
        soc_percent: draft,
      });
      if (signal.aborted) return;
      setState(value);
      setApplied(value.applied_soc_percent);
    } catch {
      if (signal.aborted) return;
      setState(undefined);
      setError(true);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  function edit(value: number) {
    setDraft(Number.isFinite(value) ? value : null);
    setApplied(undefined);
  }

  return <section className="detail-section" aria-label={t("Demo şarj ayarı")}>
    <h4><BatteryCharging size={12} aria-hidden="true" />{t("Demo şarj ayarı")}</h4>
    {live && state ? <>
      <form className="robot-soc" onSubmit={event => { event.preventDefault(); void apply(); }}>
        <input aria-label={t("Şarj yüzdesi kaydırıcısı")} aria-valuetext={percentLabel(valid ? draft : state.soc_percent, 0)}
          type="range" min={0} max={100} step={1} value={valid ? draft : Math.round(state.soc_percent)}
          disabled={pending} onChange={event => edit(event.currentTarget.valueAsNumber)} />
        <label><input aria-label={t("Şarj yüzdesi")} type="number" min={0} max={100} step={1} required
          value={draft ?? ""} disabled={pending} onChange={event => edit(event.currentTarget.valueAsNumber)} /> %</label>
        <button type="submit" disabled={!valid || pending}>
          {pending ? t("Şarj ayarlanıyor") : t("Seçili robota uygula")}
        </button>
        {lowPreset !== undefined && reserve !== undefined && lowPreset > reserve &&
          <button type="button" disabled={pending} onClick={() => edit(lowPreset)}>
            {t("Düşük şarjı seç · {soc}", { soc: percentLabel(lowPreset, 0) })}
          </button>}
      </form>
      {valid && threshold !== undefined && reserve !== undefined && draft < threshold && draft <= reserve &&
        <p className="detail-note" role="status">
          {t("Şarja hareket için {soc} rezerv ve güvenlik payına ek olarak rota enerjisi gerekir.",
            { soc: percentLabel(reserve, 2) })}
        </p>}
      {applied !== undefined && <p className="detail-note" role="status">
        {t("Simülatöre uygulandı · {soc}", { soc: percentLabel(applied, 0) })}
      </p>}
    </> : <div className="robot-soc">
      <span role="status">{!live ? t("Kullanılamıyor") : error ? t("Şarj ayarı doğrulanamadı") : t("Veri bekleniyor")}</span>
      {live && error && <button type="button" onClick={() => setReload(value => value + 1)}>{t("Bataryayı yeniden oku")}</button>}
    </div>}
  </section>;
}

type SocChange = Pick<z.infer<typeof socReply>, "source_session_id" | "battery_session_id" | "soc_percent">
  & { request_id: string };

async function loadSoc(url: string, id: string, session: string, signal: AbortSignal, change?: SocChange) {
  const response = await fetch(url, {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    ...(change && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
  });
  if (!response.ok) throw new Error("Battery Simulator unavailable");
  const value = socReply.parse(await response.json());
  if (id !== value.robot_id || session !== value.source_session_id || (change &&
      (change.battery_session_id !== value.battery_session_id || change.soc_percent !== value.applied_soc_percent))) {
    throw new Error("Unverified battery response");
  }
  return value;
}
