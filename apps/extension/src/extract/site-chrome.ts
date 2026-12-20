/**
 * Site chrome that looks like a form control but is not part of the application: the language or
 * locale switcher of a careers site (seen on SuccessFactors, where it is an `<a role="combobox">`
 * inside a role=list user menu, not inside any header landmark). Three signals are all required so a
 * real "Preferred language" question is never dropped: it is named like a language control, it sits
 * in navigation/menu chrome (or is a link), and it has no visible <label> of its own.
 */
const LANGUAGE = /(^|[^a-z])(language|locale|lang)([^a-z]|$)/i;
const CHROME_REGION =
  "header, nav, footer, [role='banner'], [role='navigation'], [role='contentinfo']," +
  "[role='menu'], [role='menubar'], [role='list'], [role='listitem']," +
  "[class*='topnav' i], [class*='navbar' i], [class*='masthead' i], [id*='masthead' i]";

function hasOwnLabel(el: Element): boolean {
  if (el.hasAttribute("aria-labelledby") || el.closest("label")) return true;
  if (!el.id) return false;
  const root = el.getRootNode() as Document | ShadowRoot;
  return root.querySelector(`label[for="${el.id.replace(/"/g, '\\"')}"]`) !== null;
}

export function isSiteLanguageSwitcher(el: Element): boolean {
  const named = [
    el.getAttribute("title"),
    el.getAttribute("aria-label"),
    el.getAttribute("name"),
    el.id,
  ].some((v) => v !== null && LANGUAGE.test(v));
  if (!named || hasOwnLabel(el)) return false;
  return el.localName === "a" || el.closest(CHROME_REGION) !== null;
}
