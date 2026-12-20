import { useEffect, useMemo, useRef, useState } from "react";
import type { FillDecision, MapResponse, Settings } from "@job-autofill/shared";
import { describeApiError, type Api } from "../../src/api";
import { buildRows, canAdvance, countRows, toFillItem, type Row } from "../../src/fill/plan";
import {
  AdvanceResponseSchema,
  FillResponseSchema,
  ReadOptionsResponseSchema,
  type FillItem,
  type FillResult,
  type ResumePayload,
  type ScanResponse,
} from "../../src/messaging";
import { Notice, btn2Cls, btnCls } from "./ui";

type Scan = Extract<ScanResponse, { ok: true }>;

const BADGE: Record<Row["state"], { text: string; cls: string }> = {
  auto: { text: "Auto", cls: "bg-green-100 text-green-800" },
  confirm: { text: "Review", cls: "bg-amber-100 text-amber-800" },
  writing: { text: "Needs writing", cls: "bg-amber-100 text-amber-800" },
  missing: { text: "Missing", cls: "bg-red-100 text-red-800" },
  none: { text: "No answer", cls: "bg-neutral-100 text-neutral-700" },
};

const show = (v: FillDecision["value"]): string =>
  v === null ? "" : Array.isArray(v) ? v.join(", ") : v === true ? "Yes" : v === false ? "No" : v;

