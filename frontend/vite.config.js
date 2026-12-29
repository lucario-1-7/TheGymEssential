import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// Changes whenever the exercise catalog, or the code that applies it, does. See updateCatalog in
// src/local/localApi.js.
const catalogVersion = ['seed.js', 'retiredExercises.js', 'catalogSync.js']
  .reduce((hash, file) => hash.update(readFileSync(path.resolve(import.meta.dirname, 'src/local', file))), createHash('sha256'))
  .digest('hex')
  .slice(0, 12)

export default defineConfig(({ command }) => ({
  plugins: [react()],
  define: {
    __CATALOG_VERSION__: JSON.stringify(command === 'build' ? catalogVersion : ''),
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
}))
