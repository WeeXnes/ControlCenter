import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TestProject } from 'vitest/node'

let proc: ChildProcess | null = null
let dataDir = ''

export async function setup(project: TestProject) {
  const entry = path.resolve('.output/server/index.mjs')
  if (!fs.existsSync(entry)) throw new Error('Run `npm run build` before the tests')
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-test-'))
  const port = 40000 + Math.floor(Math.random() * 20000)
  proc = spawn(process.execPath, [entry], {
    env: { ...process.env, CONTROLCENTER_DATA: dataDir, CONTROLCENTER_NO_TLS: '1', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  proc.stdout!.on('data', (d) => (log += d))
  proc.stderr!.on('data', (d) => (log += d))
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/api/auth/status`)
      if (r.ok) break
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
    if (i === 99) throw new Error(`Server did not start:\n${log}`)
  }
  project.provide('baseUrl', base)
  project.provide('setupToken', fs.readFileSync(path.join(dataDir, 'setup-token'), 'utf8').trim())
}

export async function teardown() {
  proc?.kill()
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
}

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string
    setupToken: string
  }
}
