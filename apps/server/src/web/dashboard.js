// Owner dashboard (M6). Vanilla JS; every value is written with textContent or .value, never as markup.
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v === undefined || v === null) continue;
    else if (k.includes("-") || k === "style") n.setAttribute(k, v);
    else n[k] = v;
  }
  for (const c of kids.flat())
    if (c !== null && c !== undefined) n.append(c.nodeType ? c : String(c));
  return n;
};
const TOKEN_KEY = "jobAutofillToken";
const getToken = () => {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
};
const setToken = (t) => {
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode */
  }
};

class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}
async function api(path, init = {}) {
  const res = await fetch(path, {
    ...init,
    headers: {
      "X-Autofill-Token": getToken(),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body;
}
const send = (method, body) => ({ method, body: JSON.stringify(body) });

let msgTimer;
function say(text, bad = false) {
  const m = $("#msg");
  m.textContent = text;
  m.className = bad ? "bad" : "ok";
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => {
    m.textContent = "";
  }, 4000);
}
const fail = (e) => {
  if (e instanceof ApiError && e.status === 401) {
    setToken("");
    return showLogin("That token was rejected.");
  }
  say(e.message || "Something went wrong", true);
};

const fmt = (n) => Number(n || 0).toLocaleString();
const usd = (v) => (v === null || v === undefined ? "n/a" : `$${v.toFixed(4)}`);
const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? iso : d.toLocaleString();
};

// ── Overview ────────────────────────────────────────────────────────────────
async function overview(view) {
  const [stats, apps] = await Promise.all([api("/stats"), api("/applications")]);
  const pct = stats.dailyCap ? Math.round((stats.tokensToday / stats.dailyCap) * 100) : 0;
  const totalIn = stats.byPurpose.reduce((s, p) => s + p.tokensIn, 0);
  const totalOut = stats.byPurpose.reduce((s, p) => s + p.tokensOut, 0);
  const priced = stats.pricing.inPerM > 0 || stats.pricing.outPerM > 0;
  view.append(
    el(
      "div",
      { class: "cards" },
      card(
        "Tokens today",
        `${fmt(stats.tokensToday)} / ${fmt(stats.dailyCap)}`,
        `${pct}% of the daily cap`,
      ),
      card("Tokens all time", fmt(totalIn + totalOut), `${fmt(totalIn)} in, ${fmt(totalOut)} out`),
      card("Applications", fmt(apps.length), "most recent 200"),
      card("Mapping cache", `${fmt(stats.cache.entries)} entries`, `${fmt(stats.cache.hits)} hits`),
      card("Corrections", fmt(stats.corrections), "edits you made to proposed values"),
    ),
    !priced
      ? el(
          "p",
          { class: "mut" },
          "Cost is not estimated: set TOKEN_PRICE_IN_PER_M and TOKEN_PRICE_OUT_PER_M in apps/server/.env to see dollar figures.",
        )
      : null,
    el("h2", {}, "Applications"),
    table(
      ["When", "Company / role", "Site", "Filled", "Corrected", "Tokens", "Est. cost"],
      apps.map((a) => [
        when(a.startedAt),
        [a.company, a.role].filter(Boolean).join(" · ") || "(unknown)",
        a.domain,
        `${a.fieldsFilled}/${a.fieldsTotal}`,
        a.fieldsCorrected,
        fmt(a.tokensIn + a.tokensOut),
        usd(a.estimatedCostUsd),
      ]),
      [3, 4, 5, 6],
    ),
    el("h2", {}, "Last 14 days"),
    table(
      ["Day", "Calls", "Tokens in", "Tokens out", "Est. cost"],
      stats.days.map((d) => [
        d.day,
        d.calls,
        fmt(d.tokensIn),
        fmt(d.tokensOut),
        usd(d.estimatedCostUsd),
      ]),
      [1, 2, 3],
    ),
    el("h2", {}, "By purpose"),
    table(
      ["Purpose", "Model", "Calls", "Tokens in", "Tokens out"],
      stats.byPurpose.map((p) => [p.purpose, p.model, p.calls, fmt(p.tokensIn), fmt(p.tokensOut)]),
      [2, 3, 4],
    ),
  );
}
const card = (title, big, small) =>
  el(
    "div",
    { class: "card" },
    el("span", { class: "mut" }, title),
    el("b", {}, big),
    el("span", { class: "mut" }, small),
  );
function table(head, rows, numeric = []) {
  const t = el(
    "table",
    {},
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        head.map((h, i) => el("th", { class: numeric.includes(i) ? "n" : "" }, h)),
      ),
    ),
  );
  const body = el("tbody", {});
  if (!rows.length)
    body.append(el("tr", {}, el("td", { colSpan: head.length, class: "mut" }, "Nothing yet.")));
  for (const r of rows)
    body.append(
      el(
        "tr",
        {},
        r.map((c, i) => el("td", { class: numeric.includes(i) ? "n" : "" }, c)),
      ),
    );
  t.append(body);
  return el("div", { class: "scroll" }, t);
}

