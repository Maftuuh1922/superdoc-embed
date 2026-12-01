# Node.js integrations (Express & plain http)

For a zero-dependency runnable server, use [`../node/server.js`](../node/server.js).

## Express

```bash
npm install express multer
```

```js
// server.js
import express from 'express';
import multer from 'multer';
import { zipOpen } from 'unzipper';           // or validate with any zip reader
import path from 'node:path';
import fs from 'node:fs/promises';

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50e6 } });
const DOCX_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

app.use(express.static('public'));            // serves superdoc-embed.js + index.html

// GET — current .docx
app.get('/doc', (req, res) => {
  res.type(DOCX_CT).sendFile(path.resolve('sample.docx'));
});

// POST — edited .docx (multipart field "file")
app.post('/save', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'missing multipart field "file"' });
  if (!req.file.buffer.subarray(0, 2).equals(Buffer.from('PK'))) {
    return res.status(415).json({ ok: false, error: 'not a DOCX (zip) file' });
  }
  const name = `saved-${Date.now()}-${req.file.originalname}`;
  await fs.writeFile(path.join('uploads', name), req.file.buffer);
  res.json({ ok: true, saved: name, bytes: req.file.buffer.length });
});

app.listen(8000, () => console.log('http://localhost:8000'));
```

`multer` `memoryStorage()` keeps it simple; switch to `diskStorage` for large files.

## Plain Node (no dependencies)

Copy [`../node/server.js`](../node/server.js) — it implements multipart parsing by
hand with `node:http` only, so there is nothing to `npm install`.

## NestJS / Fastify

Same two routes; with Fastify use `@fastify/multipart`, with Nest use
`FileInterceptor` from `@nestjs/platform-express` (multer under the hood). The widget
does not care which — it only POSTs `multipart/form-data` with field `file`.
