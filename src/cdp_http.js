/** CDP addresses use IP literals to satisfy Chromium's Host-header check. */
import { lookup as lookupHost } from 'node:dns/promises';
import { isIP } from 'node:net';

export async function cdpEndpoint({ host, port, lookup = lookupHost }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('CDP port must be an integer from 1 to 65535');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  const valid = addresses.filter(entry => isIP(entry.address));
  // Desktop commonly listens only on IPv4, including when localhost has ::1 first.
  const address = (valid.find(entry => isIP(entry.address) === 4) || valid[0])?.address;
  if (!address) throw new Error('CDP host did not resolve to an IP address');
  return { host: address, port };
}

export async function cdpHttpUrl(path, options) {
  const { host, port } = await cdpEndpoint(options);
  const authority = isIP(host) === 6 ? '[' + host + ']' : host;
  return 'http://' + authority + ':' + port + path;
}
