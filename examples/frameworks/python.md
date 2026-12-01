# Python integrations (Django & Flask)

Same contract as every other backend: `GET` a `.docx`, `POST` the edited one.

For a zero-dependency runnable server, use [`../python/app.py`](../python/app.py).

## Django

### urls.py

```python
from django.urls import path
from . import views

urlpatterns = [
    path("documents/<int:pk>/edit/", views.edit, name="doc-edit"),
    path("documents/<int:pk>/file/", views.serve, name="doc-file"),
    path("documents/<int:pk>/save/", views.save, name="doc-save"),
]
```

### views.py

```python
import zipfile
from django.http import FileResponse, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views.decorators.http import require_GET, require_POST

from .models import Document


def edit(request, pk):
    doc = get_object_or_404(Document, pk=pk)
    return render(request, "documents/edit.html", {"doc": doc})


@require_GET
def serve(request, pk):
    doc = get_object_or_404(Document, pk=pk)
    return FileResponse(
        doc.file.open("rb"),
        content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        as_attachment=False,
        filename=doc.filename,
    )


@require_POST
def save(request, pk):
    doc = get_object_or_404(Document, pk=pk)
    upload = request.FILES.get("file")
    if upload is None:
        return JsonResponse({"ok": False, "error": 'missing multipart field "file"'}, status=400)

    # A DOCX is a ZIP container — verify before trusting the bytes.
    if upload.read(4) != b"PK\x03\x04":
        return JsonResponse({"ok": False, "error": "not a DOCX (zip) file"}, status=415)
    upload.seek(0)
    try:
        zipfile.ZipFile(upload).testzip()
    except zipfile.BadZipFile:
        return JsonResponse({"ok": False, "error": "corrupt DOCX"}, status=415)
    upload.seek(0)

    doc.file.save(f"{doc.pk}-{upload.name}", upload, save=True)
    return JsonResponse({"ok": True, "saved": doc.file.name, "bytes": upload.size})
```

### templates/documents/edit.html

```html
<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Edit {{ doc.filename }}</title>
</head>
<body>
  <div id="editor"
       data-superdoc-embed
       data-src="{% url 'doc-file' doc.pk %}"
       data-save-url="{% url 'doc-save' doc.pk %}"
       data-mode="editing"
       data-locale="id"
       style="height: 85vh"></div>
  <script src="/static/superdoc-embed.js"></script>
</body>
</html>
```

Django CSRF: add `{% csrf_token %}` inside the form context or read the cookie —
simplest is to pass the header explicitly:

```html
data-save-headers='{"X-CSRFToken":"{{ csrf_token }}"}'
```

## Flask

```python
import zipfile
from flask import Flask, jsonify, request, send_file, send_from_directory

app = Flask(__name__)
DOCX_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@app.get("/")
def index():
    return send_from_directory(".", "index.html")


@app.get("/doc")
def doc():
    return send_file("sample.docx", mimetype=DOCX_CT, as_attachment=False)


@app.post("/save")
def save():
    f = request.files.get("file")
    if f is None:
        return jsonify(ok=False, error='missing multipart field "file"'), 400
    head = f.stream.read(4)
    f.stream.seek(0)
    if head != b"PK\x03\x04" or not zipfile.is_zipfile(f.stream):
        return jsonify(ok=False, error="not a DOCX (zip) file"), 415
    f.stream.seek(0)
    name = f"saved-{f.filename}"
    f.save(name)
    return jsonify(ok=True, saved=name, bytes=f.stream.seek(0, 2))
```

```bash
pip install flask
flask --app app run --port 8000
```
