import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Shared ESLint flat config for every package.
 * Extra rules for Candidate Portal live in apps/candidate-web/eslint.config.js.
 */
export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/.next/**", "**/node_modules/**", "**/src/generated/**", "**/next-env.d.ts"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Not enabled: NestJS dependency injection needs runtime imports of constructor parameter types.
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
);