// ── Answer bank ─────────────────────────────────────────────────────────────
const KINDS = ["fact", "preference", "template"];
async function answers(view) {
  const list = await api("/answers");
  view.append(
    el(
      "p",
      { class: "mut" },
      "Empty values are never guessed: a question with no answer is left for you. Keys are lowercase letters, digits and underscores.",
    ),
  );
  const wrap = el("div", {});
  view.append(
    wrap,
    el("h2", {}, "Add an answer"),
    editor({ key: "", question: "", aliases: [], value: "", kind: "fact" }, null),
  );
  for (const a of list) wrap.append(editor(a, a.id));
}
function editor(a, id) {
  const key = el("input", { value: a.key, size: 24, disabled: false, "aria-label": "Key" });
  const question = el("input", { value: a.question, size: 48, "aria-label": "Question" });
  const kind = el(
    "select",
    { "aria-label": "Kind" },
    KINDS.map((k) => el("option", { value: k, selected: k === a.kind }, k)),
  );
  const aliases = el("input", { value: a.aliases.join(", "), size: 48, "aria-label": "Aliases" });
  const value = el("textarea", { value: a.value, "aria-label": "Value" });
  const body = () => ({
    key: key.value.trim(),
    question: question.value.trim(),
    kind: kind.value,
    value: value.value,
    aliases: aliases.value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  });
  const save = async () => {
    try {
      if (id) await api(`/answers/${id}`, send("PUT", body()));
      else await api("/answers", send("POST", body()));
      say(id ? "Saved" : "Added");
      if (!id) go("answers");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) say("That key already exists", true);
      else fail(e);
    }
  };
  const del = async () => {
    if (!confirm(`Delete "${a.key}"?`)) return;
    try {
      await api(`/answers/${id}`, { method: "DELETE" });
      say("Deleted");
      go("answers");
    } catch (e) {
      fail(e);
    }
  };
  return el(
    "div",
    { class: "answer" },
    el("div", { class: "row" }, el("label", {}, "Key"), key, kind),
    el("div", { class: "row" }, el("label", {}, "Question"), question),
    el("div", { class: "row" }, el("label", {}, "Aliases"), aliases),
    el("div", { class: "row" }, el("label", {}, "Value"), value),
    el(
      "div",
      { class: "row" },
      el("button", { class: "primary", onclick: save }, id ? "Save" : "Add"),
      id ? el("button", { class: "danger", onclick: del }, "Delete") : null,
    ),
  );
}

// ── Settings ────────────────────────────────────────────────────────────────
const SETTING_FIELDS = [
  ["mappingModel", "Mapping model", "text"],
  ["writingModel", "Writing model", "text"],
  ["temperature", "Temperature (0–1)", "number"],
  ["confidenceThreshold", "Confidence threshold (0–1)", "number"],
  ["autoFillHighConfidence", "Fill automatically after mapping", "bool"],
  ["autoAdvanceSteps", "Click Next when a step is complete", "bool"],
  ["dryRun", "Dry run (never touch the page)", "bool"],
  ["useCache", "Use the mapping cache", "bool"],
  ["maxFreeTextWords", "Max words per written answer", "number"],
  ["fillEEO", "EEO / demographic questions", "eeo"],
  ["maxTokensPerApplication", "Token cap per application", "number"],
  ["maxTokensPerDay", "Token cap per day", "number"],
];
async function settings(view) {
  const s = await api("/settings");
  const inputs = {};
  const form = el("div", {});
  for (const [k, label, kind] of SETTING_FIELDS) {
    const input =
      kind === "bool"
        ? el("input", { type: "checkbox", checked: !!s[k] })
        : kind === "eeo"
          ? el(
              "select",
              {},
              ["skip", "decline", "answer_bank"].map((o) =>
                el("option", { value: o, selected: o === s[k] }, o),
              ),
            )
          : el("input", {
              type: kind === "number" ? "number" : "text",
              step: kind === "number" ? "any" : undefined,
              value: s[k],
              size: 36,
            });
    input.setAttribute("aria-label", label);
    inputs[k] = input;
    form.append(
      el("div", { class: "row" }, el("label", { style: "min-width:260px" }, label), input),
    );
  }
  const save = async () => {
    const next = { ...s };
    for (const [k, , kind] of SETTING_FIELDS)
      next[k] =
        kind === "bool"
          ? inputs[k].checked
          : kind === "number"
            ? Number(inputs[k].value)
            : inputs[k].value;
    try {
      await api("/settings", send("PUT", next));
      say("Settings saved");
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) say("A value is out of range", true);
      else fail(e);
    }
  };
  view.append(form, el("button", { class: "primary", onclick: save }, "Save settings"));
}

// ── Corrections ─────────────────────────────────────────────────────────────
async function corrections(view) {
  const rows = await api("/corrections");
  view.append(
    el(
      "p",
      { class: "mut" },
      "Values you changed after a fill. Stored only in the local database.",
    ),
    table(
      ["When", "Site", "Question", "Was", "Now"],
      rows.map((c) => [when(c.createdAt), c.domain, c.label, c.oldValue ?? "(empty)", c.newValue]),
    ),
  );
}

// ── Shell ───────────────────────────────────────────────────────────────────
const TABS = { overview, answers, settings, corrections };
let current = "overview";
async function go(tab) {
  current = tab;
  for (const b of document.querySelectorAll("nav button"))
    b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  const view = $("#view");
  view.replaceChildren();
  try {
    await TABS[tab](view);
  } catch (e) {
    fail(e);
  }
}
function showLogin(err = "") {
  $("#app").classList.add("hidden");
  $("#login").classList.remove("hidden");
  $("#loginErr").textContent = err;
}
function showApp() {
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  return go(current);
}

$("#tokGo").addEventListener("click", async () => {
  setToken($("#tok").value.trim());
  $("#tok").value = "";
  try {
    await api("/stats");
    showApp();
  } catch (e) {
    setToken("");
    showLogin(
      e.status === 401 ? "That token was rejected." : `Could not reach the server (${e.message}).`,
    );
  }
});
$("#tok").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#tokGo").click();
});
$("#signOut").addEventListener("click", () => {
  setToken("");
  showLogin();
});
for (const b of document.querySelectorAll("nav button"))
  b.addEventListener("click", () => go(b.dataset.tab));
if (getToken()) void showApp();
else showLogin();