export function FillSection({
  api,
  scan,
  tabId,
  paused = false,
  autoRun = false,
}: {
  api: Api;
  scan: Scan;
  tabId: number | undefined;
  /** A sign-in / account-creation / CAPTCHA page: the owner must act first (rule 7). */
  paused?: boolean;
  /** Map (and fill) immediately: set when the owner chose "Fill this step" on a new-step banner. */
  autoRun?: boolean;
}) {
  const [settings, setSettings] = useState<Settings | undefined>();
  const [plan, setPlan] = useState<MapResponse | undefined>();
  const [edited, setEdited] = useState<Record<string, FillDecision["value"]>>({});
  const [results, setResults] = useState<Record<string, FillResult>>({});
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>();
  /** Scan fields plus options read from lazy dropdowns (two-phase protocol, SPEC §6.3). */
  const [fields, setFields] = useState<Scan["fields"]>(scan.fields);
  const [error, setError] = useState<string | undefined>();
  const [overwrite, setOverwrite] = useState(false);
  const [advanceNote, setAdvanceNote] = useState<string | undefined>();
  const resultsRef = useRef<Record<string, FillResult>>({});
  const advanced = useRef(false);
  const applicationId = useRef<number | undefined>(undefined);
  const resume = useRef<ResumePayload | null | undefined>(undefined);

  useEffect(() => {
    api.getSettings().then(setSettings, (e) => setError(describeApiError(e)));
  }, [api]);

  const rows = useMemo(
    () => (plan && settings ? buildRows(fields, plan.decisions, settings.confidenceThreshold) : []),
    [plan, settings, fields],
  );

  const send = async (items: FillItem[]): Promise<FillResult[]> => {
    let attach: ResumePayload | undefined;
    if (items.some((i) => i.type === "file" && i.apply)) {
      if (resume.current === undefined) resume.current = await api.getResume();
      attach = resume.current ?? undefined;
    }
    const raw: unknown = await chrome.runtime.sendMessage({
      type: "fill",
      items,
      ...(attach ? { resume: attach } : {}),
      ...(tabId !== undefined ? { tabId } : {}),
    });
    const parsed = FillResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error("Unexpected response from the background worker.");
    const data = parsed.data;
    if (!data.ok) throw new Error(data.message);
    resultsRef.current = {
      ...resultsRef.current,
      ...Object.fromEntries(data.results.map((r) => [r.fieldId, r])),
    };
    setResults(resultsRef.current);
    return data.results;
  };

  const guarded = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
      setStatus(undefined);
    }
  };

  const itemFor = (row: Row, extra: { confirmed?: boolean } = {}): FillItem => {
    const override = edited[row.field.id];
    return toFillItem(row, {
      overwrite,
      ...extra,
      ...(override !== undefined ? { valueOverride: override } : {}),
    });
  };

  /** Phase 1: open each lazy dropdown (no options in the scan), read its options, close it. */
  const withLazyOptions = async (): Promise<Scan["fields"]> => {
    const lazy = scan.fields.filter((f) => f.type === "combobox" && !f.options);
    if (lazy.length === 0) return scan.fields;
    setStatus(`Reading options from ${lazy.length} dropdown${lazy.length === 1 ? "" : "s"}…`);
    const raw: unknown = await chrome.runtime.sendMessage({
      type: "read-options",
      fields: lazy.map((f) => ({ fieldId: f.id, frameId: f.frameId })),
      ...(tabId !== undefined ? { tabId } : {}),
    });
    const parsed = ReadOptionsResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error("Unexpected response from the background worker.");
    if (!parsed.data.ok) throw new Error(parsed.data.message);
    const read = new Map(parsed.data.options.map((o) => [o.fieldId, o.options]));
    return scan.fields.map((f) => {
      const options = read.get(f.id);
      return options && options.length > 0 ? { ...f, options } : f;
    });
  };

  const run = () =>
    guarded(async () => {
      if (!settings) return;
      const mapped = await withLazyOptions();
      setFields(mapped);
      setStatus("Mapping…");
      const res = await api.map({
        job: scan.job,
        fields: mapped,
        overwrite,
        ...(applicationId.current ? { applicationId: applicationId.current } : {}),
      });
      applicationId.current = res.applicationId;
      setPlan(res);
      setResults({});
      resultsRef.current = {};
      advanced.current = false;
      setAdvanceNote(undefined);
      setConfirmed(new Set());
      setEdited({});
      if (settings.dryRun || !settings.autoFillHighConfidence) return;
      const next = buildRows(mapped, res.decisions, settings.confidenceThreshold);
      await send(next.map((r) => toFillItem(r, { overwrite })));
      await tryAdvance(next, new Set());
    });

  /** `autoAdvanceSteps`: click Next only when the step is complete; never Submit (rule 1). */
  const tryAdvance = async (rowsNow: Row[], confirmedNow: Set<string>) => {
    if (!settings?.autoAdvanceSteps || settings.dryRun || advanced.current) return;
    const gate = canAdvance(rowsNow, resultsRef.current, confirmedNow);
    if (!gate.ok) {
      setAdvanceNote(`Not advancing: ${gate.reason}.`);
      return;
    }
    const raw: unknown = await chrome.runtime.sendMessage({
      type: "advance",
      ...(tabId !== undefined ? { tabId } : {}),
    });
    const parsed = AdvanceResponseSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.ok)
      return setAdvanceNote("Could not reach the page to advance.");
    const o = parsed.data.outcome;
    if (o.clicked) {
      advanced.current = true;
      setAdvanceNote(`Clicked "${o.label}". Review the next step when it appears.`);
    } else {
      setAdvanceNote(
        o.reason === "refused_submit_like"
          ? "The next button may submit the form, so I left it for you to click."
          : "No Next/Continue button found; continue yourself.",
      );
    }
  };

  // "Fill this step" from the new-step banner: map and fill as soon as settings have loaded.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoRun && settings && !paused && !autoStarted.current) {
      autoStarted.current = true;
      void run();
    }
  });

  const fillAll = () =>
    guarded(async () => {
      await send(rows.map((r) => itemFor(r)));
      await tryAdvance(rows, confirmed);
    });
  const fillOne = (row: Row) =>
    guarded(
      async () => void (await send([itemFor(row, { confirmed: confirmed.has(row.field.id) })])),
    );
  const confirm = (row: Row) =>
    guarded(async () => {
      const nextConfirmed = new Set(confirmed).add(row.field.id);
      setConfirmed(nextConfirmed);
      await send([{ ...itemFor(row, { confirmed: true }), apply: false }]);
      await tryAdvance(rows, nextConfirmed);
    });
  const commitEdit = (row: Row, value: FillDecision["value"]) =>
    guarded(async () => {
      setEdited((e) => ({ ...e, [row.field.id]: value }));
      setConfirmed((c) => new Set(c).add(row.field.id));
      await send([toFillItem(row, { overwrite: true, confirmed: true, valueOverride: value })]);
    });
  const flash = (row: Row) =>
    void chrome.runtime.sendMessage({
      type: "flash",
      fieldId: row.field.id,
      frameId: row.field.frameId,
      ...(tabId !== undefined ? { tabId } : {}),
    });
  const clear = () =>
    guarded(async () => {
      await chrome.runtime.sendMessage({
        type: "clear-highlights",
        ...(tabId !== undefined ? { tabId } : {}),
      });
    });

  const filledIds = new Set(
    Object.values(results)
      .filter((r) => r.status === "filled")
      .map((r) => r.fieldId),
  );
  const counts = countRows(rows, filledIds, confirmed);
  const dry = settings?.dryRun === true;
  const manual = settings !== undefined && !settings.autoFillHighConfidence && !dry;

  return (
    <section aria-label="Fill" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnCls}
          disabled={busy || !settings || paused}
          onClick={() => void run()}
        >
          {plan ? "Re-map" : dry ? "Map (dry run)" : "Map & fill"}
        </button>
        {plan && manual && (
          <button type="button" className={btn2Cls} disabled={busy} onClick={() => void fillAll()}>
            Fill all
          </button>
        )}
        {plan && (
          <button type="button" className={btn2Cls} disabled={busy} onClick={() => void clear()}>
            Clear highlights
          </button>
        )}
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
          />
          Overwrite filled fields
        </label>
      </div>
      {busy && <p aria-live="polite">{status ?? "Working…"}</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {advanceNote && <Notice kind="ok">{advanceNote}</Notice>}
      {dry && <Notice kind="ok">Dry run: the plan is shown but the page is never touched.</Notice>}

      {plan && (
        <>
          <p aria-live="polite">
            {counts.filled} filled · {counts.review} to review · {counts.missing} missing ·{" "}
            {plan.tokensIn + plan.tokensOut} tokens
          </p>
          <ol className="space-y-1" aria-label="Review">
            {rows.map((row) => {
              const id = row.field.id;
              const res = results[id];
              const value = id in edited ? edited[id]! : row.decision.value;
              const badge = BADGE[row.state];
              const isConfirmed = confirmed.has(id);
              const written = res?.status === "filled";
              return (
                <li key={id} className="rounded border border-neutral-200 p-2 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="text-left font-medium underline decoration-dotted"
                      onClick={() => flash(row)}
                    >
                      {row.field.label || "(no label)"}
                    </button>
                    <span className={`rounded px-1 ${badge.cls}`}>
                      {row.state === "confirm" && isConfirmed ? "Confirmed" : badge.text}
                    </span>
                    {row.decision.sensitive && (
                      <span className="rounded bg-amber-100 px-1 text-amber-800">sensitive</span>
                    )}
                    {row.decision.value !== null && (
                      <>
                        <span className="rounded bg-neutral-100 px-1">
                          {Math.round(row.decision.confidence * 100)}%
                        </span>
                        <span className="rounded bg-neutral-100 px-1">{row.decision.source}</span>
                      </>
                    )}
                  </div>
                  {row.field.type !== "file" &&
                    row.field.type !== "checkbox" &&
                    !dry &&
                    (row.field.options &&
                    row.field.type !== "checkbox_group" &&
                    row.field.type !== "multiselect" ? (
                      <select
                        aria-label={`Value for ${row.field.label}`}
                        className="w-full rounded border border-neutral-300 px-2 py-1"
                        value={typeof value === "string" ? value : ""}
                        onChange={(e) => e.target.value && void commitEdit(row, e.target.value)}
                      >
                        <option value="">(choose)</option>
                        {row.field.options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        aria-label={`Value for ${row.field.label}`}
                        className="w-full rounded border border-neutral-300 px-2 py-1"
                        defaultValue={show(value)}
                        key={`${id}-${show(value)}`}
                        onBlur={(e) => {
                          const next = e.target.value;
                          if (next !== show(value) && next !== "")
                            void commitEdit(
                              row,
                              row.field.type === "checkbox_group" ||
                                row.field.type === "multiselect"
                                ? next
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                : next,
                            );
                        }}
                      />
                    ))}
                  {(dry || row.field.type === "file" || row.field.type === "checkbox") && (
                    <p>{show(value) || <em className="text-neutral-500">(none)</em>}</p>
                  )}
                  {row.decision.note && <p className="text-neutral-600">{row.decision.note}</p>}
                  {res && res.status !== "filled" && res.status !== "highlighted" && (
                    <p className="text-red-700">
                      {res.status === "skipped_filled"
                        ? "Skipped: already has a value"
                        : (res.detail ?? res.status)}
                    </p>
                  )}
                  {!dry && row.decision.value !== null && (
                    <div className="flex gap-2">
                      {!written && (
                        <button
                          type="button"
                          className={btn2Cls}
                          disabled={busy}
                          onClick={() => void fillOne(row)}
                        >
                          Fill
                        </button>
                      )}
                      {written && row.state === "confirm" && !isConfirmed && (
                        <button
                          type="button"
                          className={btnCls}
                          disabled={busy}
                          onClick={() => void confirm(row)}
                        >
                          Confirm
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
