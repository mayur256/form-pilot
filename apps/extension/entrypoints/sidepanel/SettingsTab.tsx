import { useEffect, useState } from "react";
import type { Settings } from "@job-autofill/shared";
import { describeApiError, type Api } from "../../src/api";
import { Field, Notice, btnCls, inputCls } from "./ui";

type NumberKey =
  | "temperature"
  | "confidenceThreshold"
  | "maxFreeTextWords"
  | "maxTokensPerApplication"
  | "maxTokensPerDay";
type BoolKey = "autoFillHighConfidence" | "autoAdvanceSteps" | "dryRun" | "useCache";

const NUMBERS: { key: NumberKey; label: string; step: number }[] = [
  { key: "temperature", label: "Temperature", step: 0.1 },
  { key: "confidenceThreshold", label: "Confidence threshold (below = review)", step: 0.05 },
  { key: "maxFreeTextWords", label: "Max free-text words", step: 10 },
  { key: "maxTokensPerApplication", label: "Token cap per application", step: 1000 },
  { key: "maxTokensPerDay", label: "Token cap per day", step: 10000 },
];
const BOOLS: { key: BoolKey; label: string }[] = [
  { key: "autoFillHighConfidence", label: "Auto-fill high-confidence fields" },
  { key: "autoAdvanceSteps", label: "Auto-advance steps (never clicks Submit)" },
  { key: "dryRun", label: "Dry run (compute plan, don't touch the page)" },
  { key: "useCache", label: "Use mapping cache" },
];

export function SettingsTab({ api }: { api: Api }) {
  const [s, setS] = useState<Settings | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.getSettings().then(setS, (e) => setError(describeApiError(e)));
  }, [api]);

  if (!s) return error ? <Notice kind="error">{error}</Notice> : <p>Loading…</p>;
  const patch = (p: Partial<Settings>) => {
    setSaved(false);
    setS({ ...s, ...p });
  };
  const save = () =>
    api.putSettings(s).then(
      (n) => {
        setS(n);
        setError(undefined);
        setSaved(true);
      },
      (e) => setError(describeApiError(e)),
    );

  return (
    <div className="space-y-3">
      {error && <Notice kind="error">{error}</Notice>}
      {saved && <Notice kind="ok">Settings saved.</Notice>}
      <Field label="Mapping model" id="mappingModel">
        <input
          id="mappingModel"
          className={inputCls}
          value={s.mappingModel}
          onChange={(e) => patch({ mappingModel: e.target.value })}
        />
      </Field>
      <Field label="Writing model" id="writingModel">
        <input
          id="writingModel"
          className={inputCls}
          value={s.writingModel}
          onChange={(e) => patch({ writingModel: e.target.value })}
        />
      </Field>
      {NUMBERS.map(({ key, label, step }) => (
        <Field key={key} label={label} id={key}>
          <input
            id={key}
            type="number"
            step={step}
            className={inputCls}
            value={s[key]}
            onChange={(e) => patch({ [key]: Number(e.target.value) })}
          />
        </Field>
      ))}
      <Field label="EEO / demographic questions" id="fillEEO">
        <select
          id="fillEEO"
          className={inputCls}
          value={s.fillEEO}
          onChange={(e) => patch({ fillEEO: e.target.value as Settings["fillEEO"] })}
        >
          <option value="decline">Decline to answer</option>
          <option value="skip">Skip</option>
          <option value="answer_bank">Use answer bank</option>
        </select>
      </Field>
      {BOOLS.map(({ key, label }) => (
        <label key={key} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={s[key]}
            onChange={(e) => patch({ [key]: e.target.checked })}
          />
          {label}
        </label>
      ))}
      <button type="button" className={btnCls} onClick={() => void save()}>
        Save settings
      </button>
    </div>
  );
}
