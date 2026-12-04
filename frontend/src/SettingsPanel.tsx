import {
  Activity, BatteryCharging, Bot, Box, CircleCheck, ClipboardList, DoorOpen, Focus, Grid3x3, Info, Languages, LayoutDashboard,
  LayoutList, Laptop, Moon, Monitor, Network, Palette, Pause, PlugZap, RotateCcw, Route, Save, Settings as SettingsIcon, Spline, Sun, Tag, Wrench,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Fleet } from "./fleet";
import { displayNumber } from "./presentation";
import { useGridLayout } from "./scene/useGridLayout";
import { resetSettings, updateSettings, useSettings, type Settings } from "./settings";
import { localized, t, type MessageKey } from "./i18n";

// Contract limits shown for reference; they are not settings (dashboard models, useFleet, ROS echo).
const limits = () => `512 KB · ${t("{n} sn", { n: displayNumber(2.2, 1) })} · ${t("2/sn")}`;
type Feature = "on" | "off" | "silent" | "unknown";

const tabIcons: { id: Settings["startTab"]; label: MessageKey; icon: LucideIcon }[] = [
  { id: "summary", label: "Genel görünüm", icon: LayoutDashboard }, { id: "tasks", label: "Görevler", icon: ClipboardList },
  { id: "robots", label: "Robotlar", icon: Bot }, { id: "stations", label: "İstasyonlar", icon: PlugZap },
  { id: "system", label: "Sistem", icon: Activity }, { id: "ros", label: "ROS", icon: Network }, { id: "setup", label: "Kurulum", icon: Wrench },
  { id: "settings", label: "Ayarlar", icon: SettingsIcon },
];

/** Reads whether an optional backend surface exists: 404 means not installed, anything else means installed. */
function useFeature(url: string) {
  const [state, setState] = useState<Feature>("unknown");
  useEffect(() => {
    const request = new AbortController();
    fetch(url, { cache: "no-store", signal: request.signal })
      .then(response => setState(response.status === 404 ? "off" : response.ok || response.status === 401 || response.status === 403 ? "on" : "silent"))
      .catch(() => { if (!request.signal.aborted) setState("unknown"); });
    return () => request.abort();
  }, [url]);
  return state;
}

function Toggle({ label, icon: Icon, checked, onChange }: { label: string; icon: LucideIcon; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="settings-row">
    <Icon size={14} aria-hidden="true" /><span>{label}</span>
    <input type="checkbox" role="switch" className="settings-switch" checked={checked} onChange={event => onChange(event.target.checked)} />
  </label>;
}

function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; text?: string; icon?: LucideIcon; title: string; disabled?: string }[]; onChange: (value: T) => void;
}) {
  return <span className="settings-segmented" role="radiogroup" aria-label={label}>
    {options.map(option => {
      const Icon = option.icon;
      return <button type="button" role="radio" key={option.value} aria-checked={value === option.value} aria-label={option.title}
        title={option.disabled ?? option.title} disabled={!!option.disabled} onClick={() => onChange(option.value)}>
        {Icon && <Icon size={13} aria-hidden="true" />}{option.text}</button>;
    })}
  </span>;
}

function Section({ label, icon: Icon, children }: { label: string; icon: LucideIcon; children: ReactNode }) {
  return <section className="detail-section" aria-label={label}><h4><Icon size={12} aria-hidden="true" />{label}</h4>{children}</section>;
}

const featureText: Record<Feature, string> = localized({ on: "açık", off: "kapalı", silent: "yanıt yok", unknown: "—" });

