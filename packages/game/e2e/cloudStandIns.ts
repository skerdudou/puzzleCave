import type { Page, Route } from '@playwright/test';
import { E2E_CLOUD_KEY } from '../src/cloud';
import { SAVE_KEY, type SaveData } from '../src/save';
import { encodedSave } from './storedSave';

// The cloud save's stand-ins (e2e/cloud.spec.ts, e2e/welcome.spec.ts): the e2e build turns the
// cloud on when E2E_CLOUD_KEY is set (src/cloud); Google's script, the token Worker and the Drive
// API are answered here.

const FAKE_GIS = `
window.google = { accounts: { oauth2: {
  initCodeClient: (cfg) => ({ requestCode: () => setTimeout(() => cfg.callback({ code: 'c0de' }), 10) }),
  initTokenClient: (cfg) => ({ requestAccessToken: () => setTimeout(() => cfg.callback({ access_token: 'tap', expires_in: 3599 }), 10) }),
} } };`;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': '*',
};

/** The Drive file's text as the stand-in Drive holds it (null: no file). */
export interface Drive {
  text: string | null;
  /** how many times a connection exchanged Google's code at the token Worker */
  exchanges?: number;
  /** each Drive answer this late, ms (a slow network) */
  delayMs?: number;
  /** the tokens revoked at Google (Delete my Drive save) */
  revoked?: string[];
}

/** The part named `name` of a multipart body. */
function multipartPart(body: string, contentType: string, name: string): string {
  const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
  for (const part of body.split(`--${boundary}`)) {
    if (!part.includes(`name="${name}"`)) continue;
    return part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
  }
  throw new Error(`no part ${name}`);
}

/** The cloud on, answered by the stand-ins; `local`: the save written before the first load. */
export async function standIns(page: Page, drive: Drive, local?: SaveData): Promise<void> {
  await page.addInitScript(
    ([key, saveKey, save]) => {
      localStorage.setItem(key!, '1');
      if (save && !localStorage.getItem('e2e.seeded')) {
        localStorage.setItem(saveKey!, save);
        localStorage.setItem('e2e.seeded', '1');
      }
    },
    [E2E_CLOUD_KEY, SAVE_KEY, local ? encodedSave(local) : ''],
  );
  await page.route('https://accounts.google.com/gsi/client', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: FAKE_GIS }),
  );
  await page.route('https://oauth2.googleapis.com/revoke?**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    (drive.revoked ??= []).push(new URL(r.request().url()).searchParams.get('token')!);
    return r.fulfill({ headers: CORS, json: {} });
  });
  await page.route('**/__token/**', (r) => {
    const exchange = r.request().url().endsWith('/exchange');
    if (exchange) drive.exchanges = (drive.exchanges ?? 0) + 1;
    return r.fulfill({
      json: exchange
        ? { access_token: 'at', expires_in: 3599, refresh_token: 'rt' }
        : { access_token: 'at', expires_in: 3599 },
    });
  });
  await page.route('https://www.googleapis.com/**', async (r: Route) => {
    const req = r.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (drive.delayMs) await new Promise((res) => setTimeout(res, drive.delayMs));
    if (url.pathname === '/drive/v3/about')
      return r.fulfill({ headers: CORS, json: { user: { emailAddress: 'me@example.com' } } });
    if (url.pathname === '/drive/v3/files' && method === 'GET')
      return r.fulfill({
        headers: CORS,
        json: { files: drive.text === null ? [] : [{ id: 'f1' }] },
      });
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      drive.text = multipartPart(req.postData()!, req.headers()['content-type']!, 'file');
      return r.fulfill({ headers: CORS, json: { id: 'f1' } });
    }
    if (url.pathname.endsWith('/f1')) {
      if (drive.text === null) return r.fulfill({ status: 404, headers: CORS, body: '{}' });
      if (method === 'PATCH') drive.text = req.postData();
      if (method === 'DELETE') drive.text = null;
      if (url.searchParams.get('alt') === 'media')
        return r.fulfill({ headers: CORS, body: drive.text! });
      return r.fulfill({ headers: CORS, json: { id: 'f1' } });
    }
    return r.fulfill({ status: 404, headers: CORS, body: '{}' });
  });
}
