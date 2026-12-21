import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import os from 'node:os'

// 部署在子路径时设置环境变量 BASE_PATH，例如 BASE_PATH=/contrast-reader/

/**
 * 开发期在终端打印局域网二维码，手机扫码即可访问。
 */
function lanQrPlugin(): Plugin {
  return {
    name: 'lan-qr',
    apply: 'serve',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        import('qrcode').then(async ({ default: QR }) => {
          const nets = os.networkInterfaces()
          const urls: string[] = []
          for (const list of Object.values(nets)) {
            for (const net of list ?? []) {
              if (net.family !== 'IPv4' || net.internal) continue
              urls.push(`http://${net.address}:${server.config.server.port ?? 5173}/`)
            }
          }
          if (!urls.length) return
          const line = '─'.repeat(46)
          console.log(`\n${line}\n📱 手机连同一 Wi-Fi，扫码访问：\n`)
          for (const url of urls) {
            console.log(await QR.toString(url, { type: 'terminal', small: true }))
            console.log(`   ${url}\n`)
          }
          console.log(line)
        })
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const android = mode === 'android' || process.env.VITE_TARGET === 'android'
  const BASE = process.env.BASE_PATH || (android ? '/assets/www/' : '/')
  return {
    base: BASE,
    worker: {
      format: 'es',
    },
    build: {
      emptyOutDir: android,
      outDir: process.env.READER_OUT_DIR || (android ? 'android/app/src/main/assets/www' : 'dist'),
      target: 'es2020',
    },
    plugins: [
      react(),
      lanQrPlugin(),
      !android && VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/apple-touch-icon-180.png'],
        manifest: {
          name: '草楷对比阅读器',
          short_name: '草楷阅读',
          description: '导入 EPUB，正文以系统草书字体呈现，点按段落切换楷书对照，帮助学会认草书。',
          lang: 'zh-CN',
          start_url: BASE,
          scope: BASE,
          display: 'standalone',
          background_color: '#f5efe4',
          theme_color: '#9e3527',
          icons: [
            { src: `${BASE}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
            { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
            { src: `${BASE}icons/icon-maskable-192.png`, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: `${BASE}icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          navigateFallback: `${BASE}index.html`,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,webmanifest,png,svg,json,epub}'],
          globIgnores: [
            '**/fonts/subsets/**',
            '**/fonts/subsets-v2/**',
            '**/fonts/subsets-v3/**',
            '**/font-chunk-index*',
            '**/lxgwwenkai*',
            'manifest.webmanifest',
            'icons/*',
          ],
          runtimeCaching: [
            {
              // 楷书文楷分片 WOFF2：独立按需缓存，避免挤占 JS/CSS 缓存配额
              urlPattern: /lxgwwenkai.*\.woff2$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'wenkai-subsets-compact',
                expiration: { maxEntries: 160, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              // 带内容哈希的构建产物（含懒加载 JS/CSS 与按需字体）首次使用后长期缓存。
              urlPattern: /\/assets\/.*\.(?:js|css|woff2)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'app-assets-v1',
                expiration: { maxEntries: 220, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              // 内置草书/篆书分片 WOFF2、CSS 与字形覆盖率元数据（v3 = sgc 剔除缺字占位框后的最新缓存桶）
              urlPattern: /\/fonts\/subsets(?:-v[23])?\/.*\.(?:woff2|css|json|js)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'calligraphy-subsets-v3',
                expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              // 预装书库目录与封面缓存
              urlPattern: /\/books\/.*\.(?:json|svg|webp|epub)$/,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'book-catalog',
                expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
        },
      }),
    ],
    server: {
      host: true,
    },
  }
})
