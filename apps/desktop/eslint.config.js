import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "src-tauri/target"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // Newer Chromium, as in WebView2, returns a promise from these. React would call it as the cleanup and crash.
      "no-restricted-syntax": ["error", { selector: "CallExpression[callee.name=/^use(Layout)?Effect$/] > ArrowFunctionExpression[expression=true] MemberExpression[property.name=/^scroll(IntoView|To|By)?$/]", message: "Put the body of this effect in braces, so that it does not return what scrolling returns." }],
      "no-restricted-globals": ["error", { name: "prompt", message: "Use promptText for desktop-compatible text input." }, { name: "confirm", message: "Use confirmAction or chooseOverwrite for desktop-compatible approval." }],
      "no-restricted-properties": ["error", { object: "window", property: "prompt", message: "Use promptText for desktop-compatible text input." }, { object: "window", property: "confirm", message: "Use confirmAction or chooseOverwrite for desktop-compatible approval." }],
    },
  },
);
