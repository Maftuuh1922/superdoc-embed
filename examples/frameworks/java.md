# Java integrations (Spring Boot & plain JDK)

For a zero-dependency runnable server (JDK 17+), use
[`../java/SuperDocServer.java`](../java/SuperDocServer.java):

```bash
cd examples/java && java SuperDocServer.java
```

## Spring Boot

```java
package com.example.docs;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.zip.ZipFile;

import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/documents/{id}")
public class DocumentController {

    public static final MediaType DOCX =
        MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.wordprocessingml.document");

    private final DocumentRepository repo;
    private final Path storage = Path.of("uploads");

    public DocumentController(DocumentRepository repo) { this.repo = repo; }

    /** GET — serve the .docx. */
    @GetMapping("/file")
    public ResponseEntity<FileSystemResource> file(@PathVariable Long id) throws IOException {
        Document doc = repo.findById(id).orElseThrow();
        Path path = storage.resolve(doc.getPath());
        if (!Files.isRegularFile(path)) return ResponseEntity.notFound().build();
        return ResponseEntity.ok()
            .contentType(DOCX)
            .header(HttpHeaders.CONTENT_DISPOSITION,
                    "inline; filename=\"" + doc.getFilename() + "\"")
            .body(new FileSystemResource(path));
    }

    /** POST — accept the edited .docx (multipart field "file"). */
    @PostMapping("/file")
    public Map<String, Object> save(@PathVariable Long id,
                                    @RequestParam("file") MultipartFile file) throws IOException {
        if (file.isEmpty()) throw new ResponseStatusException(400, "missing file");

        // A DOCX is a ZIP container — verify the real structure, not the extension.
        Path tmp = storage.resolve("tmp-" + System.nanoTime());
        file.transferTo(tmp);
        try (ZipFile zip = new ZipFile(tmp.toFile())) {
            if (zip.getEntry("[Content_Types].xml") == null) {
                Files.deleteIfExists(tmp);
                throw new ResponseStatusException(415, "not a DOCX (zip) file");
            }
        } catch (java.io.IOException e) {
            Files.deleteIfExists(tmp);
            throw new ResponseStatusException(415, "not a DOCX (zip) file");
        }

        Document doc = repo.findById(id).orElseThrow();
        String name = id + "-" + System.currentTimeMillis() + ".docx";
        Files.move(tmp, storage.resolve(name), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        doc.setPath(name);
        repo.save(doc);

        return Map.of("ok", true, "saved", name, "bytes", file.getSize());
    }
}
```

Enable multipart (default 1 MB is too small for DOCX) — `application.yml`:

```yaml
spring:
  servlet:
    multipart:
      max-file-size: 50MB
      max-request-size: 55MB
```

Widget wiring is identical to every other backend:

```html
<div id="editor" data-superdoc-embed
     data-src="/api/documents/42/file"
     data-save-url="/api/documents/42/file"
     style="height:85vh"></div>
<script src="/superdoc-embed.js"></script>
```
