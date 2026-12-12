import sunset from "@coditas-ai/sunset-ui/eslint"
import tseslint from "typescript-eslint"

// Sunset UI rules for the factory control screen (web/).
export default [
  { files: ["web/src/**/*.{jsx,tsx}"], languageOptions: { parser: tseslint.parser }, ...sunset.configs.recommended },
]
