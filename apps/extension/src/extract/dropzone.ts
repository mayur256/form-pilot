/**
 * Dropzone-style uploaders (WPForms and similar): the page shows a drop area plus a readonly
 * `<input class="dropzone-input">` carrying the label and `required`, while the real
 * `<input type=file class="dz-hidden-input">` is appended elsewhere (often at the end of <body>).
 * The proxy is the field the owner sees; the file goes into its paired hidden input.
 */
const PROXY = "input.dropzone-input";
const HIDDEN = "input[type='file'].dz-hidden-input";

export const isDropzoneProxy = (el: Element): boolean =>
  el.localName === "input" && el.matches(PROXY);

/**
 * The hidden file input is an implementation detail, but only where a proxy carries the field's
 * label. Without proxies (e.g. Workable-style pages) the hidden input is the field itself.
 */
export const isDropzoneHiddenInput = (el: Element): boolean =>
  el.localName === "input" &&
  el.matches(HIDDEN) &&
  (el.getRootNode() as Document | ShadowRoot).querySelector(PROXY) !== null;

/** Dropzone creates its hidden inputs in uploader order, so the Nth proxy owns the Nth input. */
export function dropzoneFileInput(proxy: Element): HTMLInputElement | undefined {
  const root = proxy.getRootNode() as Document | ShadowRoot;
  const proxies = [...root.querySelectorAll(PROXY)];
  const hidden = [...root.querySelectorAll(HIDDEN)] as HTMLInputElement[];
  const i = proxies.indexOf(proxy);
  return i >= 0 ? hidden[i] : undefined;
}
