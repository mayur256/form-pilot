// @vitest-environment happy-dom
import { FieldRecordSchema, type FieldRecord } from "@job-autofill/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { ElementRegistry, scanFrame } from "./index";
import { isPlaceholderOption } from "./options";

const registry = new ElementRegistry();

function scan(html: string): FieldRecord[] {
  document.body.innerHTML = html;
  const { fields } = scanFrame({ frameId: 0, registry, checkSize: false });
  for (const f of fields) FieldRecordSchema.parse(f); // every record satisfies the shared schema
  return fields;
}
const by = (fields: FieldRecord[], label: string) => {
  const f = fields.find((x) => x.label === label);
  if (!f) throw new Error(`no field "${label}" in ${JSON.stringify(fields.map((x) => x.label))}`);
  return f;
};

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("label resolution order (SPEC §6.2)", () => {
  it("1 aria-labelledby beats everything", () => {
    const f = scan(
      `<span id="a">Legal</span><span id="b">name</span><label for="x">Ignored</label><input id="x" aria-labelledby="a b" aria-label="no">`,
    );
    expect(f[0]?.label).toBe("Legal name");
  });
  it("2 label[for] and wrapping labels, without absorbing option text", () => {
    const f = scan(`<label for="e">Email address *</label><input id="e" type="email">
      <label>Country <select name="c"><option value="">Select…</option><option>India</option></select></label>`);
    expect(by(f, "Email address")).toMatchObject({ required: true, type: "email" });
    expect(by(f, "Country").options).toEqual(["India"]);
  });
  it("3 aria-label, 5 title", () => {
    const f = scan(`<input aria-label="Phone number"><input title="Postal code">`);
    expect(f.map((x) => x.label)).toEqual(["Phone number", "Postal code"]);
  });
  it("6 preceding text, bounded to the field's own block", () => {
    const f = scan(
      `<div><div>Years of experience</div><input name="y"></div><div><p>Notice period</p><div><input name="n"></div></div>`,
    );
    expect(f.map((x) => x.label)).toEqual(["Years of experience", "Notice period"]);
  });
  it("does not steal the previous field's label", () => {
    const f = scan(`<div>Full name</div><input name="a"><input name="b_c">`);
    expect(f[0]?.label).toBe("Full name");
    expect(f[1]?.label).toBe("b c"); // falls to name, not "Full name"
  });
  it("7 placeholder (kept as hint) and 8 de-camelled name as last resort", () => {
    const f = scan(
      `<input placeholder="LinkedIn profile URL"><input name="portfolioUrl"><input id=":r3:">`,
    );
    expect(f[0]).toMatchObject({ label: "LinkedIn profile URL", hint: "LinkedIn profile URL" });
    expect(f[1]?.label).toBe("portfolio url");
    expect(f[2]?.label).toBe(""); // generated id says nothing; still extracted for the LLM
  });
  it("detects required from attr, aria-required and a star in the label", () => {
    const f = scan(
      `<label>A <input name="a" required></label><label>B <input name="b" aria-required="true"></label><label>C <span>*</span><input name="c"></label><label>D <input name="d"></label>`,
    );
    expect(f.map((x) => x.required)).toEqual([true, true, true, false]);
  });
});

describe("signals (SPEC §6.2.1)", () => {
  it("captures name, id, autocomplete, aria, helper, section and maxLength", () => {
    const [f] = scan(`<h2>Contact details</h2>
      <label for="ph">Mobile</label><input id="ph" name="phone_number" type="tel" autocomplete="section-a shipping tel" maxlength="15"
        aria-describedby="h1" aria-haspopup="false" role="textbox"><span id="h1">Include country code</span>`);
    expect(f).toMatchObject({
      label: "Mobile",
      type: "tel",
      name: "phone_number",
      htmlId: "ph",
      autocomplete: "tel",
      helper: "Include country code",
      section: "Contact details",
      maxLength: 15,
      aria: { role: "textbox", "aria-haspopup": "false" },
    });
  });
  it("ignores autocomplete on/off and never copies free-form attributes", () => {
    const [f] = scan(
      `<label>X <input name="x" autocomplete="off" data-secret="hunter2" class="foo"></label>`,
    );
    expect(f?.autocomplete).toBeUndefined();
    expect(JSON.stringify(f)).not.toContain("hunter2");
  });
  it("uses a fieldset legend as the section for ungrouped fields", () => {
    const f = scan(
      `<h2>Application</h2><fieldset><legend>Address</legend><label>City <input name="city"></label></fieldset>`,
    );
    expect(f[0]?.section).toBe("Address");
  });
  it("takes helper text from an adjacent hint element", () => {
    const [f] = scan(`<label>Salary <input name="s"></label><small>Annual, in USD</small>`);
    expect(f?.helper).toBe("Annual, in USD");
  });
});

