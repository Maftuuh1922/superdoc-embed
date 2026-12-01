# Ruby on Rails integration

Same contract: `GET` a `.docx`, `POST` the edited one (multipart field `file`).

## routes.rb

```ruby
resources :documents, only: [:show] do
  member do
    get  :file
    post :file
  end
end
```

## app/controllers/documents_controller.rb

```ruby
class DocumentsController < ApplicationController
  # GET /documents/:id/file
  def file
    doc = Document.find(params[:id])
    path = Rails.root.join("storage", "documents", doc.path)
    return head :not_found unless File.file?(path)

    send_file path,
              filename: doc.filename,
              type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              disposition: "inline"
  end

  # POST /documents/:id/file  (multipart field "file")
  def update_file
    doc = Document.find(params[:id])
    upload = params[:file]

    return render json: { ok: false, error: 'missing multipart field "file"' }, status: :bad_request if upload.blank?

    # A DOCX is a ZIP container — verify before trusting the bytes.
    Tempfile.create(["upload", ".docx"]) do |tmp|
      tmp.binmode
      tmp.write(upload.read)
      tmp.rewind
      unless tmp.read(4) == "PK\x03\x04"
        return render json: { ok: false, error: "not a DOCX (zip) file" }, status: :unsupported_media_type
      end
    end

    name = "#{doc.id}-#{Time.now.to_i}.docx"
    File.binwrite(Rails.root.join("storage", "documents", name), upload.read)

    doc.update!(path: name)

    render json: { ok: true, saved: name, bytes: upload.size }
  end
end
```

## app/views/documents/show.html.erb

```erb
<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Edit <%= @document.filename %></title>
</head>
<body>
  <div id="editor"
       data-superdoc-embed
       data-src="<%= file_document_path(@document) %>"
       data-save-url="<%= file_document_path(@document) %>"
       data-mode="editing"
       data-locale="id"
       style="height: 85vh"></div>
  <script src="/superdoc-embed.js"></script>
</body>
</html>
```

Rails CSRF: the widget sends `X-CSRF-TOKEN` automatically when a
`<meta name="csrf-token">` tag is present — Rails' `csrf_meta_tags` renders exactly
that, so protect_from_forgery keeps working with no extra code.

```erb
<%= csrf_meta_tags %>
```
