import ts from "typescript-eslint";
export default [
  { ignores: [".wrangler/**", "dist/**"] },
  ...ts.configs.recommended,
];
