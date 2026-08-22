import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: ["node_modules/**", ".next/**", "out/**", "build/**", "next-env.d.ts", "scripts/**"],
  },
  {
    // A conjunction analysis that changes between two runs of the same
    // scenario is not an analysis, it is a rumour. The wall clock and
    // unseeded randomness are banned project-wide: every time in this
    // system is minutes-since-T0 (lib/time.ts) and every draw comes from
    // a labelled seeded stream (lib/seed.ts).
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "Date",
          property: "now",
          message: "Non-deterministic. Time is minutes-since-T0 — see lib/time.ts.",
        },
        {
          object: "Math",
          property: "random",
          message: "Non-deterministic. Use rngFor(label) from lib/seed.ts.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: "new Date() with no arguments reads the wall clock. Use T0 / minutesToDate() from lib/time.ts.",
        },
      ],
    },
  },
];

export default eslintConfig;
