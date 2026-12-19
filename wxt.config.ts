import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'Dark Mode Ext',
    description:
      "Darkens pages that stay light under the browser's dark mode, without flashing white and without touching sites that are already dark.",
    permissions: ['scripting', 'storage', 'tabs'],
    minimum_chrome_version: '133',
  },
});
