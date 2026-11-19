import nextPlugin from "@next/eslint-plugin-next";
import base from "@hrlodex/config/eslint";

export default [
  ...base,
  {
    plugins: { "@next/next": nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      // Security boundary (plan 3.5.1): Candidate Portal must never import HR Workspace code.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@hrlodex/hr-web", "@hrlodex/hr-web/*"], message: "Candidate Portal must not import HR Workspace code." },
            { group: ["**/hr-web/**"], message: "Candidate Portal must not import HR Workspace code." },
          ],
        },
      ],
    },
  },
];
