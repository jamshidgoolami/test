#!/usr/bin/env node
/**
 * NetWatch — توقف نرم برنامه از خط فرمان/نصب‌کننده
 * ----------------------------------------------------------------
 *   node server/scripts/stop.mjs [مسیر فایل تنظیمات]
 *
 * از فایل `<dataDir>/runtime/control.json` آدرس شنوندهٔ کنترل loopback و
 * توکن را می‌خواند و درخواست توقف نرم می‌فرستد؛ سپس تا خروج فرآیند صبر
 * می‌کند. خروجی JSON روی stdout است. کد خروج ۰ یعنی برنامه متوقف شد.
 */
import fs from 'node:fs';
import path from 'node:path';

const cfgArg = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (cfgArg) process.env.NETWATCH_CONFIG = path.resolve(cfgArg);
process.env.NETWATCH_LOG_STREAM = 'stderr';

function out(obj, code = 0) {
  console.log(JSON.stringify(obj));
  process.exit(code);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

try {
  const { config } = await import('../config.js');
  const controlFile = path.join(config.dataDir, 'runtime', 'control.json');
  if (!fs.existsSync(controlFile)) {
    out({ ok: false, step: 'control', error: 'برنامهٔ در حال اجرا پیدا نشد (فایل کنترل وجود ندارد).' }, 1);
  }
  let info;
  try {
    info = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
  } catch {
    out({ ok: false, step: 'control', error: 'فایل کنترل نامعتبر است.' }, 1);
  }
  const url = `http://127.0.0.1:${info.port}/stop`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'x-netwatch-control': String(info.token || ''), 'content-type': 'application/json' },
    body: JSON.stringify({ reason: cfgArg ? 'cli-stop' : 'installer-stop' }),
  }).catch(() => null);
  if (!res || res.status !== 202) {
    out({ ok: false, step: 'request', error: `درخواست توقف پذیرفته نشد (HTTP ${res?.status ?? 'بدون پاسخ'}).` }, 1);
  }
  const pid = Number(info.pid);
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && alive(pid)) await sleep(150);
  const stopped = !alive(pid);
  out({ ok: stopped, step: 'stopped', pid, stopped }, stopped ? 0 : 1);
} catch (e) {
  out({ ok: false, error: e.message || String(e) }, 1);
}
