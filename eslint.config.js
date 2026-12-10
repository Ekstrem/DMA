// ESLint для DMA (FE-008): только правила, ловящие реальные дефекты.
// Стилевых правил нет (решение @AR 2026-12-09): неиспользуемые импорты/переменные, хуки по правилам,
// неопределённые переменные, refresh-совместимость компонентов.

import js from "@eslint/js";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

const browserGlobals = {
  fetch: "readonly", localStorage: "readonly", crypto: "readonly",
  setTimeout: "readonly", clearTimeout: "readonly", console: "readonly",
  URLSearchParams: "readonly", URL: "readonly", Blob: "readonly",
  document: "readonly", window: "readonly", location: "readonly",
  navigator: "readonly", // ApiPanel: clipboard
};

const vitestGlobals = {
  describe: "readonly", it: "readonly", expect: "readonly",
  beforeEach: "readonly", afterEach: "readonly", vi: "readonly",
  Response: "readonly", Request: "readonly", Headers: "readonly", // node 18+ global (мок fetch)
};

// «Убрать поля из объекта» — идиома rest destructuring; игнорировать исключаемые имена
const unusedVars = ["error", {
  argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_",
  ignoreRestSiblings: true,
}];

const defectRules = {
  "no-unused-vars": unusedVars,
  "no-undef": "error",
  "no-redeclare": "error",
  "no-unreachable": "error",
  "no-dupe-keys": "error",
  "no-dupe-args": "error",
  "no-cond-assign": "error",
  "no-constant-condition": "error",
};

export default [
  { ignores: ["dist/**", "node_modules/**", ".npm-cache/**"] },
  js.configs.recommended,
  {
    files: ["src/**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...browserGlobals },
    },
    settings: { react: { version: "detect" } },
    plugins: { react, "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...defectRules,
      // JSX-использование считается использованием переменной (иначе компоненты «не используются»)
      "react/jsx-uses-vars": "error",
      "react/jsx-uses-react": "off", // новый JSX-transform: импорт React не требуется
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Vite fast-refresh: файл экспортирует только компоненты
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    // тесты: globals vitest
    files: ["src/__tests__/**/*.js"],
    languageOptions: { globals: { ...vitestGlobals } },
  },
  {
    // тесты: globals vitest + process (execPath для запуска скриптов) и console (live-диагностика)
    files: ["src/__tests__/**/*.js"],
    languageOptions: { globals: { ...vitestGlobals, process: "readonly", console: "readonly" } },
  },
  {
    // node-скрипты запуска тестов вне vitest
    files: ["src/__tests__/**/*.mjs"],
    languageOptions: { globals: { ...vitestGlobals, console: "readonly", process: "readonly" } },
  },
  {
    // node-скрипты проекта (npm run snapshot и др.): браузерные + node-глобалы, без React-правил
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { ...browserGlobals, console: "readonly", process: "readonly" }, parserOptions: { ecmaFeatures: { jsx: false } } },
    rules: { "react/jsx-uses-vars": "off", "react-hooks/rules-of-hooks": "off", "react-refresh/only-export-components": "off" },
  },
];
