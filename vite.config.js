import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base '/' for Vercel/custom domain. For GitHub Pages project sites the
// deploy workflow sets VITE_BASE=/<repo-name>/.
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE || '/',
});
