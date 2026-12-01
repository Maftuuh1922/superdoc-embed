// superdoc-embed reference backend — Java 17+ single file, no build tool.
//
// Run:  java SuperDocServer.java
// Then open http://localhost:8000
//
// Same contract as every other example:
//   GET  /                 -> demo HTML page
//   GET  /doc              -> a .docx file
//   POST /save             -> accept the edited .docx (multipart field "file")
//   GET  /superdoc-embed.js -> the widget
//
// Uses the built-in com.sun.net.httpserver + JDK multipart parsing via
// sun.net.httpserver — kept to the JDK so there is nothing to install.

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class SuperDocServer {

    static final Path SAMPLE = Path.of("..", "shared", "sample.docx");
    static final Path WIDGET = Path.of("..", "..", "superdoc-embed.js");
    static final Path PAGE = Path.of("..", "index.html");
    static final Path SAVE_DIR = Path.of("saved");
    static final String DOCX_CT =
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    static final Pattern BOUNDARY = Pattern.compile("boundary=(?:\"([^\"]+)\"|([^;]+))");
    static final Pattern FILENAME = Pattern.compile("filename=\"([^\"]*)\"");
    static final long MAX_BODY = 50L * 1024 * 1024;

    public static void main(String[] args) throws IOException {
        int port = args.length > 0 ? Integer.parseInt(args[0])
                : Integer.parseInt(System.getenv().getOrDefault("PORT", "8000"));
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.createContext("/", SuperDocServer::route);
        server.start();
        System.out.println("superdoc-embed java backend: http://127.0.0.1:" + port);
    }

    static void route(HttpExchange ex) throws IOException {
        try {
            String path = ex.getRequestURI().getPath();
            String method = ex.getRequestMethod();
            switch (method + " " + path) {
                case "GET /", "GET /index.html" -> send(ex, 200, Files.readAllBytes(PAGE),
                        "text/html; charset=utf-8", null);
                case "GET /superdoc-embed.js" -> send(ex, 200, Files.readAllBytes(WIDGET),
                        "application/javascript; charset=utf-8", null);
                case "GET /doc" -> {
                    if (!Files.isRegularFile(SAMPLE)) {
                        json(ex, 404, "{\"ok\":false,\"error\":\"sample.docx not found\"}");
                    } else {
                        send(ex, 200, Files.readAllBytes(SAMPLE), DOCX_CT,
                                "inline; filename=\"sample.docx\"");
                    }
                }
                case "POST /save" -> handleSave(ex);
                default -> json(ex, 404, "{\"ok\":false,\"error\":\"not found: " + path + "\"}");
            }
        } catch (Exception e) {
            e.printStackTrace();
            json(ex, 500, "{\"ok\":false,\"error\":\"internal error\"}");
        }
    }

    static void handleSave(HttpExchange ex) throws IOException {
        String ctype = ex.getRequestHeaders().getFirst("Content-Type");
        byte[] body;
        try (InputStream in = ex.getRequestBody()) {
            body = in.readNBytes((int) Math.min(MAX_BODY + 1, Long.parseLong(
                    ex.getRequestHeaders().getFirst("Content-Length") == null ? "0"
                            : ex.getRequestHeaders().getFirst("Content-Length")) + 1));
        }
        if (body.length == 0 || body.length > MAX_BODY) {
            json(ex, 400, "{\"ok\":false,\"error\":\"empty or oversized body\"}");
            return;
        }

        byte[] data;
        String filename;
        if (ctype != null && ctype.contains("multipart/form-data")) {
            Matcher bm = BOUNDARY.matcher(ctype);
            if (!bm.find()) {
                json(ex, 400, "{\"ok\":false,\"error\":\"missing multipart field \\\"file\\\"\"}");
                return;
            }
            String boundary = "--" + (bm.group(1) != null ? bm.group(1) : bm.group(2)).trim();
            byte[] needle = boundary.getBytes(StandardCharsets.UTF_8);
            int partStart = indexOf(body, needle);
            if (partStart < 0) {
                json(ex, 400, "{\"ok\":false,\"error\":\"missing multipart field \\\"file\\\"\"}");
                return;
            }
            int headerStart = partStart + needle.length;
            // skip CRLF right after the boundary
            if (headerStart + 1 < body.length && body[headerStart] == '\r' && body[headerStart + 1] == '\n') {
                headerStart += 2;
            }
            int headerEnd = indexOf(body, "\r\n\r\n".getBytes(StandardCharsets.UTF_8), headerStart);
            if (headerEnd < 0) {
                json(ex, 400, "{\"ok\":false,\"error\":\"malformed multipart body\"}");
                return;
            }
            String headers = new String(body, headerStart, headerEnd - headerStart, StandardCharsets.UTF_8);
            int dataStart = headerEnd + 4;
            int nextBoundary = indexOf(body, needle, dataStart);
            int dataEnd = nextBoundary >= 0 ? nextBoundary - 2 : body.length; // strip trailing CRLF
            data = java.util.Arrays.copyOfRange(body, dataStart, Math.max(dataStart, dataEnd));
            Matcher fm = FILENAME.matcher(headers);
            filename = fm.find() ? fm.group(1) : "document.docx";
        } else {
            data = body;
            String custom = ex.getRequestHeaders().getFirst("X-Filename");
            filename = custom != null ? custom : "document.docx";
        }

        if (data.length < 4 || data[0] != 'P' || data[1] != 'K') {
            json(ex, 415, "{\"ok\":false,\"error\":\"not a DOCX (zip) file\"}");
            return;
        }

        Files.createDirectories(SAVE_DIR);
        String safe = filename.replaceAll("[^A-Za-z0-9._-]", "_");
        String stamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss"));
        Path target = SAVE_DIR.resolve(stamp + "-" + safe);
        Files.write(target, data);
        json(ex, 200, "{\"ok\":true,\"saved\":\"" + target.getFileName()
                + "\",\"bytes\":" + data.length + "}");
    }

    static int indexOf(byte[] haystack, byte[] needle, int from) {
        outer:
        for (int i = from; i <= haystack.length - needle.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) continue outer;
            }
            return i;
        }
        return -1;
    }

    static int indexOf(byte[] haystack, byte[] needle) {
        return indexOf(haystack, needle, 0);
    }

    static void json(HttpExchange ex, int code, String body) throws IOException {
        send(ex, code, body.getBytes(StandardCharsets.UTF_8),
                "application/json; charset=utf-8", null);
    }

    static void send(HttpExchange ex, int code, byte[] body, String ctype, String disposition)
            throws IOException {
        ex.getResponseHeaders().set("Content-Type", ctype);
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        if (disposition != null) ex.getResponseHeaders().set("Content-Disposition", disposition);
        ex.sendResponseHeaders(code, body.length);
        try (OutputStream out = ex.getResponseBody()) {
            out.write(body);
        }
    }
}