describe("types, options and grouping", () => {
  it("maps native input types and textarea/select", () => {
    const f =
      scan(`<label>E <input type="email" name="e"></label><label>U <input type="url" name="u"></label><label>N <input type="number" name="n"></label>
      <label>D <input type="date" name="d"></label><label>T <textarea name="t"></textarea></label><label>M <select multiple name="m"><option>A</option></select></label>
      <label>F <input type="file" name="f"></label>`);
    expect(f.map((x) => x.type)).toEqual([
      "email",
      "url",
      "number",
      "date",
      "textarea",
      "multiselect",
      "file",
    ]);
  });
  it("excludes hidden, submit, button, password, disabled controls", () => {
    const f = scan(
      `<input type="hidden" name="h"><input type="submit"><input type="button"><input type="password" name="p"><input name="d" disabled aria-label="D"><input aria-label="Keep">`,
    );
    expect(f.map((x) => x.label)).toEqual(["Keep"]);
  });
  it("skips placeholder options and keeps meaningful ones", () => {
    const [f] = scan(
      `<label>Degree <select name="d"><option value="">-- Select --</option><option value="">No preference</option><option>B.Tech</option><option disabled hidden>x</option></select></label>`,
    );
    expect(f?.options).toEqual(["No preference", "B.Tech"]);
    expect(isPlaceholderOption("Please select", "")).toBe(true);
    expect(isPlaceholderOption("Select", "x")).toBe(false);
  });
  it("groups same-name radios into one question with option labels", () => {
    const f = scan(`<fieldset><legend>Are you authorized to work here? *</legend>
      <label><input type="radio" name="auth" value="y"> Yes</label><label><input type="radio" name="auth" value="n"> No</label></fieldset>`);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      label: "Are you authorized to work here?",
      type: "radio",
      options: ["Yes", "No"],
      required: true,
    });
    expect(registry.members(f[0]!.id)).toHaveLength(2);
  });
  it("finds the question label for radios without a fieldset", () => {
    const [f] = scan(
      `<div class="q"><label>Willing to relocate?</label><div><input type="radio" name="r" id="r1"><label for="r1">Yes</label><input type="radio" name="r" id="r2"><label for="r2">No</label></div></div>`,
    );
    expect(f).toMatchObject({ label: "Willing to relocate?", options: ["Yes", "No"] });
  });
  it("handles inline option text with no <label>", () => {
    const [f] = scan(
      `<p>Work mode</p><div><input type="radio" name="w" value="remote"> Remote <input type="radio" name="w" value="onsite"> Onsite</div>`,
    );
    expect(f?.options).toEqual(["Remote", "Onsite"]);
  });
  it("groups same-name checkboxes; leaves a lone consent checkbox single", () => {
    const f =
      scan(`<fieldset><legend>Which languages?</legend><label><input type="checkbox" name="l" value="a"> Python</label><label><input type="checkbox" name="l" value="b"> Go</label></fieldset>
      <label><input type="checkbox" name="agree"> I agree to the privacy policy</label>`);
    expect(f.map((x) => [x.label, x.type])).toEqual([
      ["Which languages?", "checkbox_group"],
      ["I agree to the privacy policy", "checkbox"],
    ]);
    expect(f[0]?.options).toEqual(["Python", "Go"]);
  });
  it("treats ≥2 differently-named checkboxes under one legend as a group", () => {
    const f = scan(
      `<fieldset><legend>Race (select all)</legend><label><input type="checkbox" name="a"> A</label><label><input type="checkbox" name="b"> B</label></fieldset>`,
    );
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ type: "checkbox_group", options: ["A", "B"] });
  });
  it("does not merge same-name radios from different forms", () => {
    const f = scan(
      `<form><label><input type="radio" name="x" value="1"> One</label></form><form><label><input type="radio" name="x" value="2"> Two</label></form>`,
    );
    expect(f).toHaveLength(2);
  });
  it("records current values (selected option, checked radio, typed text)", () => {
    const f =
      scan(`<label>Name <input name="n" value="Jane"></label><label>C <select name="c"><option>A</option><option selected>B</option></select></label>
      <fieldset><legend>Q</legend><label><input type="radio" name="q" checked> Yes</label><label><input type="radio" name="q"> No</label></fieldset>`);
    expect(f.map((x) => x.currentValue)).toEqual(["Jane", "B", "Yes"]);
  });
});

