import { useCallback, useEffect, useState } from "react";
import { isSensitiveAnswerKey, type Answer, type AnswerInput } from "@job-autofill/shared";
import { describeApiError, type Api } from "../../src/api";
import { linesToList } from "../../src/profile-form";
import { Notice, btn2Cls, btnCls, inputCls } from "./ui";

const KINDS: AnswerInput["kind"][] = ["fact", "preference", "template"];
const EMPTY: AnswerInput = { key: "", question: "", aliases: [], value: "", kind: "fact" };

function AnswerRow({
  answer,
  api,
  onChange,
  onError,
}: {
  answer: Answer;
  api: Api;
  onChange: () => void;
  onError: (m: string) => void;
}) {
  const [draft, setDraft] = useState<AnswerInput>(answer);
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify({
      key: answer.key,
      question: answer.question,
      aliases: answer.aliases,
      value: answer.value,
      kind: answer.kind,
    });
  const guard = (fn: () => Promise<void>) =>
    fn().then(onChange, (e) => onError(describeApiError(e)));

  return (
    <li className="space-y-1 rounded border border-neutral-200 p-2">
      <div className="flex items-center gap-2">
        <code className="font-semibold">{answer.key}</code>
        {isSensitiveAnswerKey(answer.key) && (
          <span className="rounded bg-amber-100 px-1 text-amber-800">sensitive</span>
        )}
      </div>
      <p className="text-neutral-600">{answer.question}</p>
      {draft.kind === "template" ? (
        <textarea
          aria-label={`Value for ${answer.key}`}
          rows={4}
          className={inputCls}
          value={draft.value}
          onChange={(e) => setDraft({ ...draft, value: e.target.value })}
        />
      ) : (
        <input
          aria-label={`Value for ${answer.key}`}
          className={inputCls}
          value={draft.value}
          onChange={(e) => setDraft({ ...draft, value: e.target.value })}
        />
      )}
      <input
        aria-label={`Aliases for ${answer.key}`}
        className={inputCls}
        placeholder="Other wordings, comma separated"
        value={draft.aliases.join(", ")}
        onChange={(e) =>
          setDraft({
            ...draft,
            aliases: e.target.value
              .split(",")
              .map((a) => a.trim())
              .filter(Boolean),
          })
        }
      />
      <div className="flex gap-2">
        <button
          type="button"
          className={btnCls}
          disabled={!dirty}
          onClick={() => void guard(async () => void (await api.updateAnswer(answer.id, draft)))}
        >
          Save
        </button>
        <button
          type="button"
          className={btn2Cls}
          onClick={() =>
            window.confirm(`Delete "${answer.key}"?`) &&
            void guard(() => api.deleteAnswer(answer.id))
          }
        >
          Delete
        </button>
      </div>
    </li>
  );
}

export function AnswersTab({ api }: { api: Api }) {
  const [answers, setAnswers] = useState<Answer[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [form, setForm] = useState<AnswerInput>(EMPTY);

  const reload = useCallback(
    () =>
      api.listAnswers().then(
        (a) => {
          setAnswers(a);
          setError(undefined);
        },
        (e) => setError(describeApiError(e)),
      ),
    [api],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  const add = () =>
    api.createAnswer(form).then(
      () => {
        setForm(EMPTY);
        return reload();
      },
      (e) => setError(describeApiError(e)),
    );

  return (
    <div className="space-y-3">
      {error && <Notice kind="error">{error}</Notice>}
      {answers === undefined ? (
        <p>Loading…</p>
      ) : (
        <ul className="space-y-2">
          {answers.map((a) => (
            <AnswerRow
              key={`${a.id}:${a.updatedAt}`}
              answer={a}
              api={api}
              onChange={() => void reload()}
              onError={setError}
            />
          ))}
        </ul>
      )}
      <fieldset className="space-y-1 rounded border border-dashed border-neutral-300 p-2">
        <legend className="font-semibold">Add answer</legend>
        <input
          aria-label="New answer key"
          className={inputCls}
          placeholder="key_like_this"
          value={form.key}
          onChange={(e) => setForm({ ...form, key: e.target.value })}
        />
        <input
          aria-label="New answer question"
          className={inputCls}
          placeholder="Representative question"
          value={form.question}
          onChange={(e) => setForm({ ...form, question: e.target.value })}
        />
        <input
          aria-label="New answer value"
          className={inputCls}
          placeholder="Value"
          value={form.value}
          onChange={(e) => setForm({ ...form, value: e.target.value })}
        />
        <input
          aria-label="New answer aliases"
          className={inputCls}
          placeholder="Aliases, comma separated"
          value={form.aliases.join(", ")}
          onChange={(e) =>
            setForm({ ...form, aliases: linesToList(e.target.value.replace(/,/g, "\n")) })
          }
        />
        <select
          aria-label="New answer kind"
          className={inputCls}
          value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value as AnswerInput["kind"] })}
        >
          {KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button
          type="button"
          className={btnCls}
          disabled={!form.key || !form.question}
          onClick={() => void add()}
        >
          Add
        </button>
      </fieldset>
    </div>
  );
}
