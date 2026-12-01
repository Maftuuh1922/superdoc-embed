// superdoc-embed reference backend — Go standard library only.
//
// Run:  go run main.go
// Then open http://localhost:8000
//
// Same contract as every other example:
//
//	GET  /                 -> demo HTML page
//	GET  /doc              -> a .docx file
//	POST /save             -> accept the edited .docx (multipart field "file")
//	GET  /superdoc-embed.js -> the widget
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var (
	samplePath = filepath.Join("..", "shared", "sample.docx")
	widgetPath = filepath.Join("..", "..", "superdoc-embed.js")
	pagePath   = filepath.Join("..", "index.html")
	saveDir    = "saved"
	safeName   = regexp.MustCompile(`[^A-Za-z0-9._-]`)
	docxCT     = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

func sendFile(w http.ResponseWriter, r *http.Request, name, ctype string) {
	data, err := os.ReadFile(name)
	if err != nil {
		http.Error(w, `{"ok":false,"error":"file missing"}`, http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Length", fmt.Sprint(len(data)))
	if strings.HasSuffix(name, ".docx") {
		w.Header().Set("Content-Disposition", `inline; filename="sample.docx"`)
	}
	w.Write(data)
}

func handleDoc(w http.ResponseWriter, r *http.Request) {
	if _, err := os.Stat(samplePath); err != nil {
		w.Header().Set("Content-Type", "application/json")
		http.Error(w, `{"ok":false,"error":"sample.docx not found"}`, http.StatusNotFound)
		return
	}
	sendFile(w, r, samplePath, docxCT)
}

func handleSave(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if err := r.ParseMultipartForm(50 << 20); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		fmt.Fprint(w, `{"ok":false,"error":"missing multipart field \"file\""}`)
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		fmt.Fprint(w, `{"ok":false,"error":"missing multipart field \"file\""}`)
		return
	}
	defer file.Close()

	head := make([]byte, 4)
	n, _ := io.ReadFull(file, head)
	if n < 4 || string(head[:4]) != "PK\x03\x04" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		fmt.Fprint(w, `{"ok":false,"error":"not a DOCX (zip) file"}`)
		return
	}

	if err := os.MkdirAll(saveDir, 0o755); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		fmt.Fprint(w, `{"ok":false,"error":"could not create save dir"}`)
		return
	}
	safe := safeName.ReplaceAllString(filepath.Base(header.Filename), "_")
	target := filepath.Join(saveDir, time.Now().Format("20060102-150405")+"-"+safe)

	out, err := os.Create(target)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		fmt.Fprint(w, `{"ok":false,"error":"could not store upload"}`)
		return
	}
	defer out.Close()

	// Reassemble: 4-byte magic we already consumed + the rest of the stream.
	if _, err := out.Write(head[:n]); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		fmt.Fprint(w, `{"ok":false,"error":"write failed"}`)
		return
	}
	written, err := io.Copy(out, file)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		fmt.Fprint(w, `{"ok":false,"error":"write failed"}`)
		return
	}
	fmt.Fprintf(w, `{"ok":true,"saved":%q,"bytes":%d}`, filepath.Base(target), written+int64(n))
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		sendFile(w, r, pagePath, "text/html; charset=utf-8")
	})
	mux.HandleFunc("GET /superdoc-embed.js", func(w http.ResponseWriter, r *http.Request) {
		sendFile(w, r, widgetPath, "application/javascript; charset=utf-8")
	})
	mux.HandleFunc("GET /doc", handleDoc)
	mux.HandleFunc("POST /save", handleSave)

	addr := "127.0.0.1:8000"
	if p := os.Getenv("PORT"); p != "" {
		addr = "127.0.0.1:" + p
	}
	log.Printf("superdoc-embed go backend: http://%s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}
