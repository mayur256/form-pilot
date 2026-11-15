import { useEffect, useState } from "react";
import type { Profile, ProfileContent } from "@job-autofill/shared";
import { describeApiError, type Api } from "../../src/api";
import {
  formatCertifications,
  formatLanguages,
  formatSkills,
  isIsoMonth,
  linesToList,
  listToLines,
  parseCertifications,
  parseLanguages,
  parseSkills,
  toContent,
} from "../../src/profile-form";
import { Field, Notice, btn2Cls, btnCls, inputCls } from "./ui";

const PERSONAL_FIELDS = [
  "fullName",
  "firstName",
  "lastName",
  "email",
  "phone",
  "city",
  "state",
  "country",
  "postalCode",
  "linkedinUrl",
  "portfolioUrl",
  "githubUrl",
] as const;

export function ProfileTab({ api }: { api: Api }) {
  const [profile, setProfile] = useState<Profile | null | undefined>();
  const [draft, setDraft] = useState<ProfileContent | undefined>();
  const [skills, setSkills] = useState("");
  const [certs, setCerts] = useState("");
  const [langs, setLangs] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const load = (p: Profile | null) => {
    setProfile(p);
    if (!p) return setDraft(undefined);
    const content = toContent(p);
    setDraft(content);
    setSkills(formatSkills(content.skills));
    setCerts(formatCertifications(content.certifications));
    setLangs(formatLanguages(content.languages));
  };

  useEffect(() => {
    api.getProfile().then(load, (e) => setError(describeApiError(e)));
  }, [api]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      await fn();
    } catch (e) {
      setError(describeApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (
      profile &&
      !window.confirm("Parsing replaces your current profile, including edits. Continue?")
    )
      return;
    void run(async () => load(await api.parseResume(file)));
  };

  const save = () =>
    void run(async () => {
      if (!draft) return;
      const bad = [...draft.experience, ...draft.education].some(
        (x) =>
          !isIsoMonth(x.startDate ?? "2000-01") ||
          (x.endDate && x.endDate !== "present" && !isIsoMonth(x.endDate)),
      );
      if (bad) throw new Error("Dates must be YYYY-MM (or 'present' for an end date).");
      const next: ProfileContent = {
        ...draft,
        skills: parseSkills(skills),
        certifications: parseCertifications(certs),
        languages: parseLanguages(langs),
      };
      load(await api.putProfile(next));
      setSaved(true);
    });

  const set = <K extends keyof ProfileContent>(key: K, value: ProfileContent[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <Field label={profile ? "Replace resume (PDF)" : "Upload resume (PDF)"} id="resume">
          <input
            id="resume"
            type="file"
            accept="application/pdf"
            disabled={busy}
            className={inputCls}
            onChange={(e) => {
              upload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </Field>
        <p className="text-neutral-600">The parse is a starting point. Review every field below.</p>
        {busy && <p aria-live="polite">Working…</p>}
      </section>

      {error && <Notice kind="error">{error}</Notice>}
      {saved && <Notice kind="ok">Profile saved.</Notice>}
      {profile === null && (
        <p className="text-neutral-600">No profile yet. Upload your resume to create one.</p>
      )}

      {draft && (
        <>
          <fieldset className="space-y-2">
            <legend className="font-semibold">Personal</legend>
            {PERSONAL_FIELDS.map((k) => (
              <Field key={k} label={k} id={`p-${k}`}>
                <input
                  id={`p-${k}`}
                  className={inputCls}
                  value={draft.personal[k] ?? ""}
                  onChange={(e) => set("personal", { ...draft.personal, [k]: e.target.value })}
                />
              </Field>
            ))}
          </fieldset>

          <Field label="Summary" id="summary">
            <textarea
              id="summary"
              rows={3}
              className={inputCls}
              value={draft.summary}
              onChange={(e) => set("summary", e.target.value)}
            />
          </Field>

          <fieldset className="space-y-3">
            <legend className="font-semibold">Experience</legend>
            {draft.experience.map((x, i) => {
              const patch = (p: Partial<typeof x>) =>
                set(
                  "experience",
                  draft.experience.map((y, j) => (j === i ? { ...y, ...p } : y)),
                );
              return (
                <div key={i} className="space-y-1 rounded border border-neutral-200 p-2">
                  <input
                    aria-label={`Company ${i + 1}`}
                    className={inputCls}
                    placeholder="Company"
                    value={x.company}
                    onChange={(e) => patch({ company: e.target.value })}
                  />
                  <input
                    aria-label={`Title ${i + 1}`}
                    className={inputCls}
                    placeholder="Title"
                    value={x.title}
                    onChange={(e) => patch({ title: e.target.value })}
                  />
                  <div className="flex gap-1">
                    <input
                      aria-label={`Start ${i + 1}`}
                      className={inputCls}
                      placeholder="YYYY-MM"
                      value={x.startDate}
                      onChange={(e) => patch({ startDate: e.target.value })}
                    />
                    <input
                      aria-label={`End ${i + 1}`}
                      className={inputCls}
                      placeholder="YYYY-MM or present"
                      value={x.endDate}
                      onChange={(e) => patch({ endDate: e.target.value })}
                    />
                  </div>
                  <textarea
                    aria-label={`Highlights ${i + 1}`}
                    rows={3}
                    className={inputCls}
                    placeholder="One highlight per line"
                    value={listToLines(x.highlights)}
                    onChange={(e) => patch({ highlights: linesToList(e.target.value) })}
                  />
                  <button
                    type="button"
                    className={btn2Cls}
                    onClick={() =>
                      set(
                        "experience",
                        draft.experience.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className={btn2Cls}
              onClick={() =>
                set("experience", [
                  ...draft.experience,
                  { company: "", title: "", startDate: "", endDate: "present", highlights: [] },
                ])
              }
            >
              Add experience
            </button>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="font-semibold">Education</legend>
            {draft.education.map((x, i) => {
              const patch = (p: Partial<typeof x>) =>
                set(
                  "education",
                  draft.education.map((y, j) => (j === i ? { ...y, ...p } : y)),
                );
              return (
                <div key={i} className="space-y-1 rounded border border-neutral-200 p-2">
                  <input
                    aria-label={`Institution ${i + 1}`}
                    className={inputCls}
                    placeholder="Institution"
                    value={x.institution}
                    onChange={(e) => patch({ institution: e.target.value })}
                  />
                  <input
                    aria-label={`Degree ${i + 1}`}
                    className={inputCls}
                    placeholder="Degree"
                    value={x.degree}
                    onChange={(e) => patch({ degree: e.target.value })}
                  />
                  <input
                    aria-label={`Field of study ${i + 1}`}
                    className={inputCls}
                    placeholder="Field"
                    value={x.field ?? ""}
                    onChange={(e) => patch({ field: e.target.value || undefined })}
                  />
                  <button
                    type="button"
                    className={btn2Cls}
                    onClick={() =>
                      set(
                        "education",
                        draft.education.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className={btn2Cls}
              onClick={() =>
                set("education", [...draft.education, { institution: "", degree: "" }])
              }
            >
              Add education
            </button>
          </fieldset>

          <Field label="Skills (one per line, e.g. TypeScript (6y))" id="skills">
            <textarea
              id="skills"
              rows={4}
              className={inputCls}
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
            />
          </Field>
          <Field label="Certifications (Name | Issuer | YYYY-MM)" id="certs">
            <textarea
              id="certs"
              rows={3}
              className={inputCls}
              value={certs}
              onChange={(e) => setCerts(e.target.value)}
            />
          </Field>
          <Field label="Languages (Name | Proficiency)" id="langs">
            <textarea
              id="langs"
              rows={3}
              className={inputCls}
              value={langs}
              onChange={(e) => setLangs(e.target.value)}
            />
          </Field>

          <button type="button" className={btnCls} disabled={busy} onClick={save}>
            Save profile
          </button>
        </>
      )}
    </div>
  );
}
