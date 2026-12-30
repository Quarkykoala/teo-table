import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const DEFAULT_PUBLIC_APP_ORIGIN = 'https://curiousdates.com';

function resolveBuildOrigin(): string {
  const raw = (process.env.PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN || DEFAULT_PUBLIC_APP_ORIGIN).trim();
  try {
    return new URL(raw).origin;
  } catch {
    return DEFAULT_PUBLIC_APP_ORIGIN;
  }
}

function publicOriginHtmlPlugin(): Plugin {
  const origin = resolveBuildOrigin();
  return {
    name: 'twotable-public-origin-html',
    transformIndexHtml(html) {
      return html.replaceAll('%PUBLIC_APP_ORIGIN%', origin);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), publicOriginHtmlPlugin()],
    build: {
      // The Content-Security-Policy allows fonts from our own origin only, not data: URLs.
      assetsInlineLimit: (file: string) => (/\.woff2?$/.test(file) ? false : undefined),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
