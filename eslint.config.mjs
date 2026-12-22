import js from '@eslint/js'
import eslintConfigPrettier from 'eslint-config-prettier'
import tseslint from 'typescript-eslint'
import noManualSubpackage from './tools/quality/no-manual-subpackage.mjs'

export default tseslint.config(
  {
    ignores: [
      '.worktrees/**',
      'archive/**',
      'coverage/**',
      // 同步期間的生成檔快照及回退時另存的原件。對實際業務程式碼的檢查不變。
      'data/master/.maintenance-sync-recovery/**',
      'artifacts/maintenance-sync/rollback-*/**',
      'miniprogram/generated/**',
      'miniprogram/subpkg-detail/details-*.js',
      'miniprogram/subpkg-detail/detail-index.js',
      'miniprogram/subpkg-detail/detail-loaders.js',
      'miniprogram/subpkg-trade/trade-*.js',
      'node_modules/**',
      'artifacts/message-board-probes/**',
      'artifacts/message-board/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['miniprogram/**/*.{ts,js}'],
    plugins: { uwo: { rules: { 'no-manual-subpackage': noManualSubpackage } } },
    rules: {
      'uwo/no-manual-subpackage': 'error',
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['miniprogram/**/*.js'],
    languageOptions: {
      globals: {
        App: 'readonly',
        Page: 'readonly',
        Component: 'readonly',
        wx: 'readonly',
        getApp: 'readonly',
        getCurrentPages: 'readonly',
        module: 'readonly',
        require: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['cloudfunctions/**/*.js'],
    languageOptions: {
      globals: {
        module: 'readonly',
        require: 'readonly',
        exports: 'readonly',
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  eslintConfigPrettier,
)