export function SettingsPanel({ fleet, taskIngress }: { fleet: Fleet | null; taskIngress: boolean }) {
  const settings = useSettings();
  const set = (change: Partial<Settings>) => updateSettings(value => ({ ...value, ...change }));
  const scene = (change: Partial<Settings["scene"]>) => updateSettings(value => ({ ...value, scene: { ...value.scene, ...change } }));
  const profile = useGridLayout(fleet?.backend_session_id, fleet?.source_session_id);
  const ros = useFeature("/api/ros");
  const battery = useFeature("/api/sim/batteries");
  const short = (id: string | undefined) => id ? `${id.slice(0, 4)}…${id.slice(-4)}` : "—";
  const feature = (state: Feature) => <dd data-tone={state === "on" ? "ok" : state === "silent" ? "warn" : undefined}>
    {state === "on" && <CircleCheck size={11} aria-hidden="true" />}{featureText[state]}</dd>;

  return <section className="card side-panel tasks-panel settings-panel" aria-labelledby="settings-panel-heading">
    <div className="side-heading"><h2 id="settings-panel-heading"><SettingsIcon size={15} aria-hidden="true" /> {t("Ayarlar")}</h2>
      <span title={t("Ayarlar yalnız bu tarayıcıda saklanır")}><Laptop size={12} aria-hidden="true" /> {t("bu tarayıcı")}</span></div>
    <div className="tasks-scroll">
      <Section label={t("Dil")} icon={Languages}>
        <div className="settings-row"><Segmented label={t("Arayüz dili")} value={settings.language} onChange={language => set({ language })} options={[
          { value: "tr", text: "TR · Türkçe", title: "Türkçe" },
          { value: "en", text: "EN · English", title: "English" },
        ]} /></div>
      </Section>

      <Section label={t("Görünüm")} icon={Palette}>
        <div className="settings-row"><Sun size={14} aria-hidden="true" /><span>{t("Tema")}</span>
          <Segmented label={t("Tema")} value={settings.theme} onChange={theme => set({ theme })} options={[
            { value: "light", icon: Sun, title: t("Açık") }, { value: "dark", icon: Moon, title: t("Koyu") }, { value: "system", icon: Monitor, title: t("Sistem") },
          ]} /></div>
        <div className="settings-row"><LayoutList size={14} aria-hidden="true" /><span>{t("Yoğunluk")}</span>
          <Segmented label={t("Yoğunluk")} value={settings.density} onChange={density => set({ density })} options={[
            { value: "comfortable", text: t("Rahat"), title: t("Rahat") }, { value: "compact", text: t("Sıkı"), title: t("Sıkı") },
          ]} /></div>
        <Toggle label={t("Hareketi azalt")} icon={Pause} checked={settings.reduceMotion} onChange={reduceMotion => set({ reduceMotion })} />
      </Section>

      <Section label={t("3D sahne")} icon={Box}>
        <Toggle label={t("Robot etiketleri")} icon={Tag} checked={settings.scene.labels} onChange={labels => scene({ labels })} />
        <Toggle label={t("Nav2 planları")} icon={Route} checked={settings.scene.plans} onChange={plans => scene({ plans })} />
        <Toggle label={t("İzler")} icon={Spline} checked={settings.scene.trails} onChange={trails => scene({ trails })} />
        <Toggle label={t("Costmap")} icon={Grid3x3} checked={settings.scene.costmap} onChange={costmap => scene({ costmap })} />
        <Toggle label={t("Seçili robotu takip et")} icon={Focus} checked={settings.scene.follow} onChange={follow => scene({ follow })} />
        <Toggle label={t("Düşük güç modu")} icon={BatteryCharging} checked={settings.scene.lowPower} onChange={lowPower => scene({ lowPower })} />
        <p className="detail-note">{t("Sahnenin altındaki anahtarlar bu oturum için geçici olarak değiştirebilir.")}</p>
      </Section>

      <Section label={t("Açılış")} icon={DoorOpen}>
        <div className="settings-row settings-stack"><span>{t("Açılış sekmesi")}</span>
          <Segmented label={t("Açılış sekmesi")} value={settings.startTab} onChange={startTab => set({ startTab })}
            options={tabIcons.map(tab => ({ value: tab.id, icon: tab.icon, title: t(tab.label) }))} /></div>
        <Toggle label={t("Yeni görev alanı açık başlasın")} icon={ClipboardList} checked={settings.composerOpen} onChange={composerOpen => set({ composerOpen })} />
      </Section>

      <Section label={t("Hakkında")} icon={Info}>
        <dl className="settings-about">
          <dt>{t("Arayüz")}</dt><dd>{__APP_VERSION__} · {__APP_COMMIT__}</dd>
          <dt>{t("Backend oturumu")}</dt><dd title={fleet?.backend_session_id}>{short(fleet?.backend_session_id)}</dd>
          <dt>{t("Filo profili")}</dt><dd title={profile.profileDigest}>{profile.profileId} · {profile.profileDigest.slice(0, 4)}…</dd>
          <dt>{t("Şema")}</dt><dd>{fleet ? `v${fleet.schema_version}` : "—"}</dd>
          <dt>{t("Görev girişi")}</dt>{feature(taskIngress ? "on" : "off")}
          <dt>{t("ROS gözlemi")}</dt>{feature(ros)}
          <dt>{t("Batarya kontrolleri")}</dt>{feature(battery)}
          <dt title={t("Görüntü boyutu · sessizlik sınırı · canlı veri hızı")}>{t("Sınırlar")}</dt><dd>{limits()}</dd>
        </dl>
      </Section>
    </div>
    <div className="settings-foot"><Save size={12} aria-hidden="true" />{t("Otomatik kaydedilir")}
      <button type="button" onClick={resetSettings}><RotateCcw size={12} aria-hidden="true" /> {t("Sıfırla")}</button></div>
  </section>;
}