describe("custom widgets", () => {
  it("extracts ARIA comboboxes with lazy options, and picks up already-rendered listbox options", () => {
    const f =
      scan(`<label id="l1">Country</label><input role="combobox" aria-labelledby="l1" aria-controls="lb" aria-expanded="false">
      <ul id="lb" role="listbox"><li role="option">India</li><li role="option">Canada</li></ul>
      <label id="l2">Source</label><input role="combobox" aria-labelledby="l2" aria-expanded="false">`);
    const combos = f.filter((x) => x.type === "combobox");
    expect(combos.map((x) => x.label)).toEqual(["Country", "Source"]);
    expect(combos[0]?.options).toEqual(["India", "Canada"]);
    expect(combos[1]?.options).toBeUndefined();
  });
  it("treats a container role=combobox as the field, not its inner textbox", () => {
    const f = scan(`<div role="combobox" aria-label="Skills"><input type="text"></div>`);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ label: "Skills", type: "combobox" });
  });
  it("extracts role=radiogroup, role=checkbox and contenteditable", () => {
    const f =
      scan(`<div role="radiogroup" aria-label="Remote?"><div role="radio" aria-checked="true">Yes</div><div role="radio" aria-checked="false">No</div></div>
      <div role="checkbox" aria-label="Subscribe" aria-checked="false"></div>
      <div contenteditable="true" aria-label="Cover letter"></div>`);
    expect(f.map((x) => [x.label, x.type])).toEqual([
      ["Remote?", "radio"],
      ["Subscribe", "checkbox"],
      ["Cover letter", "richtext"],
    ]);
    expect(f[0]).toMatchObject({ options: ["Yes", "No"], currentValue: "Yes" });
  });
  it("reads datalist options as combobox options", () => {
    const [f] = scan(
      `<label>City <input name="c" list="cities"></label><datalist id="cities"><option value="Pune"><option value="Delhi"></datalist>`,
    );
    expect(f).toMatchObject({ type: "combobox", options: ["Pune", "Delhi"] });
  });
});

describe("visibility and shadow DOM", () => {
  it("skips display:none, visibility:hidden and aria-hidden subtrees", () => {
    const f =
      scan(`<input aria-label="A" style="display:none"><div style="display:none"><input aria-label="B"></div>
      <input aria-label="C" style="visibility:hidden"><div aria-hidden="true"><input aria-label="D"></div><input aria-label="Shown">`);
    expect(f.map((x) => x.label)).toEqual(["Shown"]);
  });
  it("keeps file inputs hidden behind a styled button, but not inside a hidden step", () => {
    const f = scan(
      `<label for="cv">Upload CV</label><input id="cv" type="file" style="display:none"><div style="display:none"><input type="file" aria-label="Hidden step"></div>`,
    );
    expect(f.map((x) => x.label)).toEqual(["Upload CV"]);
  });
  it("keeps custom-styled radios whose native input is invisible but label is visible", () => {
    const f = scan(
      `<fieldset><legend>Pick</legend><label><input type="radio" name="p" style="visibility:hidden"> One</label></fieldset>`,
    );
    expect(f).toHaveLength(1);
  });
  it("walks open shadow roots in document order, nested", () => {
    document.body.innerHTML = `<input aria-label="First"><div id="host"></div><input aria-label="Last">`;
    const r1 = document.getElementById("host")!.attachShadow({ mode: "open" });
    r1.innerHTML = `<label>Inside <input name="in"></label><div id="inner"></div>`;
    r1.getElementById("inner")!.attachShadow({ mode: "open" }).innerHTML =
      `<input aria-label="Deep">`;
    const { fields } = scanFrame({ frameId: 0, registry, checkSize: false });
    expect(fields.map((x) => x.label)).toEqual(["First", "Inside", "Deep", "Last"]);
  });
  it("counts custom elements with an unreadable shadow root", () => {
    class Closed extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: "closed" }).innerHTML = `<input aria-label="Secret">`;
      }
    }
    customElements.define("closed-box", Closed);
    document.body.innerHTML = `<closed-box></closed-box>`;
    const res = scanFrame({ frameId: 0, registry, checkSize: false });
    expect(res.fields).toHaveLength(0);
    expect(res.unreadableShadowHosts).toBe(1);
  });
});

