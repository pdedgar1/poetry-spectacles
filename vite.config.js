import { defineConfig } from 'vite';

export default defineConfig({
  // Serve from a subpath when deployed to GitHub Pages
  // (https://<user>.github.io/poetry-spectacles/). Vite's dev server ignores
  // this locally, and the GitHub Actions workflow builds with it baked in.
  base: '/poetry-spectacles/',
});
