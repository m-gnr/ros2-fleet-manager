import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Send, X } from 'lucide-react';
import type { TaskDraft } from './scene/taskDraft';
import type { Fleet } from './fleet';
import { layoutResponse, type GridLayout } from './scene/gridLayout';
import { t } from "./i18n";

type Catalog = { session: string; layout: GridLayout; enabled: boolean; digest: string; demoBatterySoc: boolean };

export function useTaskCatalog(fleet: Fleet | null, connected: boolean) {
  const session = fleet ? fleet.backend_session_id + '/' + fleet.source_session_id : undefined;
  const [catalog, setCatalog] = useState<Catalog>();
  useEffect(() => {
    if (!session || !connected) {
      setCatalog(undefined);
      return;
    }
    let active = true;
    let controller: AbortController | undefined;
    let requestTimeout: number | undefined;
    let retryTimer: number | undefined;
    let failures = 0;

    async function synchronize() {
      const request = new AbortController();
      controller = request;
      let timedOut = false;
      requestTimeout = window.setTimeout(() => {
        timedOut = true;
        request.abort();
      }, 5000);
      try {
        const response = await fetch('/api/task-catalog', { signal: request.signal });
        if (!response.ok) throw new Error('Task catalog unavailable');
        const body = await response.json();
        const parsed = layoutResponse.safeParse(body);
        if (!parsed.success || !parsed.data.layout ||
          parsed.data.backend_session_id + '/' + parsed.data.source_session_id !== session ||
          typeof body.profile_digest !== 'string') throw new Error('Task catalog invalid');
        if (!active || request.signal.aborted) return;
        setCatalog({ session, layout: parsed.data.layout, enabled: body.enabled === true, digest: body.profile_digest,
          demoBatterySoc: parsed.data.demo_battery_soc === true });
        clearTimeout(requestTimeout);
        requestTimeout = undefined;
        return;
      } catch {
        clearTimeout(requestTimeout);
        requestTimeout = undefined;
        if (!active || (request.signal.aborted && !timedOut)) return;
        setCatalog(undefined);
        failures += 1;
      }
      if (active) {
        const delay = Math.min(5000, 500 * 2 ** Math.min(failures - 1, 4));
        retryTimer = window.setTimeout(synchronize, delay);
      }
    }

    void synchronize();
    return () => {
      active = false;
      if (requestTimeout !== undefined) clearTimeout(requestTimeout);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      controller?.abort();
    };
  }, [session, connected]);
  return catalog?.session === session ? catalog : undefined;
}

const priorities = [['LOW', 'Düşük', 1], ['MEDIUM', 'Orta', 2], ['HIGH', 'Yüksek', 3]] as const;

export function PriorityBars({ level }: { level: number }) {
  return <span className="priority-bars" aria-hidden="true">
    {[1, 2, 3].map(bar => <i key={bar} data-on={bar <= level || undefined} />)}
  </span>;
}

const roleTitle = (roles: string[]) =>
  roles.length === 2 ? t('Alma ve bırakma') : roles[0] === 'pickup' ? t('Yalnız alma') : t('Yalnız bırakma');