describe("ids, registry", () => {
  it("assigns frame-scoped ids in document order and registers live elements", () => {
    document.body.innerHTML = `<input aria-label="A"><input aria-label="B">`;
    const { fields } = scanFrame({ frameId: 7, registry, checkSize: false });
    expect(fields.map((f) => f.id)).toEqual(["f7_1", "f7_2"]);
    expect(registry.get("f7_2")).toBe(document.querySelectorAll("input")[1]);
  });
  it("clears the registry on re-scan", () => {
    document.body.innerHTML = `<input aria-label="A">`;
    scanFrame({ frameId: 0, registry, checkSize: false });
    document.body.innerHTML = ``;
    scanFrame({ frameId: 0, registry, checkSize: false });
    expect(registry.size).toBe(0);
  });
  it("never puts HTML in a record", () => {
    const f = scan(`<label>Name <b>bold</b><input name="n" value="x"></label>`);
    expect(JSON.stringify(f)).not.toMatch(/<[a-z]/i);
  });
});

describe("popups and button triggers", () => {
  it("does not report a combobox's popup listbox as its own field", () => {
    const f =
      scan(`<label id="l">Skills</label><input role="combobox" aria-labelledby="l" aria-controls="menu" aria-expanded="true">
      <div id="menu" role="listbox"><div role="option">A</div><div role="option">B</div></div>
      <div role="listbox" aria-label="Standalone list" aria-multiselectable="true"><div role="option">X</div></div>`);
    expect(f.map((x) => [x.label, x.type])).toEqual([
      ["Skills", "combobox"],
      ["Standalone list", "multiselect"],
    ]);
    expect(f[0]?.options).toEqual(["A", "B"]);
  });
  it("treats button[aria-haspopup=listbox] as a dropdown field, ignoring its placeholder text as a value", () => {
    const f =
      scan(`<label for="c">Country<abbr title="required">*</abbr></label><button id="c" type="button" aria-haspopup="listbox">Select One</button>
      <label for="p">Phone type</label><button id="p" type="button" aria-haspopup="listbox">Mobile</button><button type="button">Save and Continue</button>`);
    expect(f.map((x) => [x.label, x.type, x.required, x.currentValue])).toEqual([
      ["Country", "combobox", true, undefined],
      ["Phone type", "combobox", false, "Mobile"],
    ]);
  });
});

describe("scanning is strictly read-only (rule 1)", () => {
  it("does not mutate the DOM, change values, move focus or dispatch any event", () => {
    document.body.innerHTML = `<form><label>Name <input name="n" value="Jane"></label><label><input type="checkbox" name="c" checked> Agree</label>
      <select name="s"><option>A</option><option selected>B</option></select><button type="submit">Submit application</button></form>`;
    const before = document.body.innerHTML;
    const events: string[] = [];
    for (const type of ["click", "input", "change", "focus", "blur", "submit"]) {
      document.addEventListener(type, () => events.push(type), true);
    }
    const focused = document.activeElement;
    scanFrame({ frameId: 0, registry, checkSize: false });
    expect(document.body.innerHTML).toBe(before);
    expect(document.activeElement).toBe(focused);
    expect(events).toEqual([]);
  });
});

describe("field ids across scans (stale plans must miss, never misfill)", () => {
  it("prefixes ids with the scan epoch and a stale id no longer resolves after a re-scan", () => {
    document.body.innerHTML = `<label>First <input id="a"></label>`;
    const registry = new ElementRegistry();
    const first = scanFrame({ frameId: 0, registry, idPrefix: "s1.", checkSize: false });
    expect(first.fields[0]!.id).toBe("s1.f0_1");
    expect(registry.get("s1.f0_1")).toBe(document.getElementById("a"));

    document.body.innerHTML = `<label>Phone <input id="b"></label>`;
    const second = scanFrame({ frameId: 0, registry, idPrefix: "s2.", checkSize: false });
    expect(second.fields[0]!.id).toBe("s2.f0_1");
    expect(registry.get("s1.f0_1")).toBeUndefined(); // the old plan's id misses
    expect(registry.get("s2.f0_1")).toBe(document.getElementById("b"));
  });

  it("defaults to no prefix so existing callers are unchanged", () => {
    document.body.innerHTML = `<label>First <input></label>`;
    expect(
      scanFrame({ frameId: 3, registry: new ElementRegistry(), checkSize: false }).fields[0]!.id,
    ).toBe("f3_1");
  });
});

