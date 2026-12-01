/*!
 * superdoc-embed v1.0.0
 * Embed the SuperDoc DOCX editor in any web page with one <script> tag.
 * Works with any backend language: the contract is two HTTP endpoints
 * (GET a .docx, POST an edited .docx) — no SDK, no bundler, no framework.
 *
 * MIT license. The SuperDoc engine is (c) Harbour, AGPL-3.0, and is loaded
 * separately from a CDN or your own host — see README "Lisensi".
 */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var CDN_TEMPLATE = 'https://cdn.jsdelivr.net/npm/superdoc@{version}/dist-cdn';
  var DEFAULT_VERSION = '2.36.0';
  var MODES = ['editing', 'viewing', 'suggesting'];
  var STATE_ATTR = 'data-sde-state';
  var SAVE_ATTR = 'data-sde-save';

  var defaults = {
    cdnVersion: DEFAULT_VERSION,
    cdnBase: CDN_TEMPLATE, // may contain {version}
    mode: 'editing',
    locale: 'en',
    exportName: 'document',
    height: '640px',
    controls: 'default', // 'default' built-in SuperDoc UI | 'none' headless for custom UI
    showOpen: true,
    showDownload: true,
    userName: '',
    userEmail: '',
    saveHeaders: null, // object merged into save request headers
    beforeSave: null,  // async (blob) => blob | null  (null cancels the save)
    afterSave: null    // async (responseJson) => void
  };

  // Widget chrome strings. English is the fallback; extend at runtime:
  //   SuperDocEmbed.i18n.my = { edit: '...' }  -> data-locale="my"
  var i18n = {
    en: { edit: 'Edit', view: 'View', suggest: 'Suggest', open: 'Open', save: 'Save', download: 'Download', saving: 'Saving…', saved: 'Saved', failed: 'Failed', engineError: 'Could not load the SuperDoc engine.', notReady: 'Editor not ready.' },
    id: { edit: 'Edit', view: 'Lihat', suggest: 'Saran', open: 'Buka', save: 'Simpan', download: 'Unduh', saving: 'Menyimpan…', saved: 'Tersimpan', failed: 'Gagal', engineError: 'Gagal memuat engine SuperDoc.', notReady: 'Editor belum siap.' },
    es: { edit: 'Editar', view: 'Ver', suggest: 'Sugerir', open: 'Abrir', save: 'Guardar', download: 'Descargar', saving: 'Guardando…', saved: 'Guardado', failed: 'Error', engineError: 'No se pudo cargar el motor de SuperDoc.', notReady: 'Editor no listo.' },
    pt: { edit: 'Editar', view: 'Ver', suggest: 'Sugerir', open: 'Abrir', save: 'Salvar', download: 'Baixar', saving: 'Salvando…', saved: 'Salvo', failed: 'Falhou', engineError: 'Não foi possível carregar o mecanismo do SuperDoc.', notReady: 'Editor não pronto.' },
    fr: { edit: 'Modifier', view: 'Afficher', suggest: 'Suggérer', open: 'Ouvrir', save: 'Enregistrer', download: 'Télécharger', saving: 'Enregistrement…', saved: 'Enregistré', failed: 'Échec', engineError: 'Impossible de charger le moteur SuperDoc.', notReady: 'Éditeur pas prêt.' },
    de: { edit: 'Bearbeiten', view: 'Ansehen', suggest: 'Vorschlagen', open: 'Öffnen', save: 'Speichern', download: 'Herunterladen', saving: 'Speichert…', saved: 'Gespeichert', failed: 'Fehlgeschlagen', engineError: 'SuperDoc-Engine konnte nicht geladen werden.', notReady: 'Editor nicht bereit.' },
    zh: { edit: '编辑', view: '查看', suggest: '建议', open: '打开', save: '保存', download: '下载', saving: '保存中…', saved: '已保存', failed: '失败', engineError: '无法加载 SuperDoc 引擎。', notReady: '编辑器未就绪。' },
    ja: { edit: '編集', view: '表示', suggest: '提案', open: '開く', save: '保存', download: 'ダウンロード', saving: '保存中…', saved: '保存しました', failed: '失敗', engineError: 'SuperDocエンジンを読み込めませんでした。', notReady: 'エディター未準備。' }
  };

  var enginePromise = null;
  var styleInjected = false;

  function t(key, locale) {
    var table = i18n[locale] || i18n.en;
    return table[key] != null ? table[key] : (i18n.en[key] != null ? i18n.en[key] : key);
  }

  function dispatch(el, name, detail) {
    el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail || {} }));
  }

  function setState(el, state) { el.setAttribute(STATE_ATTR, state); }
  function setSaveState(el, state) { el.setAttribute(SAVE_ATTR, state); }

  function boolAttr(value, fallback) {
    if (value == null) return fallback;
    if (value === '' || value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return fallback;
  }

  function jsonAttr(value, fallback) {
    if (!value) return fallback;
    try {
      var parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (err) {
      console.warn('SuperDocEmbed: invalid JSON attribute, ignored.', err);
      return fallback;
    }
  }

  function injectStyles() {
    if (styleInjected || document.getElementById('superdoc-embed-style')) { styleInjected = true; return; }
    var css = [
      '.sde{--sde-bg:#ffffff;--sde-fg:#1f2328;--sde-muted:#57606a;--sde-border:#d0d7de;--sde-accent:#0969da;--sde-radius:8px;display:flex;flex-direction:column;border:1px solid var(--sde-border);border-radius:var(--sde-radius);overflow:hidden;background:var(--sde-bg);color:var(--sde-fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
      '.sde-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;border-bottom:1px solid var(--sde-border);background:var(--sde-bg)}',
      '.sde-group{display:flex;gap:4px;align-items:center}',
      '.sde-spacer{flex:1 1 auto}',
      '.sde-btn{appearance:none;border:1px solid var(--sde-border);background:var(--sde-bg);color:var(--sde-fg);border-radius:6px;padding:5px 11px;font:inherit;cursor:pointer;white-space:nowrap}',
      '.sde-btn:hover:not(:disabled){border-color:var(--sde-accent);color:var(--sde-accent)}',
      '.sde-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.sde-btn[aria-pressed="true"]{background:var(--sde-accent);border-color:var(--sde-accent);color:#fff}',
      '.sde-status{font-size:12px;color:var(--sde-muted);padding:0 4px;min-width:1em}',
      '.sde-status[data-kind="error"]{color:#cf222e}',
      '.sde-status[data-kind="ok"]{color:#1a7f37}',
      '.sde-host{position:relative;min-height:0;flex:1 1 auto}',
      '.sde-host>.sde-placeholder{display:flex;align-items:center;justify-content:center;height:100%;min-height:180px;color:var(--sde-muted);font-size:13px;padding:24px;text-align:center}'
    ].join('');
    var style = document.createElement('style');
    style.id = 'superdoc-embed-style';
    style.textContent = css;
    document.head.appendChild(style);
    styleInjected = true;
  }

  // Load the SuperDoc engine once, no matter how many widgets mount.
  function loadEngine(cfg) {
    if (global.SuperDoc) return Promise.resolve(global.SuperDoc);
    if (enginePromise) return enginePromise;
    var base = (cfg.cdnBase || CDN_TEMPLATE).replace('{version}', cfg.cdnVersion || DEFAULT_VERSION);
    enginePromise = new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = base + '/superdoc.min.css';
      document.head.appendChild(link);

      var script = document.createElement('script');
      script.src = base + '/superdoc.min.js';
      script.async = true;
      script.onload = function () {
        if (global.SuperDoc) { resolve(global.SuperDoc); }
        else { enginePromise = null; reject(new Error('SuperDocEmbed: script loaded but window.SuperDoc is missing')); }
      };
      script.onerror = function () {
        enginePromise = null;
        reject(new Error('SuperDocEmbed: failed to load ' + script.src));
      };
      document.head.appendChild(script);
    });
    return enginePromise;
  }

  function readConfig(el, options) {
    var d = el.dataset || {};
    var cfg = Object.assign({}, defaults);

    cfg.src = d.src || null;
    cfg.saveUrl = d.saveUrl || null;
    cfg.mode = MODES.indexOf(d.mode) >= 0 ? d.mode : cfg.mode;
    cfg.locale = d.locale || cfg.locale;
    cfg.exportName = d.exportName || cfg.exportName;
    cfg.height = d.height || cfg.height;
    cfg.controls = d.controls === 'none' ? 'none' : 'default';
    cfg.cdnVersion = d.cdnVersion || cfg.cdnVersion;
    cfg.cdnBase = d.cdnBase || cfg.cdnBase;
    cfg.userName = d.userName || cfg.userName;
    cfg.userEmail = d.userEmail || cfg.userEmail;
    cfg.showOpen = boolAttr(d.open, cfg.showOpen);
    cfg.showDownload = boolAttr(d.download, cfg.showDownload);
    cfg.saveHeaders = Object.assign({}, jsonAttr(d.saveHeaders, null), cfg.saveHeaders);

    // data-config='{"..."}' passes ANY SuperDoc option through untouched —
    // collaboration, themes, ui, plugins: the full Config surface.
    cfg.config = jsonAttr(d.config, null) || {};

    // Programmatic options win over attributes; attributes win over defaults.
    Object.assign(cfg, options || {});
    if (cfg.mode && MODES.indexOf(cfg.mode) < 0) cfg.mode = defaults.mode;
    return cfg;
  }

  function mount(target, options) {
    var el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el || el.nodeType !== 1) throw new Error('SuperDocEmbed: mount target not found: ' + target);
    if (el.__superdocEmbed) return el.__superdocEmbed; // idempotent

    injectStyles();
    var cfg = readConfig(el, options);
    var strings = function (key) { return t(key, cfg.locale); };

    el.classList.add('sde');
    el.innerHTML = '';
    setState(el, 'loading');

    // --- control bar -------------------------------------------------------
    var bar = document.createElement('div');
    bar.className = 'sde-bar';

    var modeGroup = document.createElement('div');
    modeGroup.className = 'sde-group';
    var modeButtons = {};
    [['editing', 'edit'], ['viewing', 'view'], ['suggesting', 'suggest']].forEach(function (pair) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sde-btn';
      btn.textContent = strings(pair[1]);
      btn.setAttribute('aria-pressed', String(pair[0] === cfg.mode));
      btn.disabled = true;
      btn.addEventListener('click', function () { controller.setMode(pair[0]); });
      modeButtons[pair[0]] = btn;
      modeGroup.appendChild(btn);
    });

    var openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'sde-btn';
    openBtn.textContent = strings('open');
    openBtn.disabled = true;

    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    fileInput.hidden = true;

    var saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'sde-btn';
    saveBtn.textContent = strings('save');
    saveBtn.disabled = true;

    var downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'sde-btn';
    downloadBtn.textContent = strings('download');
    downloadBtn.disabled = true;

    var status = document.createElement('span');
    status.className = 'sde-status';
    status.setAttribute('role', 'status');

    function setStatus(text, kind) {
      status.textContent = text || '';
      if (kind) status.setAttribute('data-kind', kind); else status.removeAttribute('data-kind');
    }

    var left = document.createElement('div');
    left.className = 'sde-group';
    if (cfg.showOpen) { left.appendChild(openBtn); left.appendChild(fileInput); }
    left.appendChild(modeGroup);

    var right = document.createElement('div');
    right.className = 'sde-group';
    if (cfg.saveUrl) right.appendChild(saveBtn);
    if (cfg.showDownload) right.appendChild(downloadBtn);
    right.appendChild(status);

    bar.appendChild(left);
    bar.appendChild(document.createElement('span')).className = 'sde-spacer';
    bar.appendChild(right);

    var host = document.createElement('div');
    host.className = 'sde-host';
    var placeholder = document.createElement('div');
    placeholder.className = 'sde-placeholder';
    placeholder.textContent = strings('saving') === 'Saving…' ? 'Loading editor…' : strings('notReady');
    host.appendChild(placeholder);

    el.appendChild(bar);
    el.appendChild(host);
    if (cfg.height) el.style.height = cfg.height;

    // --- controller --------------------------------------------------------
    var controller = {
      version: VERSION,
      config: cfg,
      instance: null,
      el: el,
      setMode: setMode,
      save: save,
      download: download,
      openFile: openFile,
      destroy: destroy
    };

    function setButtonsEnabled(on) {
      Object.keys(modeButtons).forEach(function (k) { modeButtons[k].disabled = !on; });
      if (cfg.showOpen) openBtn.disabled = !on;
      saveBtn.disabled = !on;
      downloadBtn.disabled = !on;
    }

    function setMode(mode) {
      if (MODES.indexOf(mode) < 0) throw new Error('SuperDocEmbed: unknown mode ' + mode);
      if (!controller.instance) { setStatus(strings('notReady'), 'error'); return; }
      cfg.mode = mode;
      controller.instance.setDocumentMode(mode);
      Object.keys(modeButtons).forEach(function (k) {
        modeButtons[k].setAttribute('aria-pressed', String(k === mode));
      });
      dispatch(el, 'superdoc:mode', { mode: mode });
    }

    function exportBlob() {
      return Promise.resolve(controller.instance.export({
        exportType: ['docx'],
        triggerDownload: false,
        exportedName: cfg.exportName
      })).then(function (blob) {
        if (!blob || typeof blob !== 'object' || typeof blob.size !== 'number') {
          throw new Error('SuperDocEmbed: export() did not return a Blob');
        }
        return blob;
      });
    }

    function save() {
      if (!controller.instance) {
        setStatus(strings('notReady'), 'error');
        return Promise.reject(new Error('SuperDocEmbed: editor not ready'));
      }
      if (!cfg.saveUrl) {
        return download(); // no endpoint configured: save behaves as download
      }
      setSaveState(el, 'saving');
      saveBtn.disabled = true;
      setStatus(strings('saving'));

      return exportBlob()
        .then(function (blob) { return cfg.beforeSave ? cfg.beforeSave(blob) : blob; })
        .then(function (blob) {
          if (!blob) { // hook cancelled the save
            setSaveState(el, 'idle');
            setStatus('');
            return null;
          }
          var form = new FormData();
          form.append('file', blob, cfg.exportName + '.docx');
          var headers = Object.assign({}, cfg.saveHeaders);
          var meta = document.querySelector('meta[name="csrf-token"]');
          if (meta && meta.content && !headers['X-CSRF-TOKEN']) headers['X-CSRF-TOKEN'] = meta.content;

          return fetch(cfg.saveUrl, {
            method: 'POST',
            body: form,
            credentials: 'same-origin',
            headers: headers
          }).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
            return res.json().catch(function () { return {}; });
          }).then(function (json) {
            setSaveState(el, 'saved');
            setStatus(strings('saved'), 'ok');
            dispatch(el, 'superdoc:save', { response: json });
            if (cfg.afterSave) return Promise.resolve(cfg.afterSave(json)).then(function () { return json; });
            return json;
          });
        })
        .catch(function (err) {
          setSaveState(el, 'error');
          setStatus(strings('failed') + (err && err.message ? ': ' + err.message : ''), 'error');
          dispatch(el, 'superdoc:error', { phase: 'save', error: err });
          throw err;
        })
        .finally(function () { saveBtn.disabled = false; });
    }

    function download() {
      if (!controller.instance) {
        setStatus(strings('notReady'), 'error');
        return Promise.reject(new Error('SuperDocEmbed: editor not ready'));
      }
      return Promise.resolve(controller.instance.export({
        exportType: ['docx'],
        triggerDownload: true,
        exportedName: cfg.exportName
      })).then(function (result) {
        dispatch(el, 'superdoc:download', { exportedName: cfg.exportName });
        return result;
      }).catch(function (err) {
        dispatch(el, 'superdoc:error', { phase: 'download', error: err });
        throw err;
      });
    }

    function remountWith(file) {
      destroy(true);
      var next = mount(el, Object.assign({}, options, { src: file }));
      return next;
    }

    function openFile(file) {
      if (!file) return Promise.reject(new Error('SuperDocEmbed: no file given'));
      if (!controller.instance) return Promise.reject(new Error('SuperDocEmbed: editor not ready'));
      setStatus('');
      // replaceFile keeps the live editor identity; fall back to a clean
      // remount when the active editor cannot swap documents in place.
      return Promise.resolve(controller.instance.replaceFile(file)).catch(function () {
        return remountWith(file);
      }).then(function () {
        dispatch(el, 'superdoc:open', { name: file.name || null });
      }).catch(function (err) {
        dispatch(el, 'superdoc:error', { phase: 'open', error: err });
        throw err;
      });
    }

    function destroy(keepElement) {
      try { if (controller.instance) controller.instance.destroy(); } catch (err) { /* teardown best-effort */ }
      controller.instance = null;
      delete el.__superdocEmbed;
      if (!keepElement) {
        el.innerHTML = '';
        el.classList.remove('sde');
        el.removeAttribute(STATE_ATTR);
        el.removeAttribute(SAVE_ATTR);
        el.style.height = '';
        setState(el, 'destroyed');
      }
    }

    openBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) openFile(fileInput.files[0]);
      fileInput.value = '';
    });
    saveBtn.addEventListener('click', function () { controller.save().catch(function () {}); });
    downloadBtn.addEventListener('click', function () { controller.download().catch(function () {}); });

    el.__superdocEmbed = controller;

    // --- boot --------------------------------------------------------------
    setStatus('…');
    loadEngine(cfg).then(function (SuperDoc) {
      if (!el.__superdocEmbed) return; // destroyed while loading

      var userCfg = cfg.config || {};
      var sdConfig = Object.assign({}, userCfg);
      sdConfig.selector = host;
      if (sdConfig.documentMode == null) sdConfig.documentMode = cfg.mode;
      if (sdConfig.document == null && cfg.src) sdConfig.document = cfg.src;
      if (cfg.controls === 'none' && sdConfig.ui == null) sdConfig.ui = false;
      if (cfg.userName || cfg.userEmail) {
        sdConfig.user = sdConfig.user || { name: cfg.userName || 'User', email: cfg.userEmail || '' };
      }

      var userReady = sdConfig.onReady;
      sdConfig.onReady = function (payload) {
        if (el.__superdocEmbed !== controller) return;
        setState(el, 'ready');
        setStatus('');
        setButtonsEnabled(true);
        if (placeholder.parentNode) placeholder.parentNode.removeChild(placeholder);
        dispatch(el, 'superdoc:ready', { embed: controller, superdoc: (payload && payload.superdoc) || controller.instance });
        if (typeof userReady === 'function') userReady(payload);
      };

      var userContentError = sdConfig.onContentError;
      sdConfig.onContentError = function (payload) {
        dispatch(el, 'superdoc:error', { phase: 'content', error: payload && payload.error });
        if (typeof userContentError === 'function') userContentError(payload);
      };

      controller.instance = new SuperDoc(sdConfig);
    }).catch(function (err) {
      if (el.__superdocEmbed !== controller) return;
      setState(el, 'error');
      setStatus(strings('engineError'), 'error');
      placeholder.textContent = strings('engineError') + (err && err.message ? ' (' + err.message + ')' : '');
      console.error(err);
      dispatch(el, 'superdoc:error', { phase: 'engine', error: err });
    });

    return controller;
  }

  function scan(root) {
    var nodes = (root || document).querySelectorAll('[data-superdoc-embed]');
    var mounted = [];
    for (var i = 0; i < nodes.length; i++) {
      try { mounted.push(mount(nodes[i])); }
      catch (err) { console.error(err); }
    }
    return mounted;
  }

  function configure(partial) {
    Object.assign(defaults, partial || {});
    return defaults;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { scan(); });
  } else {
    scan();
  }

  global.SuperDocEmbed = {
    version: VERSION,
    mount: mount,
    scan: scan,
    configure: configure,
    i18n: i18n,
    defaults: defaults
  };
})(window);
