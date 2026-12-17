import tseslint from 'typescript-eslint';

export default [
  { ignores: ['dist/**', 't0/**', 'references/**', '.*/**'] },
  ...tseslint.configs.recommended,
];
