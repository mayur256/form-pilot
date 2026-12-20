import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

// Playwright can't grant activeTab (it needs a toolbar click), so the E2E build, and only that build,
// adds broad host access. Production and dev builds never get it (asserted in tests/guards).
const e2e = process.env.JOB_AUTOFILL_E2E === "1";

export default defineConfig({
  ...(e2e ? { outDir: ".output-e2e" } : {}),
  modules: ["@wxt-dev/module-react"],
  // Dev builds are loaded into your real Chrome profile (logged-in sessions), not a throwaway one.
  webExt: { disabled: true },
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: "Job Autofill",
    description:
      "Fills job application forms from your resume and answer bank. You review and submit.",
    // Minimal permissions (SPEC §14). Content scripts are injected on demand via activeTab + scripting.
    permissions: ["activeTab", "scripting", "sidePanel", "storage"],
    host_permissions: e2e ? ["http://127.0.0.1/*", "<all_urls>"] : ["http://127.0.0.1/*"],
    // Chrome does not always grant activeTab when the panel opens from the toolbar icon, so the panel can
    // ask for site access itself (one click, revocable in chrome://extensions).
    optional_host_permissions: ["<all_urls>"],
    action: { default_title: "Job Autofill" },
    commands: {
      "open-panel": {
        suggested_key: { default: "Alt+Shift+F" },
        description: "Open the Job Autofill panel",
      },
    },
  },
});
