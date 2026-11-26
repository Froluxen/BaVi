import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import basicSsl from '@vitejs/plugin-basic-ssl'

// https://vite.dev/config/
// basicSsl: HTTPS local con cert autofirmado para probar la PWA
// (instalación + voz) desde Android en la misma red.
// base './': rutas relativas para que Capacitor empaquete dist/ tal cual.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Bakedvis — Jarvis de inventario',
        short_name: 'Bakedvis',
        description: 'Ayudante por voz para control de inventario de horneados.',
        lang: 'es',
        display: 'standalone',
        start_url: '.',
        theme_color: '#92400e',
        background_color: '#fffbeb',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
      },
    }),
  ],
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
})
