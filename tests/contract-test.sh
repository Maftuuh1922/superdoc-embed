#!/usr/bin/env bash
# Functional contract test for every superdoc-embed reference backend.
# For each language: start server, GET /doc (must be a real DOCX/zip),
# POST /save with a multipart file (must return ok:true), stop server.
set -u
ROOT=/data/home/superdoc-embed
PHP=/data/home/.hermes/cache/scratch/php
SAMPLE=$ROOT/examples/shared/sample.docx
PORT=8123
PASS=0; FAIL=0

check() { # name, url-base, start-cmd, cwd
  local name="$1" base="$2" start="$3" cwd="$4"
  ( cd "$cwd" && eval "$start" >/tmp/sde-$name.log 2>&1 ) &
  local launcher=$!
  local pid=""
  # wait for port
  for i in $(seq 1 60); do
    pid=$(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' | head -1)
    [ -n "$pid" ] && break
    sleep 0.5
  done
  if [ -z "$pid" ]; then
    echo "FAIL $name: server never listened"; echo "--- log ---"; tail -5 /tmp/sde-$name.log
    FAIL=$((FAIL+1)); kill $launcher 2>/dev/null; return
  fi

  # 1) GET /doc must be a zip (PK magic) and start with PK
  local magic
  magic=$(curl -s --max-time 10 "$base/doc" | head -c 2 | od -An -c | tr -d ' \n')
  local get_ok=0
  [ "$magic" = "PK" ] && get_ok=1

  # 2) POST /save multipart must return ok:true
  local post_out
  post_out=$(curl -s --max-time 15 -F "file=@$SAMPLE;filename=test-upload.docx" "$base/save")
  local post_ok=0
  echo "$post_out" | grep -q '"ok":true\|"ok": true' && post_ok=1

  # 3) GET / must serve the demo html, GET widget js must serve JS
  local page_ok=0 js_ok=0
  curl -s --max-time 10 "$base/" | grep -q 'data-superdoc-embed' && page_ok=1
  curl -s --max-time 10 "$base/superdoc-embed.js" | grep -q 'SuperDocEmbed' && js_ok=1

  # 4) reject non-docx upload (415 expected)
  echo "not a docx" > /tmp/sde-fake.txt
  local reject_ok=0
  local bad_out
  bad_out=$(curl -s --max-time 10 -F "file=@/tmp/sde-fake.txt;filename=fake.docx" "$base/save")
  echo "$bad_out" | grep -q '415\|not a DOCX' && reject_ok=1

  kill $pid 2>/dev/null; wait $launcher 2>/dev/null

  if [ $get_ok -eq 1 ] && [ $post_ok -eq 1 ] && [ $page_ok -eq 1 ] && [ $js_ok -eq 1 ] && [ $reject_ok -eq 1 ]; then
    echo "PASS $name (docx=ok save=ok page=ok widget=ok reject=ok)"
    PASS=$((PASS+1))
  else
    echo "FAIL $name: get=$get_ok post=$post_ok page=$page_ok js=$js_ok reject=$reject_ok"
    echo "  post_out: $post_out"; echo "  bad_out: $bad_out"
    FAIL=$((FAIL+1))
  fi
}

check node   "http://127.0.0.1:$PORT" "node server.js $PORT" "$ROOT/examples/node"
check python "http://127.0.0.1:$PORT" "python3 app.py $PORT" "$ROOT/examples/python"
check php    "http://127.0.0.1:$PORT" "$PHP -S 127.0.0.1:$PORT index.php" "$ROOT/examples/php"
check go     "http://127.0.0.1:$PORT" "PORT=$PORT /tmp/sde-go" "$ROOT/examples/go"
check java   "http://127.0.0.1:$PORT" "java SuperDocServer.java $PORT" "$ROOT/examples/java"

echo "=== RESULT: $PASS passed, $FAIL failed ==="
[ $FAIL -eq 0 ]
