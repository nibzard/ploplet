import ts from "typescript-eslint";
export default [
  { ignores: [".wrangler/**", "dist/**", "public/**"] },
  ...ts.configs.recommended,
];
