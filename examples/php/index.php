<?php
/**
 * superdoc-embed reference backend — plain PHP, zero dependencies.
 *
 * Run:  php -S localhost:8000 index.php
 * Then open http://localhost:8000
 *
 * Contract implemented here (identical in every language example):
 *   GET  /          -> the demo HTML page
 *   GET  /doc       -> a .docx file
 *   POST /save      -> accept the edited .docx (multipart field "file")
 *   GET  /superdoc-embed.js -> the widget
 */

declare(strict_types=1);

const DOC_PATH = __DIR__ . '/../shared/sample.docx';
const SAVE_DIR = __DIR__ . '/saved';

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

// --- static: widget + demo page -------------------------------------------
if ($path === '/superdoc-embed.js') {
    header('Content-Type: application/javascript; charset=utf-8');
    readfile(__DIR__ . '/../../superdoc-embed.js');
    return;
}
if ($path === '/' || $path === '/index.html') {
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/../index.html');
    return;
}

// --- GET /doc ---------------------------------------------------------------
if ($path === '/doc' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    if (!is_file(DOC_PATH)) {
        http_response_code(404);
        header('Content-Type: application/json');
        echo json_encode(['ok' => false, 'error' => 'sample.docx not found']);
        return;
    }
    header('Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    header('Content-Length: ' . (string) filesize(DOC_PATH));
    header('Content-Disposition: inline; filename="sample.docx"');
    readfile(DOC_PATH);
    return;
}

// --- POST /save -------------------------------------------------------------
if ($path === '/save' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    header('Content-Type: application/json; charset=utf-8');

    $file = $_FILES['file'] ?? null;
    if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'missing multipart field "file"']);
        return;
    }
    // Validate: real ZIP container (every DOCX is a zip), not just the extension.
    $head = fopen($file['tmp_name'], 'rb');
    $magic = $head ? fread($head, 4) : '';
    if ($head) fclose($head);
    if ($magic !== "PK\x03\x04") {
        http_response_code(415);
        echo json_encode(['ok' => false, 'error' => 'not a DOCX (zip) file']);
        return;
    }

    if (!is_dir(SAVE_DIR)) mkdir(SAVE_DIR, 0775, true);
    $name = preg_replace('/[^A-Za-z0-9._-]/', '_', basename((string) ($file['name'] ?? 'document.docx')));
    $target = SAVE_DIR . '/' . date('Ymd-His') . '-' . $name;

    if (!move_uploaded_file($file['tmp_name'], $target)) {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'could not store upload']);
        return;
    }
    echo json_encode(['ok' => true, 'saved' => basename($target), 'bytes' => (int) $file['size']]);
    return;
}

// --- 404 --------------------------------------------------------------------
http_response_code(404);
header('Content-Type: application/json; charset=utf-8');
echo json_encode(['ok' => false, 'error' => 'not found: ' . $path]);
