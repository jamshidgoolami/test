#!/usr/bin/env node
/** Minimal fixture admin tool: same CLI contract as the real admin-init. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const cfgPath = process.env.NETWATCH_CONFIG;
if (!cfgPath) {
  console.error(JSON.stringify({ ok: false, error: 'NETWATCH_CONFIG missing' }));
  process.exit(1);
}
const cfgDir = path.dirname(path.resolve(cfgPath));
const cfg = JSON.parse(fs.readFileSync(path.resolve(cfgPath), 'utf8'));
const dataDir = path.isAbsolute(cfg.dataDir) ? cfg.dataDir : path.resolve(cfgDir, cfg.dataDir);
fs.mkdirSync(dataDir, { recursive: true });
const usersFile = path.join(dataDir, 'users.json');
function readUsers() {
  try {
    const u = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    return Array.isArray(u) ? u : [];
  } catch {
    return [];
  }
}
function writeUsers(users) {
  fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));
}
const out = (obj) => console.log(JSON.stringify(obj));
const fail = (msg) => {
  console.error(JSON.stringify({ ok: false, error: msg }));
  process.exit(2);
};
if (args.includes('--status')) {
  out({ ok: true, action: 'status', setupRequired: readUsers().length === 0, users: readUsers().length });
  process.exit(0);
}
const input = await new Promise((resolve) => {
  let s = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (s += c));
  process.stdin.on('end', () => resolve(s));
});
let data;
try {
  data = JSON.parse(input || '{}');
} catch {
  fail('bad json');
}
const password = String(data.password || '');
if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
  fail('weak password: at least 12 chars with lower, upper and digit are required');
}
const hash = crypto.createHash('sha256').update(password).digest('hex');
const users = readUsers();
const resetIdx = args.indexOf('--reset');
if (resetIdx >= 0) {
  const username = args[resetIdx + 1] || data.username;
  const user = users.find((u) => u.username.toLowerCase() === String(username).toLowerCase() && u.role === 'admin');
  if (!user) fail('admin not found');
  user.hash = hash;
  writeUsers(users);
  out({ ok: true, action: 'reset', user: { id: user.id, username: user.username, role: 'admin' } });
  process.exit(0);
}
if (users.length) fail('admin already exists');
const username = String(data.username || '').trim();
if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) fail('bad username');
users.push({ id: 1, username, role: 'admin', hash });
writeUsers(users);
out({ ok: true, action: 'create', user: { id: 1, username, role: 'admin' }, setupRequired: false });
