#!/usr/bin/env node
/**
 * 本地开发：同时起后台服务（server/index.mjs）和 Vite 前端。
 * 前台在 http://127.0.0.1:5173 ，Vite 会把 /api 和 /uploads 转发给后台（见 vite.config.ts）。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];

function run(name, command, args) {
  const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    if (signal) return;
    console.log(`[${name}] 退出（${code}），一起收工`);
    shutdown();
  });
  children.push(child);
}

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(0), 300);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

run('server', process.execPath, ['server/index.mjs']);
run('vite', process.execPath, ['node_modules/vite/bin/vite.js']);
