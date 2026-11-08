import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.output*/**",
      "**/.wxt/**",
      "**/dist/**",
      "**/data/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "tests/fixtures/**",
    ],
  },
  ...tseslint.configs.recommended,
  { files: ["apps/extension/**/*.tsx"], ...reactHooks.configs.flat.recommended },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
);
