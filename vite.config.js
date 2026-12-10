import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // the bundled demo database (src/mock/data, ~600 KB of JSON) is intentionally part of the app
    chunkSizeWarningLimit: 1200,
  },
})
