import { defineConfig } from 'tsup';
import { rmSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';

export default defineConfig((options) => {
  if (!options.watch) {
    rmSync('dist', { recursive: true, force: true });
  }

  return [
    // Shared ESM + CJS build (code-split so importing core + react/vanilla shares a single copy of country data)
    {
      entry: {
        'core/index': 'src/core/index.ts',
        'vanilla/index': 'src/vanilla/index.ts',
        'react/index': 'src/react/index.tsx',
        'preact/index': 'src/preact/index.tsx',
      },
      format: ['esm', 'cjs'],
      splitting: true,
      minify: true,
      dts: true,
      outDir: 'dist',
      clean: false,
      sourcemap: true,
      external: ['react', 'react-dom', 'preact'],
      onSuccess: async () => {
        await copyFile('src/vanilla/styles.css', 'dist/styles.css');
        // Ensure React client directive is preserved at top of ESM and CJS entries
        for (const file of ['dist/react/index.js', 'dist/react/index.cjs']) {
          const content = await readFile(file, 'utf8');
          if (!/^["']use client["'];/.test(content)) {
            await writeFile(file, `"use client";\n${content}`, 'utf8');
          }
        }
      },
    },
    // Standalone browser IIFE bundle for CDN / <script> usage
    {
      entry: ['src/vanilla/index.ts'],
      format: ['iife'],
      minify: true,
      dts: false,
      outDir: 'dist/vanilla',
      clean: false,
      sourcemap: true,
      globalName: 'LitePhoneInput',
    },
  ];
});