describe("placeholder options without an explicit value (most real pages)", () => {
  it("drops `<option>Select…</option>` even though the DOM reports its text as the value", () => {
    document.body.innerHTML = `<label for="c">Country</label><select id="c"><option>Select…</option><option>-- Choose --</option><option>India</option><option>Please select</option><option value="">None selected</option><option>Selectric Ltd</option></select>`;
    const f = scanFrame({ frameId: 0, registry: new ElementRegistry(), checkSize: false })
      .fields[0]!;
    expect(f.options).toEqual(["India", "Selectric Ltd"]);
  });
});

describe("enhanced selects (Select2 and friends)", () => {
  const scan = () => scanFrame({ frameId: 0, registry: new ElementRegistry(), checkSize: false });
  it("extracts a hidden-on-purpose native select when its widget is visible, and nothing else", () => {
    document.body.innerHTML = `
      <label for="n">Notice period</label>
      <select id="n" class="select2-hidden-accessible" aria-hidden="true" tabindex="-1"><option>Select…</option><option>30 days</option></select>
      <span class="select2 select2-container"><span class="select2-selection" role="combobox" tabindex="0"><span role="textbox" aria-readonly="true">Select…</span></span></span>
      <input name="shim" aria-hidden="true" style="opacity:0;position:absolute">
      <div style="display:none"><label for="x">Hidden</label><select id="x"><option>a</option></select></div>
      <select id="plain" aria-hidden="true"><option>b</option></select>`;
    const { fields } = scan();
    expect(fields.map((f) => f.label)).toEqual(["Notice period"]);
    expect(fields[0]).toMatchObject({ type: "select", options: ["30 days"] });
  });
  it("does not extract the select when the widget itself is hidden", () => {
    document.body.innerHTML = `<label for="n">Notice</label><select id="n" class="select2-hidden-accessible" aria-hidden="true"><option>a</option></select><span class="select2 select2-container" style="display:none"></span>`;
    expect(scan().fields).toEqual([]);
  });
});

describe("label refinement for real-world patterns", () => {
  const scan = () =>
    scanFrame({ frameId: 0, registry: new ElementRegistry(), checkSize: false }).fields;

  it("gives inputs that share one group label their own placeholder, keeping the group as section", () => {
    document.body.innerHTML = `<div><label>Your Name <span>*</span></label><div class="grid"><input name="firstName" placeholder="First Name"><input name="lastName" placeholder="Last Name"></div></div>`;
    const f = scan();
    expect(f.map((x) => x.label)).toEqual(["First Name", "Last Name"]);
    expect(f.map((x) => x.section)).toEqual(["Your Name", "Your Name"]);
  });

  it("keeps a placeholder that equals the label, and leaves ambiguous placeholders alone", () => {
    document.body.innerHTML = `<div><label>Address</label><div><input name="a" placeholder="Address"><input name="c" placeholder="City"><input name="s" placeholder="State/Province"></div></div>`;
    expect(scan().map((x) => x.label)).toEqual(["Address", "City", "State/Province"]);
    document.body.innerHTML = `<div><label>Phone</label><div><input name="a" placeholder="Number"><input name="b" placeholder="Number"></div></div>`;
    expect(scan().map((x) => x.label)).toEqual(["Phone", "Phone"]);
    document.body.innerHTML = `<div><label>Phone</label><div><input name="a"><input name="b"></div></div>`;
    expect(scan().map((x) => x.label)).toEqual(["Phone", "Phone"]);
  });

  it("strips the browser's own file-chooser text from file input labels", () => {
    document.body.innerHTML = `<label>Resume <input type="file" name="r"></label><label>Choose File<input type="file"></label><label for="b">Browse...</label><input type="file" id="b" class="d-none">`;
    const f = scan();
    expect(f[0]!.label).toBe("Resume");
    expect(f[1]!.label).toBe("");
    expect(f[2]!.label).toBe("");
  });

  it("does not touch radios or non-file labels", () => {
    document.body.innerHTML = `<fieldset><legend>Gender</legend><label><input type="radio" name="g" value="m"> Male</label><label><input type="radio" name="g" value="f"> Female</label></fieldset><label>Browse jobs <input name="q"></label>`;
    expect(scan().map((x) => x.label)).toEqual(["Gender", "Browse jobs"]);
  });
});

