import fs from 'node:fs'
import path from 'node:path'

// ControlCenter: a single-admin control panel for Linux servers and KVM hosts.
// The browser only ever talks to this server; nodes connect outbound to it over WSS.
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  // No outside requests from the browser: devtools off, fonts bundled.
  devtools: { enabled: false },
  // Every page needs a login and live data, so nothing is rendered on the server.
  ssr: false,

  css: [
    '@fontsource-variable/geist/index.css',
    '@fontsource-variable/geist-mono/index.css',
    '@xterm/xterm/css/xterm.css',
    '~/assets/css/main.css',
  ],

  nitro: {
    experimental: { websocket: true },
    // node:sqlite is built in; keep it external.
    externals: { external: ['node:sqlite'] },
    hooks: {
      // Prepend a tiny preload that creates a self-signed certificate on first start and hands it to
      // Nitro, so HTTPS/WSS works out of the box under systemd, the AUR package or plain `node`.
      compiled(nitro) {
        try {
          const serverDir = nitro.options.output.serverDir
          const entry = path.resolve(serverDir, 'index.mjs')
          fs.writeFileSync(path.resolve(serverDir, 'preload-ssl.mjs'), PRELOAD, 'utf8')
          if (fs.existsSync(entry)) {
            const src = fs.readFileSync(entry, 'utf8')
            if (!src.includes('preload-ssl.mjs')) fs.writeFileSync(entry, `import './preload-ssl.mjs';\n${src}`, 'utf8')
          }
        } catch (err: any) {
          console.error('[build] SSL preload injection failed:', err.message)
        }
      },
    },
  },

  vite: {
    build: { target: 'esnext' },
    optimizeDeps: { include: ['@novnc/novnc', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-web-links', 'qrcode'] },
  },

  app: {
    pageTransition: { name: 'page', mode: 'out-in' },
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'ControlCenter',
      titleTemplate: '%s · ControlCenter',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'theme-color', content: '#000000' },
        { name: 'referrer', content: 'no-referrer' },
      ],
      link: [{ rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' }],
      script: [
        {
          tagPosition: 'head',
          innerHTML: "try{if(localStorage.getItem('cc-theme')==='light')document.documentElement.setAttribute('data-theme','light')}catch(e){}",
        },
      ],
    },
  },
})

const PRELOAD = `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
try {
  const home = process.env.HOME || os.homedir();
  const dataDir = process.env.CONTROLCENTER_DATA || process.env.DATA_DIR || path.join(home, '.controlcenter');
  const certs = path.join(dataDir, 'certs');
  const cert = path.join(certs, 'cert.pem');
  const key = path.join(certs, 'key.pem');
  fs.mkdirSync(certs, { recursive: true, mode: 0o700 });
  if (process.env.CONTROLCENTER_NO_TLS !== '1' && (!fs.existsSync(cert) || !fs.existsSync(key))) {
    const san = ['DNS:localhost', 'DNS:' + (os.hostname() || 'localhost'), 'IP:127.0.0.1', 'IP:::1'];
    for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (!n.internal) san.push('IP:' + n.address.split('%')[0]);
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', cert,
      '-days', '3650', '-subj', '/CN=ControlCenter/O=ControlCenter', '-addext', 'subjectAltName=' + [...new Set(san)].join(',')], { stdio: 'ignore' });
    fs.chmodSync(key, 0o600);
  }
  if (process.env.CONTROLCENTER_NO_TLS !== '1' && fs.existsSync(cert) && fs.existsSync(key)) {
    process.env.NITRO_SSL_CERT ||= fs.readFileSync(cert, 'utf8');
    process.env.NITRO_SSL_KEY ||= fs.readFileSync(key, 'utf8');
  }
} catch (e) { console.warn('[ControlCenter] TLS preload:', e.message); }
`
