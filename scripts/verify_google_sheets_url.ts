import assert from 'node:assert/strict';
import {
  isAllowedGoogleSheetHost,
  isGoogleHtmlSignInResponse,
  parseCsvTextToTable,
  parseGoogleSheetsExportUrl,
} from '../lib/email/lead-importer';

// 1. Parse /edit?gid=12345#gid=12345, /edit#gid=99, and bare /edit URLs
const sheetId = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';

const withQueryAndHash = parseGoogleSheetsExportUrl(
  `https://docs.google.com/spreadsheets/d/${sheetId}/edit?gid=12345#gid=12345`
);
assert.equal(withQueryAndHash.valid, true);
assert.equal(
  withQueryAndHash.exportUrl,
  `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=12345`
);

const withHashOnly = parseGoogleSheetsExportUrl(
  `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=99`
);
assert.equal(withHashOnly.valid, true);
assert.equal(
  withHashOnly.exportUrl,
  `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=99`
);

const bareEdit = parseGoogleSheetsExportUrl(
  `https://docs.google.com/spreadsheets/d/${sheetId}/edit`
);
assert.equal(bareEdit.valid, true);
assert.equal(
  bareEdit.exportUrl,
  `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=0`
);

// 2. Reject non-Google hosts (SSRF protection)
const evil = parseGoogleSheetsExportUrl('https://evil.com/spreadsheets/d/123');
assert.equal(evil.valid, false);
assert.equal(isAllowedGoogleSheetHost('evil.com'), false);
assert.equal(isAllowedGoogleSheetHost('docs.google.com'), true);
assert.equal(isAllowedGoogleSheetHost('doc-0s-8k-sheets.googleusercontent.com'), true);

// 3. Detect HTML login responses vs valid CSV rows
assert.equal(
  isGoogleHtmlSignInResponse('<!DOCTYPE html><html><title>Google Sheets</title></html>'),
  true
);
assert.equal(
  isGoogleHtmlSignInResponse('https://accounts.google.com/ServiceLogin?continue=...'),
  true
);

const validCsv = 'email,first_name,last_name,company\nalice@acme.com,Alice,Ng,Acme';
assert.equal(isGoogleHtmlSignInResponse(validCsv), false);

const parsedTable = parseCsvTextToTable(validCsv);
assert.deepEqual(parsedTable.headers, ['email', 'first_name', 'last_name', 'company']);
assert.equal(parsedTable.rows.length, 1);

console.log('✓ verify_google_sheets_url: all assertions passed.');
