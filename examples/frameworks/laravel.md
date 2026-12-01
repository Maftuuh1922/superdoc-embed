# Laravel integration

The widget needs two routes. Laravel version any (8–12) — this uses only `Storage`
and `Request`, which have not changed across those versions.

## 1. Routes — `routes/web.php`

```php
use App\Http\Controllers\DocumentController;

Route::get('/documents/{document}/view', [DocumentController::class, 'show'])->name('documents.view');
Route::get('/documents/{document}/file', [DocumentController::class, 'file'])->name('documents.file');
Route::post('/documents/{document}/file', [DocumentController::class, 'save'])->name('documents.save');
```

## 2. Controller — `app/Http/Controllers/DocumentController.php`

```php
<?php

namespace App\Http\Controllers;

use App\Models\Document;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;

class DocumentController extends Controller
{
    /** Page that embeds the editor. */
    public function show(Document $document)
    {
        return view('documents.edit', ['document' => $document]);
    }

    /** GET — serve the current .docx. */
    public function file(Document $document)
    {
        abort_unless(Storage::disk('local')->exists($document->path), 404);

        return Storage::disk('local')->download(
            $document->path,
            $document->filename,
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
        );
    }

    /** POST — accept the edited .docx (multipart field "file"). */
    public function save(Request $request, Document $document)
    {
        Validator::make($request->all(), [
            'file' => ['required', 'file', 'mimes:docx', 'max:51200'], // 50 MB
        ])->validate();

        // Reject anything that is not really a ZIP container (a DOCX always is).
        $zip = new \ZipArchive();
        if ($zip->open($request->file('file')->getRealPath()) !== true) {
            return response()->json(['ok' => false, 'error' => 'not a DOCX'], 415);
        }
        $zip->close();

        $path = $request->file('file')->storeAs(
            'documents', $document->id . '-' . time() . '.docx', 'local'
        );

        $document->update(['path' => $path, 'updated_at' => now()]);

        return response()->json([
            'ok'    => true,
            'saved' => basename($path),
            'bytes' => $request->file('file')->getSize(),
        ]);
    }
}
```

## 3. View — `resources/views/documents/edit.blade.php`

```blade
<!doctype html>
<html lang="id">
<head>
    <meta charset="utf-8">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <title>Edit {{ $document->filename }}</title>
</head>
<body>
    {{-- The widget reads the CSRF meta tag automatically on save. --}}
    <div
        id="editor"
        data-superdoc-embed
        data-src="{{ route('documents.file', $document) }}"
        data-save-url="{{ route('documents.save', $document) }}"
        data-mode="editing"
        data-locale="id"
        data-export-name="{{ pathinfo($document->filename, PATHINFO_FILENAME) }}"
        data-user-name="{{ auth()->user()->name }}"
        data-user-email="{{ auth()->user()->email }}"
        data-save-headers='{"X-Requested-With":"XMLHttpRequest"}'
        style="height: 85vh"
    ></div>

    <script src="{{ asset('superdoc-embed.js') }}"></script>
</body>
</html>
```

## 4. Asset

```bash
cp superdoc-embed.js public/superdoc-embed.js
```

## Notes

- **CSRF**: the widget picks up `<meta name="csrf-token">` and sends it as
  `X-CSRF-TOKEN` on save — nothing extra to configure.
- **`data-save-headers`** is for API tokens or extra headers your middleware expects.
- File validation uses `mimes:docx` **plus** a real `ZipArchive` open, so a renamed
  `.zip` or `.txt` cannot slip through.
- Works the same in Inertia/Livewire/Vue/Blade — the widget is plain DOM.
