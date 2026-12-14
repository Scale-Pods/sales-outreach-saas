#!/usr/bin/env node
/**
 * One-time OAuth helper to mint a `SYSTEM_MAIL_REFRESH_TOKEN` for the platform's
 * transactional/notification sender (`automation@scalepods.co`) using the existing
 * `GCP_CLIENT_ID` and `GCP_CLIENT_SECRET` in `.env.local`.
 *
 * Usage:
 *   1) Temporarily free port 3000 (stop `next dev`), then run:
 *      node scripts/connect_system_mailer.mjs
 *      (Reuses the already-registered `http://localhost:3000/api/email/auth/callback/google` URI!)
 *   2) Or pass `--write-env` to write SYSTEM_MAIL_FROM & SYSTEM_MAIL_REFRESH_TOKEN into `.env.local`.
 *   3) Or pass `--port=3456 --path=/callback` if you prefer another registered local Redirect URI.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { google } from 'googleapis';

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const args = process.argv.slice(2);
const argVal = (prefix, def) => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : def;
};
const writeEnv = args.includes('--write-env');
const targetEmail = (argVal('--email=', 'automation@scalepods.co') || 'automation@scalepods.co')
  .trim()
  .toLowerCase();
const port = Number(argVal('--port=', '3000'));
const callbackPath = argVal('--path=', '/api/email/auth/callback/google');

const envPath = path.join(process.cwd(), '.env.local');
loadDotEnv(envPath);

const clientId = (process.env.GCP_CLIENT_ID || '').trim();
const clientSecret = (process.env.GCP_CLIENT_SECRET || '').trim();
if (!clientId || !clientSecret) {
  console.error('Missing GCP_CLIENT_ID or GCP_CLIENT_SECRET in environment / .env.local.');
  process.exit(1);
}

const redirectUri = argVal('--redirect-uri=', `http://localhost:${port}${callbackPath}`);
const expectedState = crypto.randomBytes(16).toString('hex');
const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  login_hint: targetEmail,
  scope: [
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/userinfo.email',
  ],
  state: expectedState,
});

function upsertEnvVar(file, key, val) {
  let content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const regex = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${val}`;
  if (regex.test(content)) {
    content = content.replace(regex, line);
  } else {
    content = `${content.replace(/\s*$/, '')}\n${line}\n`;
  }
  fs.writeFileSync(file, content, 'utf8');
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${port}`);
    if (reqUrl.pathname !== new URL(redirectUri).pathname) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    const err = reqUrl.searchParams.get('error');
    if (err) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end(`Google OAuth error: ${err}`);
      server.close();
      process.exit(1);
    }

    const state = reqUrl.searchParams.get('state');
    const code = reqUrl.searchParams.get('code');
    if (state !== expectedState || !code) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Invalid state or missing authorization code.');
      return;
    }

    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    const { data: userInfo } = await oauth2.userinfo.get();
    const signedEmail = String(userInfo?.email || '').trim().toLowerCase();

    if (!tokens.refresh_token) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end(
        'Google did not return a refresh_token. Remove app access at myaccount.google.com/permissions and retry.'
      );
      console.error('\nERROR: Google did not return a refresh_token.');
      server.close();
      process.exit(1);
    }

    if (signedEmail && signedEmail !== targetEmail) {
      console.warn(
        `\nWARNING: Authorized account "${signedEmail}" does not match target "${targetEmail}".`
      );
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><body style="font-family:system-ui;background:#09090b;color:#f4f4f5;padding:40px;">
        <h2>System Mailer Authorized</h2>
        <p>Account: <strong>${signedEmail || targetEmail}</strong></p>
        <p>You can close this tab and return to your terminal.</p>
      </body></html>`
    );

    if (writeEnv) {
      upsertEnvVar(envPath, 'SYSTEM_MAIL_FROM', signedEmail || targetEmail);
      upsertEnvVar(envPath, 'SYSTEM_MAIL_REFRESH_TOKEN', tokens.refresh_token);
      console.log(`\nUpdated .env.local for ${signedEmail || targetEmail}.`);
      console.log('Add the same SYSTEM_MAIL_FROM & SYSTEM_MAIL_REFRESH_TOKEN values in Vercel Env Vars.');
    } else {
      console.log(`\nAuthorized account: ${signedEmail || targetEmail}`);
      console.log('\nAdd these variables to .env.local AND Vercel Environment Variables:\n');
      console.log(`SYSTEM_MAIL_FROM=${signedEmail || targetEmail}`);
      console.log(`SYSTEM_MAIL_REFRESH_TOKEN=${tokens.refresh_token}\n`);
    }

    server.close();
    process.exit(0);
  } catch (e) {
    console.error('\nOAuth exchange failed:', e?.message || e);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('OAuth token exchange failed. Check terminal output.');
    server.close();
    process.exit(1);
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\nPort ${port} is currently in use (stop Next.js temporarily while running this 1-time auth script, or pass --port=3456 --path=/callback after registering http://localhost:3456/callback in GCP).`
    );
  } else {
    console.error('\nServer error:', err);
  }
  process.exit(1);
});

server.listen(port, 'localhost', () => {
  console.log(`\nListening on ${redirectUri}`);
  console.log(`1. Open this URL in your browser and sign in as ${targetEmail}:\n`);
  console.log(authUrl);
  console.log('');
});
