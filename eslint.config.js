// Lint (bloque 199): ESLint 9 en configuración plana, con react-hooks y jsx-a11y.
// TypeScript 7 ya no trae la API de JavaScript (`createSourceFile`), así que typescript-eslint no puede analizar el
// proyecto: se usa @babel/eslint-parser, que lee TS y JSX SIN tipos. Lo de tipos y variables sin usar lo revisa `tsc`
// (strict, noUnusedLocals): por eso no-unused-vars / no-undef / no-redeclare van apagadas aquí.
// Las reglas que el código de hoy ya incumple quedan como advertencia (con su número en el comentario); lo demás es error.
import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

const babel = (plugins) => ({
  parser: babelParser,
  parserOptions: { requireConfigFile: false, babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins } } },
});

const tsOff = { 'no-unused-vars': 'off', 'no-undef': 'off', 'no-redeclare': 'off', 'no-dupe-class-members': 'off' };

// Reglas generales con criterio de la casa:
// - el espacio duro (U+00A0) es a propósito en textos y expresiones: formatPEN lo usa entre «S/» y el monto;
// - los caracteres de control en expresiones regulares son a propósito (limpiar texto pegado o escaneado).
const house = {
  'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true, skipRegExps: true, skipComments: true }],
  'no-control-regex': 'off',
};

// Deuda de hoy (2026-12-25, primer `npm run lint`): advertencias, no errores. El número es cuántas había ese día;
// al corregirlas, bajar el número y, cuando llegue a 0, volver la regla a 'error'.
const debt = {
  'react-hooks/set-state-in-effect': 'warn', // 19
  'react-hooks/exhaustive-deps': 'warn', // 14
  'react-hooks/refs': 'warn', // 7
  'react-hooks/immutability': 'warn', // 1
  'react-hooks/purity': 'warn', // 1
  'react-hooks/preserve-manual-memoization': 'warn', // 1
  'jsx-a11y/click-events-have-key-events': 'warn', // 11
  'jsx-a11y/no-autofocus': 'warn', // 10
  'jsx-a11y/no-noninteractive-element-interactions': 'warn', // 6
  'jsx-a11y/no-static-element-interactions': 'warn', // 5
  'jsx-a11y/no-noninteractive-element-to-interactive-role': 'warn', // 1
  'jsx-a11y/label-has-associated-control': 'warn', // 1
};

export default [
  { ignores: ['.github/**', 'dist/**', 'dist-demo/**', '.lighthouseci/**', '.cache/**', 'node_modules/**', '.wrangler/**', 'public/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.mts'],
    languageOptions: { ...babel(['typescript']), ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    rules: { ...tsOff, ...house },
  },
  // scripts/supabase-smoke.ts limpia en `finally` con return: deuda de hoy (4).
  { files: ['scripts/**'], rules: { 'no-unsafe-finally': 'warn' } },
  {
    files: ['**/*.tsx'],
    languageOptions: { ...babel(['jsx', 'typescript']), ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: { ...tsOff, ...house, ...reactHooks.configs.recommended.rules, ...jsxA11y.configs.recommended.rules, ...debt },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
    rules: house,
  },
];