describe("site chrome is not part of the application", () => {
  it("drops a language switcher in the page header/nav but keeps a real language question", () => {
    const f = scan(`
      <div class="responsiveTopNav"><button role="combobox" title="Language" aria-label="English UK (English UK)"></button></div>
      <ul role="list"><li role="listitem"><a href="#" role="combobox" title="Language" aria-label="English UK (English UK)"></a></li></ul>
      <header><select name="lang"><option>EN</option><option>FR</option></select></header>
      <form><label for="l">Preferred language</label><select id="l" name="language"><option>English</option><option>Hindi</option></select>
      <label>First name <input></label></form>
      <div class="language-select"><label for="l2">Language you speak at work</label><select id="l2" name="language"><option>English</option></select></div>`);
    expect(f.map((x) => x.label)).toEqual([
      "Preferred language",
      "First name",
      "Language you speak at work",
    ]);
  });
  it("an unrelated control in a header is still found (needs the language signal too)", () => {
    expect(scan(`<header><label>Search <input type="search"></label></header>`)).toHaveLength(1);
  });
});

describe("real-page patterns from public careers forms", () => {
  it("Dropzone uploaders: the labelled readonly proxy is a file field backed by its hidden input", () => {
    const f = scan(`
      <form>
        <div><label for="r">Upload your resume <span aria-hidden="true">*</span></label>
          <div class="wpforms-uploader dz-clickable"><div class="dz-message">Drag &amp; Drop Files</div></div>
          <input type="text" readonly class="dropzone-input" id="r" name="w_7" required></div>
        <div><label for="c">Upload your cover letter</label>
          <div class="wpforms-uploader dz-clickable"><div class="dz-message">Drag &amp; Drop Files</div></div>
          <input type="text" readonly class="dropzone-input" id="c" name="w_8"></div>
      </form>
      <footer>Copyright 2026</footer>
      <input type="file" class="dz-hidden-input" id="h1"><input type="file" class="dz-hidden-input" id="h2">`);
    expect(f.map((x) => [x.label, x.type, x.required])).toEqual([
      ["Upload your resume", "file", true],
      ["Upload your cover letter", "file", false],
    ]);
    expect(registry.get(f[0]!.id)?.id).toBe("h1");
    expect(registry.get(f[1]!.id)?.id).toBe("h2");
  });

  it('"First"/"Last" sub-labels under a "Name" group become First Name / Last Name', () => {
    const f = scan(`
      <fieldset><legend>Name</legend>
        <span><input id="a"><label for="a">First</label></span>
        <span><input id="b"><label for="b">Last</label></span></fieldset>`);
    expect(f.map((x) => x.label)).toEqual(["First Name", "Last Name"]);
  });

  it("a star glued to a format hint is the required marker, not label text", () => {
    const f = scan(
      `<label for="u">Upload Resume*(.PDF, .DOCX Files Only):</label><input id="u" type="file">`,
    );
    expect(f[0]).toMatchObject({ label: "Upload Resume (.PDF, .DOCX Files Only)", required: true });
  });
});

describe("Dropzone pages without a proxy input", () => {
  it("the hidden dz input is itself the field (Workable-style)", () => {
    const f = scan(
      `<label for="cv">Upload CV<sup aria-hidden="true">*</sup><span class="sr-only">Required</span></label><input type="file" class="dz-hidden-input" id="cv" required>`,
    );
    expect(f.map((x) => [x.label, x.type, x.required])).toEqual([["Upload CV", "file", true]]);
  });
});

describe("chrome.dom.openOrClosedShadowRoot only accepts HTML elements", () => {
  it("an SVG icon on the page does not abort the scan (real contact-page crash)", () => {
    const g = globalThis as unknown as { chrome?: unknown };
    const before = g.chrome;
    g.chrome = {
      dom: {
        openOrClosedShadowRoot: (e: Element) => {
          if (e.namespaceURI !== "http://www.w3.org/1999/xhtml")
            throw new Error(
              "Error in invocation of dom.openOrClosedShadowRoot(HTMLElement element): ",
            );
          return (e as HTMLElement).shadowRoot;
        },
      },
    };
    try {
      const f = scan(
        `<svg width="10" height="10"><path d="M0 0"/></svg><label for="n">Your name</label><input id="n">`,
      );
      expect(f.map((x) => x.label)).toEqual(["Your name"]);
    } finally {
      g.chrome = before;
    }
  });
});
