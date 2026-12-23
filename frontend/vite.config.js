import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-realtime',
              test: /[\\/]node_modules[\\/](socket\.io-client|engine\.io-client|socket\.io-parser|axios)[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-mantine',
              test: /[\\/]node_modules[\\/](@mantine|@floating-ui)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-prosemirror',
              test: /[\\/]node_modules[\\/](prosemirror-|@tiptap|yjs|y-protocols|lib0)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-blocknote',
              test: /[\\/]node_modules[\\/](@blocknote|@emoji-mart|emoji-mart)[\\/]/,
              priority: 15,
              maxSize: 450000,
            },
          ],
        },
      },
    },
  },
})
