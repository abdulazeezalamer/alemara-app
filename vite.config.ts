import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// One id per build: the app compares it with /version.json to update itself (src/utils/appUpdate.ts).
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 12) || String(Date.now());

export default defineConfig(() => {
  return {
    define: {
      __APP_BUILD__: JSON.stringify(BUILD_ID),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['push-sw.js', 'icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'الإمارة — الديوانية الافتراضية',
          short_name: 'الإمارة',
          description: 'ديوانية عائلية افتراضية خاصة تجمع شباب العائلة في مجلس حي مع الدردشة والمناسبات والجمعية.',
          theme_color: '#1A110B',
          background_color: '#140C07',
          display: 'standalone',
          orientation: 'portrait',
          dir: 'rtl',
          lang: 'ar',
          start_url: '/',
          scope: '/',
          // Android: share a picture from any app → «سوّ ملصق» opens on it.
          share_target: {
            action: '/share-sticker',
            method: 'POST',
            enctype: 'multipart/form-data',
            params: { files: [{ name: 'file', accept: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/*'] }] },
          },
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Push notifications + notification taps (public/push-sw.js).
          importScripts: ['/push-sw.js'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,jpg}', 'filters/*.webp', 'plot4/*.webp', 'colorize/*.webp', 'arcane/*.webp', 'bot/*.webp', 'diwaniya/*.webp', 'retro/*.webp', 'se2d/*.webp', 'hand/*.webp', 'hand/fx/*.webp', 'hand/voice/*.m4a', 'trix/*.webp'],
          // The sticker maker's background-removal engine loads only when someone makes a sticker.
          // play.html (الألعاب الفردية) pulls EmulatorJS and its cores from their CDN when a
          // game is opened; none of it (nor the page, nor any game) goes in the precache.
          globIgnores: ['**/vision_wasm_internal-*.js', '**/vision_bundle-*.js', '**/play.html'],
          navigateFallbackDenylist: [/^\/play\.html/],
          runtimeCaching: [
            {
              // Map tiles (الخريطة): keep recently seen areas for a week.
              urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'map-tiles',
                expiration: {
                  maxEntries: 500,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'app-version-file',
        apply: 'build',
        generateBundle() {
          // `release` is what the bot tells the admin about this update, once (workers/alemara-push/src/release.ts).
          let release: unknown = undefined;
          try {
            release = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'release.json'), 'utf8'));
          } catch {
            /* no note this time */
          }
          this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, release }) });
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: [
        { find: '@', replacement: path.resolve(__dirname, '.') },
        // «عدّاد Firebase»: every Firestore call goes through src/usage/firestore.ts, which counts
        // reads and writes and then calls the real one (@firebase/firestore). Don't remove.
        { find: /^firebase\/firestore$/, replacement: path.resolve(__dirname, 'src/usage/firestore.ts') },
      ],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
