# superdoc-embed

**Embed a real Word (DOCX) editor into any website — in any programming language.**

One `<script>` tag gives you an in-browser DOCX editor with tracked changes, comments,
tables, headers/footers and export. Your backend only needs to implement **two HTTP
endpoints** — so it works with PHP, Laravel, Python, Django, Flask, Node, Express, Go,
Java, Spring, Rails, .NET, WordPress, or anything else that can read and write a file.

Built on [SuperDoc](https://superdoc.dev) (AGPL-3.0 engine, loaded separately from CDN
or your own host). This wrapper is MIT.

```
┌──────────────┐   GET /doc      ┌──────────────────────┐
│  Browser      │ ─────────────► │  Your backend        │
│  superdoc-    │                 │  (any language):     │
│  embed widget │ ◄───────────── │  serve a .docx       │
│  (edit DOCX)  │   POST /save    │  store a .docx       │
└──────────────┘   (file)        └──────────────────────┘
```

## Install (3 ways)

**1. Drop in the file** — copy `superdoc-embed.js` next to your page:

```html
<script src="/superdoc-embed.js"></script>
<div data-superdoc-embed data-src="/doc" data-save-url="/save" style="height:70vh"></div>
```

**2. CDN (after you publish this repo):**

```html
<script src="https://cdn.jsdelivr.net/gh/<you>/superdoc-embed@main/superdoc-embed.js"></script>
```

**3. npm:**

```bash
npm install superdoc-embed   # then: import 'superdoc-embed'
```

No build step, no bundler, no framework. The widget loads the SuperDoc engine itself
from jsDelivr (pinnable via `data-cdn-version`).

## The backend contract (2 endpoints)

Any language, any framework. Exactly what every file in `examples/` implements:

| Endpoint | Method | Returns |
|---|---|---|
| `/doc` | GET | a `.docx` file (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) |
| `/save` | POST | accepts `multipart/form-data` with field **`file`**, replies `{"ok":true,"saved":"...","bytes":N}` |

That's the whole integration surface. Widget options map to these via `data-src` and
`data-save-url` — point them at whatever URLs your app already has.

## Quick start by language

Each example is complete and runnable (zero dependencies unless noted):

| Language | Run |
|---|---|
| Plain PHP | `cd examples/php && php -S localhost:8000 index.php` |
| Python 3 | `cd examples/python && python3 app.py` |
| Node.js | `cd examples/node && node server.js` |
| Go | `cd examples/go && go run main.go` |
| Java 17+ | `cd examples/java && java SuperDocServer.java` |
| Laravel | see [`examples/frameworks/laravel.md`](examples/frameworks/laravel.md) |
| Django / Flask | see [`examples/frameworks/python.md`](examples/frameworks/python.md) |
| Express | see [`examples/frameworks/node.md`](examples/frameworks/node.md) |
| Spring Boot | see [`examples/frameworks/java.md`](examples/frameworks/java.md) |
| Rails | see [`examples/frameworks/ruby.md`](examples/frameworks/ruby.md) |

Open `http://localhost:8000` after starting any of them.

## Widget reference

All configuration is declarative — works from any templating language (Blade, Jinja,
ERB, Thymeleaf, plain HTML…):

```html
<div
  id="editor"
  data-superdoc-embed
  data-src="/api/documents/42.docx"   <!-- GET: where the .docx comes from -->
  data-save-url="/api/documents/42"   <!-- POST: where the edited .docx goes -->
  data-mode="editing"                 <!-- editing | viewing | suggesting -->
  data-export-name="invoice"          <!-- filename for save/download -->
  data-locale="id"                    <!-- widget chrome: en id es pt fr de zh ja -->
  data-user-name="Budi"               <!-- author of tracked changes -->
  data-user-email="budi@example.com"
  data-height="70vh"
  data-save-headers='{"X-API-Key":"..."}'   <!-- extra headers on save -->
  data-config='{"title":"Invoice"}'         <!-- ANY SuperDoc Config option as JSON -->
  style="height:70vh"
></div>
<script src="/superdoc-embed.js"></script>
```

