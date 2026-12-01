#!/usr/bin/env node
/**
 * superdoc-embed reference backend — Node.js, zero dependencies.
 *
 * Run:  node server.js
 * Then open http://localhost:8000
 *
 * Same contract as every other example:
 *   GET  /                 -> demo HTML page
 *   GET  /doc              -> a .docx file
 *   POST /save             -> accept the edited .docx (multipart field "file")
 *   GET  /superdoc-embed.js -> the widget
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SAMPLE = path.join(ROOT, '..', 'shared', 'sample.docx');
const WIDGET = path.join(ROOT, '..', '..', 'superdoc-embed.js');
const PAGE = path.join(ROOT, '..', 'index.html');
const SAVE_DIR = path.join(ROOT, 'saved');
const DOCX_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_BODY = 50 * 1024 * 1024;

/** Extract the first `file` part from a multipart/form-data body. */
function parseMultipart(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!match) return null;
  const boundary = Buffer.from('--' + (match[1] || match[2]).trim());
  const parts = [];
  let start = body.indexOf(boundary);
  while (start !== -1) {
    const next = body.indexOf(boundary, start + boundary.length);
    parts.push({ start, end: next === -1 ? body.length : next });
    if (next === -1) break;
    start = next;
  }
  for (const { start: s, end: e } of parts) {
    let chunk = body.slice(s + boundary.length, e);
    if (chunk[0] === 0x2d && chunk[1] === 0x2d) continue; // closing --boundary--
    if (chunk[0] === 0x0d && chunk[1] === 0x0a) chunk = chunk.slice(2); // CRLF after boundary
    const headerEnd = chunk.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headers = chunk.slice(0, headerEnd).toString('utf8');
    let data = chunk.slice(headerEnd + 4);
    if (data.length >= 2 && data[data.length - 2] === 0x0d && data[data.length - 1] === 0x0a) {
      data = data.slice(0, -2); // trailing CRLF before the next boundary
    }
    if (!/name="file"/i.test(headers)) continue;
    const fn = /filename="([^"]*)"/i.exec(headers);
    return { name: fn ? fn[1] : 'document.docx', data };
  }
  return null;
}

function send(res, code, body, ctype, extra) {
  res.writeHead(code, Object.assign({ 'Content-Type': ctype, 'Content-Length': Buffer.byteLength(body) }, extra || {}));
  res.end(body);
}

const sendJson = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /' || route === 'GET /index.html') {
    return send(res, 200, fs.readFileSync(PAGE), 'text/html; charset=utf-8');
  }
  if (route === 'GET /superdoc-embed.js') {
    return send(res, 200, fs.readFileSync(WIDGET), 'application/javascript; charset=utf-8');
  }
  if (route === 'GET /doc') {
    if (!fs.existsSync(SAMPLE)) return sendJson(res, 404, { ok: false, error: 'sample.docx not found' });
    return send(res, 200, fs.readFileSync(SAMPLE), DOCX_CT, { 'Content-Disposition': 'inline; filename="sample.docx"' });
  }
  if (route === 'POST /save') {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const ctype = req.headers['content-type'] || '';
      let name, data;
      if (ctype.includes('multipart/form-data')) {
        const part = parseMultipart(body, ctype);
        if (!part) return sendJson(res, 400, { ok: false, error: 'missing multipart field "file"' });
        ({ name, data } = part);
      } else {
        name = req.headers['x-filename'] || 'document.docx';
        data = body;
      }
      if (!data.length) return sendJson(res, 400, { ok: false, error: 'empty body' });
      if (!(data[0] === 0x50 && data[1] === 0x4b)) { // 'PK'
        return sendJson(res, 415, { ok: false, error: 'not a DOCX (zip) file' });
      }
      fs.mkdirSync(SAVE_DIR, { recursive: true });
      const safe = path.basename(name).replace(/[^A-Za-z0-9._-]/g, '_');
      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      const target = path.join(SAVE_DIR, `${stamp}-${safe}`);
      fs.writeFileSync(target, data);
      return sendJson(res, 200, { ok: true, saved: path.basename(target), bytes: data.length });
    });
    return;
  }
  sendJson(res, 404, { ok: false, error: `not found: ${url.pathname}` });
});

const port = Number(process.argv[2]) || 8000;
server.listen(port, '127.0.0.1', () => {
  console.log(`superdoc-embed node backend: http://127.0.0.1:${port}`);
});
