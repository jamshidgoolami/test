/** اطلاعات شبکه و آدرس‌های قابل نمایش */
import os from 'node:os';

export function listLanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push({ iface: name, address: item.address });
    }
  }
  return out;
}

export function machineNames() {
  const hostname = os.hostname();
  const list = [hostname];
  if (hostname && !hostname.includes('.')) list.push(`${hostname}.local`);
  return list;
}

const isWildcard = (h) => h === '0.0.0.0' || h === '::' || h === '::0';

/** نام‌هایی که باید در گواهی سرور باشند. */
export function certificateNames({ host = '127.0.0.1', extra = [], lan = listLanAddresses() } = {}) {
  const names = ['localhost', '127.0.0.1', '::1'];
  const add = (n) => {
    const v = String(n || '').trim();
    if (v && !names.includes(v)) names.push(v);
  };
  for (const n of machineNames()) add(n);
  if (!isWildcard(host) && host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') add(host);
  if (isWildcard(host) || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    for (const a of lan) add(a.address);
  }
  for (const n of extra || []) add(n);
  return names;
}

export function buildUrls({ host, port, httpPort = 0, tls = false, lan = listLanAddresses() }) {
  const scheme = tls ? 'https' : 'http';
  const portPart = (p) => (p === 80 || p === 443 ? '' : `:${p}`);
  const localHost = isWildcard(host) ? 'localhost' : host;
  const localUrl = `${scheme}://${localHost}${portPart(port)}`;
  const lanUrls = [];
  if (isWildcard(host)) {
    for (const a of lan) lanUrls.push(`${scheme}://${a.address}${portPart(port)}`);
  } else if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    lanUrls.push(`${scheme}://${host}${portPart(port)}`);
  }
  const redirectUrl = httpPort ? `http://${isWildcard(host) ? 'localhost' : host}${portPart(httpPort)}` : null;
  return { localUrl, lanUrls, redirectUrl };
}