export function TaskComposer({ catalog, fleet, connected, compact = false, draft = {}, onDraft, onAccepted }: {
  catalog?: Catalog; fleet: Fleet | null; connected: boolean; compact?: boolean;
  draft?: TaskDraft; onDraft?: Dispatch<SetStateAction<TaskDraft>>;
  /** Called only after the Fleet Manager accepted the task; rejections keep the form and its message. */
  onAccepted?: () => void;
}) {
  const [localPickup, setLocalPickup] = useState('');
  const [localDropoff, setLocalDropoff] = useState('');
  const pickup = compact ? draft.pickup ?? '' : localPickup;
  const dropoff = compact ? draft.dropoff ?? '' : localDropoff;
  const setPickup = compact ? (id: string) => onDraft?.(current => ({ ...current, pickup: id || undefined })) : setLocalPickup;
  const setDropoff = compact ? (id: string) => onDraft?.(current => ({ ...current, dropoff: id || undefined })) : setLocalDropoff;
  const [priority, setPriority] = useState('LOW');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const points = catalog?.layout.transfer_points ?? [];
  const examples = catalog?.layout.example_tasks ?? [];
  if (!catalog) return null;
  const accepts = (point: typeof points[number], role: 'pickup' | 'dropoff') =>
    (point.roles ?? [point.kind]).includes(role);
  const refreshRequest = () => { setRequestId(crypto.randomUUID()); setMessage(''); };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!fleet || !catalog?.enabled || !connected || pending) return;
    setPending(true);
    setMessage(t('Görev kabulü bekleniyor…'));
    const reconnectNotice = window.setTimeout(() => setMessage(t('Yeniden bağlanıyor…')), 5000);
    try {
      const response = await fetch('/api/tasks', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: requestId, source_session_id: fleet.source_session_id,
          profile_digest: catalog.digest, pickup_id: pickup, dropoff_id: dropoff, priority }), signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      if (!response.ok) {
        setMessage(`${t('Görev kabul edilmedi veya kabulü doğrulanamadı. Aynı istekle tekrar deneyin.')} ${typeof body.detail === 'string' ? body.detail : ''}`);
        return;
      }
      setMessage(`${t('Fleet Manager kabul etti')} · ${body.task_id}${body.outcome === 'DUPLICATE' ? ` · ${t('önceki istek')}` : ''}`);
      setRequestId(crypto.randomUUID());
      if (compact) onDraft?.({});
      onAccepted?.();
    } catch {
      setMessage(t('Görev kabulü doğrulanamadı. Tekrar gönderimde aynı istek kimliği kullanılacak.'));
    } finally {
      clearTimeout(reconnectNotice);
      setPending(false);
    }
  }

  const pickupOptions = points.filter(point => accepts(point, 'pickup')).map(point =>
    <option key={point.id} value={point.id}>{point.id}</option>);
  const dropoffOptions = points.filter(point => accepts(point, 'dropoff')).map(point =>
    <option key={point.id} value={point.id}>{point.id}</option>);
  if (compact) {
    const stage = pickup && !dropoff ? 'dropoff' : 'pickup';
    const zones = new Map(catalog.layout.zones.map(zone => [zone.id, zone.label]));
    const groups = new Map<string, typeof points>();
    for (const point of points) {
      const name = point.rack_id ? t('Raf') : zones.get(point.zone_id ?? '') ?? t('Diğer');
      groups.set(name, [...groups.get(name) ?? [], point]);
    }
    const name = (id: string) => points.find(point => point.id === id)?.label ?? id;
    const hover = (id?: string) => onDraft?.(current => ({ ...current, hover: id }));
    const choose = (point: typeof points[number]) => {
      refreshRequest();
      // Clicking a chosen end again undoes it; without a pickup the dropoff has no meaning.
      if (point.id === pickup) return onDraft?.(current => ({ hover: current.hover }));
      if (point.id === dropoff) return onDraft?.(current => ({ ...current, dropoff: undefined }));
      // With both ends chosen, a dropoff-only point swaps the dropoff; anything else starts over.
      const swapDropoff = pickup && dropoff && !accepts(point, 'pickup');
      if ((stage === 'dropoff' && accepts(point, 'dropoff')) || swapDropoff) onDraft?.(current => ({ ...current, dropoff: point.id }));
      else onDraft?.(current => ({ ...current, pickup: point.id, dropoff: undefined }));
    };
    return <form className="task-picker" onSubmit={submit} aria-label={t("Görev ata")}>
      <fieldset disabled={pending || !connected || !catalog.enabled}>
        <div className="picker-head">
          <span className="picker-slot pickup" data-active={stage === 'pickup' && !dropoff} data-filled={!!pickup} title={t("Alma noktası")}>
            <ArrowUpFromLine size={13} aria-hidden="true" /><span aria-label={t("Alma noktası")}>{pickup ? name(pickup) : '—'}</span></span>
          <span className="picker-slot dropoff" data-active={stage === 'dropoff'} data-filled={!!dropoff} title={t("Bırakma noktası")}>
            <ArrowDownToLine size={13} aria-hidden="true" /><span aria-label={t("Teslim noktası")}>{dropoff ? name(dropoff) : '—'}</span></span>
          <button type="submit" aria-label={t("Görevi gönder")} title={t("Görevi gönder")}
            disabled={!pickup || !dropoff || pickup === dropoff}><Send size={15} /></button>
          <button type="button" className="picker-clear" aria-label={t("Seçimi temizle")} title={t("Seçimi temizle")}
            disabled={!pickup && !dropoff} onClick={() => { onDraft?.({}); refreshRequest(); }}><X size={14} /></button>
        </div>
        <div className="priority-segment" role="radiogroup" aria-label={t("Öncelik")}>
          {priorities.map(([value, label, level]) => <button type="button" role="radio" key={value}
            className={value.toLowerCase()} aria-checked={priority === value}
            onClick={() => { setPriority(value); refreshRequest(); }}>
            <PriorityBars level={level} />{t(label)}</button>)}
        </div>
        {[...groups].map(([group, items]) => <div className="picker-group" key={group}>
          <span>{group}</span>
          <div role="group" aria-label={group}>{items.map(point => {
            const roles = point.roles ?? [point.kind];
            return <button type="button" key={point.id} className="picker-chip" data-roles={roles.join(' ')}
              aria-label={`${name(point.id)} · ${roleTitle(roles)}`} title={`${point.id} · ${roleTitle(roles)}`}
              aria-pressed={point.id === pickup || point.id === dropoff}
              data-selected={point.id === pickup ? 'pickup' : point.id === dropoff ? 'dropoff' : undefined}
              disabled={point.id !== pickup && point.id !== dropoff && !(pickup && dropoff) && !accepts(point, stage)}
              onMouseEnter={() => hover(point.id)} onMouseLeave={() => hover(undefined)}
              onFocus={() => hover(point.id)} onBlur={() => hover(undefined)}
              onClick={() => choose(point)}>{name(point.id)}</button>;
          })}</div>
        </div>)}
      </fieldset>
      {!catalog.enabled && <p>{t("Görev girişi kapalı.")}</p>}
      {message && <p role="status">{message}</p>}
    </form>;
  }

  return <section className="card task-composer" aria-labelledby="task-create-heading">
    <div className="card-heading"><div><h2 id="task-create-heading">{t("Görev oluştur")}</h2>
      <p>{t("Alım ve teslim pozları çalışan filo profilinden alınır.")}</p></div></div>
    <form onSubmit={submit}>
      <fieldset disabled={pending || !connected || !catalog.enabled}>
        <label>{t("Örnek rota")}<select defaultValue="" aria-label={t("Örnek rota")} onChange={event => {
          const task = examples.find(task => task.id === event.target.value);
          if (task) { setPickup(task.pickup); setDropoff(task.dropoff); setPriority(task.priority); refreshRequest(); }
        }}><option value="">{t("Rota seçin")}</option>{examples.map(task => <option key={task.id} value={task.id}>
          {task.pickup} → {task.dropoff}</option>)}</select></label>
        <label>{t("Alım noktası")}<select required aria-label={t("Alım noktası")} value={pickup} onChange={event => {
          setPickup(event.target.value); refreshRequest();
        }}><option value="">{t("Nokta seçin")}</option>{pickupOptions}</select></label>
        <label>{t("Teslim noktası")}<select required aria-label={t("Teslim noktası")} value={dropoff} onChange={event => {
          setDropoff(event.target.value); refreshRequest();
        }}><option value="">{t("Nokta seçin")}</option>{dropoffOptions}</select></label>
        <label>{t("Öncelik")}<select aria-label={t("Öncelik")} value={priority} onChange={event => {
          setPriority(event.target.value); refreshRequest();
        }}><option value="LOW">{t("Düşük")}</option><option value="MEDIUM">{t("Orta")}</option><option value="HIGH">{t("Yüksek")}</option></select></label>
        <button type="submit" disabled={!pickup || !dropoff || pickup === dropoff}>{t("Görevi gönder")}</button>
      </fieldset>
      {!catalog.enabled && <p>{t("Görev komut bağlantısı açık değil. Fleet Manager görev girişini başlatın.")}</p>}
      {message && <p role="status">{message}</p>}
    </form>
  </section>;
}