### Programmatic API

```js
const ed = SuperDocEmbed.mount('#editor', { src: '/doc', saveUrl: '/save' });

await ed.save();          // POST edited DOCX -> resolves with server JSON
await ed.download();      // trigger browser download of the edited DOCX
ed.setMode('viewing');    // editing | viewing | suggesting
ed.openFile(file);        // swap in a local File/Blob
ed.destroy();             // tear down (safe to call twice)

SuperDocEmbed.configure({ cdnVersion: '2.36.0' });  // global defaults
SuperDocEmbed.i18n.my = { edit: 'Ubah', save: 'Simpan' };  // add a locale
```

### Events

Every event bubbles — listen anywhere:

```js
document.getElementById('editor').addEventListener('superdoc:save', (e) => {
  console.log('server said:', e.detail.response);   // {"ok":true,...}
});
```

| Event | `detail` | Fired when |
|---|---|---|
| `superdoc:ready` | `{embed, superdoc}` | editor mounted & document loaded |
| `superdoc:save` | `{response}` | server accepted the POST |
| `superdoc:download` | `{exportName}` | browser download triggered |
| `superdoc:open` | `{name}` | a local file was loaded |
| `superdoc:mode` | `{mode}` | document mode changed |
| `superdoc:error` | `{phase, error}` | `engine` \| `content` \| `save` \| `download` \| `open` failed |

Widget state is also exposed as attributes for CSS/testing:
`data-sde-state="loading|ready|error|destroyed"`, `data-sde-save="idle|saving|saved|error"`.

### Hooks (custom save pipeline)

```js
SuperDocEmbed.mount('#editor', {
  src: '/doc',
  saveUrl: '/save',
  beforeSave: async (blob) => {           // mutate or cancel (return null)
    if (!confirm('Simpan perubahan?')) return null;
    return blob;
  },
  afterSave: async (json) => { toast('Tersimpan!'); }
});
```

### Theming

Plain CSS variables — no fork needed:

```css
#editor {
  --sde-accent: #1f6feb;
  --sde-radius: 10px;
  --sde-bg: #ffffff;
  --sde-fg: #1f2328;
  --sde-border: #d0d7de;
}
```

## Self-hosting the engine (CSP / offline / AGPL compliance)

The default CDN build needs `script-src https://cdn.jsdelivr.net` in your CSP. To
self-host (also required if you modify the engine under AGPL):

```bash
npm pack superdoc            # -> superdoc-2.36.0.tgz
tar xzf superdoc-2.36.0.tgz  # -> package/dist-cdn/
```

Serve `package/dist-cdn/` from your own origin and point the widget at it:

```html
<div data-superdoc-embed
     data-cdn-base="/assets/superdoc/dist-cdn"
     data-src="/doc" data-save-url="/save"></div>
```

## Lisensi / License

- **This wrapper** (`superdoc-embed.js`, examples, docs): **MIT** — see [LICENSE](LICENSE).
- **SuperDoc engine**: © Harbour, **AGPL-3.0**, loaded separately (CDN or self-hosted).
  Unmodified CDN use does not impose obligations on your code. If you *modify* the
  engine and serve it to users, AGPL applies to your modified engine. Commercial
  licensing: https://superdoc.dev

## Repository layout

```
superdoc-embed/
├── superdoc-embed.js        # the widget (single file, zero deps)
├── LICENSE                  # MIT
├── examples/
│   ├── index.html           # demo page (used by every backend)
│   ├── shared/sample.docx   # demo document
│   ├── php/  python/  node/  go/  java/   # runnable reference backends
│   └── frameworks/          # Laravel, Django/Flask, Express, Spring, Rails guides
└── README.md
```
