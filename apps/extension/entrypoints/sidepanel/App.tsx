import { useEffect, useState } from "react";
import { useMemo } from "react";
import { createApi } from "../../src/api";
import { checkHealth, type ServerStatus } from "../../src/server-status";
import { loadPanelSettings, savePanelSettings, type PanelSettings } from "../../src/storage";
import { AnswersTab } from "./AnswersTab";
import { ProfileTab } from "./ProfileTab";
import { ScanTab } from "./ScanTab";
import { SettingsTab } from "./SettingsTab";

const POLL_MS = 5000;
const TABS = ["Scan", "Profile", "Answers", "Settings"] as const;
type Tab = (typeof TABS)[number];

const STATUS_TEXT: Record<ServerStatus["state"], string> = {
  ok: "Server connected",
  "no-token": "Paste the server token to connect",
  unauthorized: "Token rejected by server",
  unreachable: "Server unreachable (is `pnpm dev:server` running?)",
};

const STATUS_COLOR: Record<ServerStatus["state"], string> = {
  ok: "bg-green-500",
  "no-token": "bg-amber-500",
  unauthorized: "bg-red-500",
  unreachable: "bg-red-500",
};

export function App() {
  const [settings, setSettings] = useState<PanelSettings | undefined>();
  const [tokenDraft, setTokenDraft] = useState("");
  const [status, setStatus] = useState<ServerStatus | undefined>();
  const [tab, setTab] = useState<Tab>("Scan");
  const api = useMemo(
    () =>
      settings?.token
        ? createApi({ baseUrl: settings.serverUrl, token: settings.token })
        : undefined,
    [settings],
  );

  useEffect(() => {
    void loadPanelSettings().then(setSettings);
  }, []);

  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    const tick = async () => {
      const next = await checkHealth({ baseUrl: settings.serverUrl, token: settings.token });
      if (!cancelled) setStatus(next);
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [settings]);

  const saveToken = async () => {
    if (!settings) return;
    const next = { ...settings, token: tokenDraft.trim() || undefined };
    await savePanelSettings(next);
    setSettings(next);
    setTokenDraft("");
  };

  return (
    <main className="p-4 space-y-4 text-sm text-neutral-900">
      <h1 className="text-lg font-semibold">Job Autofill</h1>

      <section className="flex items-center gap-2" aria-live="polite">
        <span
          className={`h-2.5 w-2.5 rounded-full ${status ? STATUS_COLOR[status.state] : "bg-neutral-300"}`}
        />
        <span>{status ? STATUS_TEXT[status.state] : "Checking server…"}</span>
      </section>

      <section className="space-y-2">
        <label className="block font-medium" htmlFor="token">
          Server token
        </label>
        <input
          id="token"
          type="password"
          autoComplete="off"
          className="w-full rounded border border-neutral-300 px-2 py-1"
          placeholder={
            settings?.token
              ? "Saved (enter a new one to replace)"
              : "Printed when the server starts"
          }
          value={tokenDraft}
          onChange={(e) => setTokenDraft(e.target.value)}
        />
        <button
          type="button"
          className="rounded bg-neutral-900 px-3 py-1 text-white disabled:opacity-40"
          disabled={!tokenDraft.trim()}
          onClick={() => void saveToken()}
        >
          Save token
        </button>
      </section>

      <section className="space-y-3">
        <div role="tablist" className="flex gap-1 border-b border-neutral-200">
          {TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              type="button"
              className={`px-3 py-1 ${tab === t ? "border-b-2 border-neutral-900 font-semibold" : "text-neutral-600"}`}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === "Scan" && <ScanTab api={api && status?.state === "ok" ? api : undefined} />}
        {tab !== "Scan" && !(api && status?.state === "ok") && (
          <p className="text-neutral-600">Connect to the server above to use this tab.</p>
        )}
        {api && status?.state === "ok" && tab === "Profile" && <ProfileTab api={api} />}
        {api && status?.state === "ok" && tab === "Answers" && <AnswersTab api={api} />}
        {api && status?.state === "ok" && tab === "Settings" && <SettingsTab api={api} />}
      </section>
    </main>
  );
}
