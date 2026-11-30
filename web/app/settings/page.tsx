"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CURRENCIES, QUEUES, REFRESH_OPTIONS, STATION_MODELS, type DeviceStatus, type Settings } from "@/lib/settings-shared";

type Place = { name: string; region: string; lat: number; lon: number };
type Preview = { ok: boolean; today: { day: number; month: number; known: boolean; ranges: string }; tomorrow: { day: number; month: number; known: boolean; ranges: string } };

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

function refreshLabel(min: number) {
  return min < 60 ? `${min} хв` : min === 60 ? "1 год" : `${min / 60} год`;
}

function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "щойно";
  if (min < 60) return `${min} хв тому`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} год ${min % 60} хв тому` : new Date(iso).toLocaleString("uk-UA");
}

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
        {error && <small className="set-error">{error}</small>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [preview, setPreview] = useState<Preview | null | "loading" | "error">(null);

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { settings: Settings; device: DeviceStatus | null }) => {
        setSaved(d.settings);
        setForm(d.settings);
        setDevice(d.device);
      })
      .catch(() => setStatus("Не вдалося завантажити налаштування"));
  }, []);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);

  if (!form || !saved) {
    return <main className="deck">{status ? <p className="bad">{status}</p> : <p className="sub">Завантаження…</p>}</main>;
  }

  const set = <K extends keyof Settings>(key: K, value: Partial<Settings[K]>) =>
    setForm((f) => (f ? { ...f, [key]: Array.isArray(value) ? value : { ...(f[key] as object), ...value } } : f));

  async function search() {
    if (query.trim().length < 2) return;
    setSearching(true);
    const r = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`).then((x) => x.json()).catch(() => ({ results: [] }));
    setPlaces(r.results ?? []);
    setSearching(false);
  }

  async function check() {
    if (!form) return;
    setPreview("loading");
    const r = await fetch(`/api/settings/preview?channel=${encodeURIComponent(form.outage.channel)}&queue=${encodeURIComponent(form.outage.queue)}`);
    setPreview(r.ok ? ((await r.json()) as Preview) : "error");
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setStatus("");
    const r = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) {
      setErrors(data.errors ?? {});
      setStatus("Перевірте позначені поля");
      return;
    }
    setErrors({});
    setSaved(data.settings);
    setForm(data.settings);
    document.documentElement.dataset.theme = data.settings.ui.theme;
    setStatus(`Збережено. Note 4C застосує при наступному оновленні (до ${refreshLabel(saved?.device.refreshMinutes ?? 30)}).`);
  }

  const applied = device?.version != null && device.version >= saved.version;

  return (
    <main className="deck settings">
      <header className="hud">
        <div>
          <p className="kicker">
            <Link href="/">← Панель</Link> · <Link href="/svitlo">Світло</Link>
          </p>
          <h1>Налаштування</h1>
          <p className="sub">Сайт, графік відключень і екран Zectrix Note 4C</p>
        </div>
      </header>

      <section className="slab set-group">
        <h2>Note 4C</h2>
        {device ? (
          <p className="set-device">
            <span className={applied ? "dot ok" : "dot wait"} />
            На зв'язку {ago(device.at)}
            {device.battery != null ? ` · батарея ${device.battery}%` : ""}
            {device.screen ? ` · екран «${device.screen === "outage" ? "графік" : "дашборд"}»` : ""}
            {" · "}
            {applied ? "налаштування застосовано" : `чекає застосування (версія ${saved.version})`}
          </p>
        ) : (
          <p className="set-device">
            <span className="dot wait" /> Пристрій ще не звертався до сервера
          </p>
        )}
      </section>

      <section className="slab set-group">
        <h2>Погода</h2>
        <Row label="Місто" hint={`${form.weather.lat}, ${form.weather.lon}`} error={errors["weather.city"]}>
          <div className="set-search">
            <input
              value={query}
              placeholder={form.weather.city}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), search())}
              aria-label="Пошук міста"
            />
            <button type="button" onClick={search} disabled={searching}>
              {searching ? "Шукаю…" : "Знайти"}
            </button>
          </div>
          {places.length > 0 && (
            <ul className="set-places">
              {places.map((p) => (
                <li key={`${p.lat},${p.lon}`}>
                  <button
                    type="button"
                    onClick={() => {
                      set("weather", { city: p.name, lat: p.lat, lon: p.lon });
                      setQuery("");
                      setPlaces([]);
                    }}
                  >
                    <b>{p.name}</b> <small>{p.region}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label="Назва на екрані" error={errors["weather.city"]}>
          <input value={form.weather.city} maxLength={31} onChange={(e) => set("weather", { city: e.target.value })} />
        </Row>
      </section>

      <section className="slab set-group">
        <h2>Графік відключень</h2>
        <Row label="Telegram-канал" hint="Публічний канал обленерго, напр. pat_cherkasyoblenergo" error={errors["outage.channel"]}>
          <input value={form.outage.channel} onChange={(e) => set("outage", { channel: e.target.value })} />
        </Row>
        <Row label="Черга" error={errors["outage.queue"]}>
          <select value={form.outage.queue} onChange={(e) => set("outage", { queue: e.target.value })}>
            {QUEUES.map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
        </Row>
        <Row label="Підпис на екрані" hint="Населений пункт біля номера черги" error={errors["outage.place"]}>
          <input value={form.outage.place} maxLength={23} onChange={(e) => set("outage", { place: e.target.value })} />
        </Row>
        <Row label="Перевірка" hint="Що знайдеться в каналі для цієї черги">
          <button type="button" onClick={check} disabled={preview === "loading"}>
            {preview === "loading" ? "Читаю канал…" : "Перевірити"}
          </button>
        </Row>
        {preview && preview !== "loading" && (
          <p className={preview === "error" || !preview.ok ? "bad set-preview" : "banner set-preview"}>
            {preview === "error" || !preview.ok
              ? "Канал не прочитався. Перевірте назву."
              : [preview.today, preview.tomorrow]
                  .map((d, i) => `${i ? "Завтра" : "Сьогодні"} ${d.day}.${String(d.month).padStart(2, "0")}: ${d.known ? d.ranges || "без відключень" : "графіка немає"}`)
                  .join(" · ")}
          </p>
        )}
      </section>

      <section className="slab set-group">
        <h2>Курси валют (НБУ)</h2>
        {[0, 1].map((i) => (
          <Row key={i} label={`Валюта ${i + 1}`} error={errors[`currencies.${i}`]}>
            <select
              value={form.currencies[i]}
              onChange={(e) => {
                const next = [...form.currencies] as [string, string];
                next[i] = e.target.value;
                set("currencies", next);
              }}
            >
              {Array.from(new Set([form.currencies[i], ...CURRENCIES])).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Row>
        ))}
      </section>

      <section className="slab set-group">
        <h2>Екран Note 4C</h2>
        <Row label="Оновлювати кожні" hint="Частіше — свіжіші дані, але екран частіше блимає й більше витрачає батарею" error={errors["device.refreshMinutes"]}>
          <select value={form.device.refreshMinutes} onChange={(e) => set("device", { refreshMinutes: Number(e.target.value) })}>
            {REFRESH_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {refreshLabel(m)}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Нічна пауза" hint="Екран не оновлюється й не блимає вночі" error={errors["device.quiet"]}>
          <div className="set-inline">
            <label className="switch">
              <input type="checkbox" checked={form.device.quietEnabled} onChange={(e) => set("device", { quietEnabled: e.target.checked })} />
              <span />
            </label>
            {form.device.quietEnabled && (
              <>
                <select value={form.device.quietFrom} onChange={(e) => set("device", { quietFrom: Number(e.target.value) })} aria-label="Початок паузи">
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      з {hh(h)}
                    </option>
                  ))}
                </select>
                <select value={form.device.quietTo} onChange={(e) => set("device", { quietTo: Number(e.target.value) })} aria-label="Кінець паузи">
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      до {hh(h)}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </Row>
        <Row label="Екран після ввімкнення" hint="Центральна кнопка перемикає екрани">
          <Seg
            label="Екран після ввімкнення"
            value={form.device.startScreen}
            options={[
              ["dashboard", "Дашборд"],
              ["outage", "Графік світла"],
            ]}
            onChange={(v) => set("device", { startScreen: v })}
          />
        </Row>
        <Row label="Тема графіка світла" hint="Як виглядає екран з чергами">
          <Seg
            label="Тема графіка світла"
            value={form.device.outageTheme}
            options={[
              ["light", "Світла"],
              ["dark", "Темна"],
            ]}
            onChange={(v) => set("device", { outageTheme: v })}
          />
        </Row>
      </section>

      <section className="slab set-group">
        <h2>Станції</h2>
        {Object.entries(STATION_MODELS).map(([id, model]) => (
          <Row key={id} label={`Назва: ${model}`} hint="Підпис на сайті й на Note 4C" error={errors[`stations.names.${id}`]}>
            <input
              value={form.stations.names[id] ?? ""}
              maxLength={16}
              onChange={(e) => set("stations", { names: { ...form.stations.names, [id]: e.target.value } })}
            />
          </Row>
        ))}
        <Row label="Плата HomeStatus у мережі" hint="Запасний шлях для Note 4C, коли сервер недоступний" error={errors["stations.localUrl"]}>
          <input value={form.stations.localUrl} placeholder="http://192.168.0.150/status.json" onChange={(e) => set("stations", { localUrl: e.target.value })} />
        </Row>
      </section>

      <section className="slab set-group">
        <h2>Сайт</h2>
        <Row label="Тема">
          <Seg
            label="Тема сайту"
            value={form.ui.theme}
            options={[
              ["light", "Світла"],
              ["dark", "Темна"],
              ["auto", "Як у системі"],
            ]}
            onChange={(v) => {
              set("ui", { theme: v });
              document.documentElement.dataset.theme = v; // одразу видно, як виглядатиме
            }}
          />
        </Row>
      </section>

      <div className="set-bar">
        <span className={status.startsWith("Збережено") ? "set-ok" : status ? "set-error" : ""}>
          {status || (dirty ? "Є незбережені зміни" : `Версія ${saved.version}${saved.updatedAt ? ` · ${new Date(saved.updatedAt).toLocaleString("uk-UA")}` : ""}`)}
        </span>
        <button
          type="button"
          className="secondary"
          disabled={!dirty || saving}
          onClick={() => {
            setForm(saved);
            setErrors({});
            setStatus("");
            document.documentElement.dataset.theme = saved.ui.theme;
          }}
        >
          Скасувати
        </button>
        <button type="button" className="primary" disabled={!dirty || saving} onClick={save}>
          {saving ? "Зберігаю…" : "Зберегти"}
        </button>
      </div>
    </main>
  );
}
