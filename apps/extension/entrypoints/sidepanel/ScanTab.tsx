import { useEffect, useState } from "react";
import type { Api } from "../../src/api";
import { BLOCKER_ADVICE } from "../../src/blockers";
import { FillSection } from "./FillSection";
import { ScanResponseSchema, StepChangedSchema, type ScanResponse } from "../../src/messaging";
import { Notice, btn2Cls, btnCls } from "./ui";

type Ok = Extract<ScanResponse, { ok: true }>;

/** `?tabId=` lets the panel be opened in its own tab for debugging; normally the active tab is scanned. */
export const debugTabId = (): number | undefined => {
  const v = new URLSearchParams(location.search).get("tabId");
  return v && /^\d+$/.test(v) ? Number(v) : undefined;
};

export function ScanTab({ api }: { api: Api | undefined }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Ok | undefined>();
  const [scanNo, setScanNo] = useState(0);
  /** The owner says a detected blocker is a false alarm or already handled. */
  const [override, setOverride] = useState(false);
  const [error, setError] = useState<string | undefined>();
  /** The scan failed only because Chrome has not granted this tab to the extension. */
  const [needsAccess, setNeedsAccess] = useState(false);
  /** The page moved to a new step since the last scan (SPEC §9). */
  const [newStep, setNewStep] = useState(false);
  /** "Fill this step": map and fill straight after the next scan. */
  const [autoRun, setAutoRun] = useState(false);
  const scannedTab = result?.tabId;

  useEffect(() => {
    const onMessage = (raw: unknown, sender: chrome.runtime.MessageSender) => {
      if (!StepChangedSchema.safeParse(raw).success) return;
      // Ignore other tabs (the panel follows one tab; the content script only runs where activated).
      if (scannedTab !== undefined && sender.tab?.id !== scannedTab) return;
      setNewStep(true);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [scannedTab]);

  const scan = async (fillAfter = false) => {
    setNewStep(false);
    setAutoRun(false); // never let the previous step's panel auto-run against a scan still in flight
    setBusy(true);
    setError(undefined);
    setNeedsAccess(false);
    try {
      const tabId = debugTabId();
      const raw: unknown = await chrome.runtime.sendMessage({
        type: "scan",
        ...(tabId !== undefined ? { tabId } : {}),
      });
      const parsed = ScanResponseSchema.safeParse(raw);
      if (!parsed.success) throw new Error("Unexpected response from the background worker.");
      if (parsed.data.ok) {
        setAutoRun(fillAfter); // set together with the new result so only the new section sees it
        setResult(parsed.data);
        setScanNo((n) => n + 1);
        setOverride(false);
      } else {
        setResult(undefined);
        setError(parsed.data.message);
        setNeedsAccess(parsed.data.code === "no_permission");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed.");
    } finally {
      setBusy(false);
    }
  };

  const allowAccess = async () => {
    try {
      const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
      if (granted) await scan();
      else setError("Access was not granted, so the page can't be read.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not ask Chrome for access.");
    }
  };

  return (
    <div className="space-y-3">
      <button type="button" className={btnCls} disabled={busy} onClick={() => void scan()}>
        {result ? "Re-scan" : "Scan page"}
      </button>
      {busy && <p aria-live="polite">Scanning…</p>}
      {newStep && (
        <div
          role="status"
          className="space-y-2 rounded border border-blue-300 bg-blue-50 px-2 py-2 text-blue-900"
        >
          <p className="font-medium">New step detected — Fill this step?</p>
          <div className="flex gap-2">
            <button
              type="button"
              className={btnCls}
              disabled={busy}
              onClick={() => void scan(true)}
            >
              Scan and fill
            </button>
            <button type="button" className={btn2Cls} disabled={busy} onClick={() => void scan()}>
              Scan only
            </button>
            <button type="button" className={btn2Cls} onClick={() => setNewStep(false)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {needsAccess && (
        <div className="space-y-1">
          <button type="button" className={btnCls} onClick={() => void allowAccess()}>
            Allow access to websites
          </button>
          <p className="text-neutral-600">
            Chrome will ask once. The extension only reads a page when you press Scan, and you can
            revoke this any time on chrome://extensions.
          </p>
        </div>
      )}

      {result && (
        <>
          <section aria-label="Job" className="rounded border border-neutral-200 p-2">
            <p className="font-semibold">{result.job.title ?? "(no job title found)"}</p>
            <p className="text-neutral-600">
              {result.job.company ?? "(no company found)"} ·{" "}
              {result.job.description
                ? `${result.job.description.length} chars of description`
                : "no description found"}
            </p>
          </section>

          <p aria-live="polite">
            {result.fields.length} field{result.fields.length === 1 ? "" : "s"} in{" "}
            {result.frames.length} frame
            {result.frames.length === 1 ? "" : "s"}
          </p>
          {result.warnings.map((w) => (
            <Notice key={w} kind="error">
              {w}
            </Notice>
          ))}

          {result.blockers.map((b) => (
            <Notice key={b} kind="error">
              Paused: {BLOCKER_ADVICE[b]}
            </Notice>
          ))}
          {result.blockers.length > 0 && (
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={override}
                onChange={(e) => setOverride(e.target.checked)}
              />
              I have handled this (or it is a false alarm): continue anyway
            </label>
          )}
          {api ? (
            <FillSection
              key={scanNo}
              api={api}
              scan={result}
              tabId={debugTabId()}
              paused={result.blockers.length > 0 && !override}
              autoRun={autoRun}
            />
          ) : (
            <Notice kind="error">Connect to the server (token above) to map and fill.</Notice>
          )}

          <details>
            <summary className="cursor-pointer">Detected fields</summary>
            <ol className="space-y-1" aria-label="Fields">
              {result.fields.map((f) => (
                <li key={f.id} className="rounded border border-neutral-200 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {f.label || <em className="text-neutral-500">(no label)</em>}
                    </span>
                    {f.required && (
                      <span className="rounded bg-red-100 px-1 text-red-800">required</span>
                    )}
                    <span className="rounded bg-neutral-100 px-1 text-neutral-700">{f.type}</span>
                    {f.frameId !== 0 && (
                      <span className="rounded bg-neutral-100 px-1 text-neutral-700">
                        frame {f.frameId}
                      </span>
                    )}
                  </div>
                  {f.section && <p className="text-neutral-500">{f.section}</p>}
                  {f.options && (
                    <p className="text-neutral-600">
                      {f.options.length} option{f.options.length === 1 ? "" : "s"}:{" "}
                      {f.options.slice(0, 4).join(", ")}
                      {f.options.length > 4 ? "…" : ""}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
    </div>
  );
}
