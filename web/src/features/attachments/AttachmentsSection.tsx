// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteAttachment, fetchAttachmentBlob, listAttachments, uploadAttachment } from "../../api/attachments";
import type { AttachmentEntityType } from "../../api/attachments";
import type { Attachment } from "../../api/types";
import { formatDate } from "../../lib/format";
import { downloadName, fileKind, fileSize, viewableType } from "./viewAttachment";

export function AttachmentsSection({
  entityType,
  entityId,
  addButtonLabel = "Add Picture",
  emptyLabel = "No photos attached.",
  layout = "thumbnails",
}: {
  entityType: AttachmentEntityType;
  entityId: string;
  addButtonLabel?: string;
  emptyLabel?: string;
  /** "list" names each file, with its type, size and date (an asset's Library);
   * "thumbnails" is the compact photo strip on records, fill-ups and trips. */
  layout?: "thumbnails" | "list";
}) {
  const queryClient = useQueryClient();
  const queryKey = ["attachments", entityType, entityId];
  const { data: attachments, isLoading } = useQuery({
    queryKey,
    queryFn: () => listAttachments(entityType, entityId),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadAttachment(entityType, entityId, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={layout === "list" ? "attachments-section attachments-section-list" : "attachments-section"}>
      <button type="button" className="add-picture-button" onClick={() => inputRef.current?.click()}>
        {addButtonLabel}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf"
        multiple={layout === "list"}
        className="visually-hidden-file-input"
        onChange={(e) => {
          for (const file of Array.from(e.target.files ?? [])) uploadMutation.mutate(file);
          e.target.value = "";
        }}
      />
      {uploadMutation.isPending && <p className="field-hint">Uploading…</p>}
      {isLoading && <p>{layout === "list" ? "Loading…" : "Loading photos…"}</p>}
      {layout === "list" ? (
        <ul className="attachment-list">
          {attachments?.map((attachment) => (
            <AttachmentRow
              key={attachment.id}
              attachment={attachment}
              onDelete={() => {
                if (window.confirm(`Remove "${attachment.original_filename}"? It's removed from your phones too.`)) {
                  deleteMutation.mutate(attachment.id);
                }
              }}
            />
          ))}
        </ul>
      ) : (
      <div className="attachment-thumbnail-strip">
        {attachments?.map((attachment) => (
          <AttachmentThumbnail
            key={attachment.id}
            attachment={attachment}
            onDelete={() => deleteMutation.mutate(attachment.id)}
          />
        ))}
      </div>
      )}
      {attachments?.length === 0 && <p>{emptyLabel}</p>}
    </div>
  );
}

function AttachmentThumbnail({ attachment, onDelete }: { attachment: Attachment; onDelete: () => void }) {
  const isImage = attachment.content_type.startsWith("image/");

  // Cache the Blob itself (safe to share/reuse across mounts), but create
  // and revoke the object URL locally per mount -- an object URL cached
  // and revoked by some *other* component instance unmounting would break
  // this one's still-visible <img>, so each instance owns its own URL
  // lifecycle even though the underlying network fetch is deduped.
  const { data: blob } = useQuery({
    queryKey: ["attachment-blob", attachment.id],
    queryFn: () => fetchAttachmentBlob(attachment.id),
    enabled: isImage,
    staleTime: Infinity, // content-addressed by sha256 server-side -- never changes once uploaded
  });
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  function handleView() {
    void openAttachment(attachment, blob);
  }

  return (
    <div className="attachment-thumbnail">
      <button
        type="button"
        className="attachment-thumbnail-image"
        onClick={handleView}
        aria-label={`View ${attachment.original_filename}`}
        title={attachment.original_filename}
      >
        {isImage && objectUrl ? (
          <img src={objectUrl} alt={attachment.original_filename} />
        ) : (
          <span className="attachment-thumbnail-icon" aria-hidden="true">
            {isImage ? "" : "📄"}
          </span>
        )}
      </button>
      <button
        type="button"
        className="attachment-thumbnail-remove"
        onClick={onDelete}
        aria-label={`Remove ${attachment.original_filename}`}
      >
        ×
      </button>
    </div>
  );
}

/**
 * Opens an attachment someone clicked. The API serves non-images as untyped
 * downloads (see viewAttachment.ts), so a PDF is typed here, or the browser
 * saves it as ".dms". PDFs and photos open in a new tab; anything else
 * downloads under its own name.
 */
async function openAttachment(attachment: Attachment, cached?: Blob) {
  const type = viewableType(attachment.content_type);
  // Opened before the fetch, while the click still counts as the user's own:
  // Safari blocks a window.open that comes after an await.
  const tab = type ? window.open("", "_blank") : null;
  const fetched = cached ?? (await fetchAttachmentBlob(attachment.id));
  if (type) {
    const url = URL.createObjectURL(new Blob([fetched], { type }));
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } else {
    const url = URL.createObjectURL(fetched);
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName(attachment.original_filename);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** One file in a Library: a small preview, its name, then type, size and date. */
function AttachmentRow({ attachment, onDelete }: { attachment: Attachment; onDelete: () => void }) {
  const isImage = attachment.content_type.startsWith("image/");
  const { data: blob } = useQuery({
    queryKey: ["attachment-blob", attachment.id],
    queryFn: () => fetchAttachmentBlob(attachment.id),
    enabled: isImage,
    staleTime: Infinity,
  });
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  const kind = fileKind(attachment.content_type, attachment.original_filename);

  return (
    <li className="attachment-row">
      <button
        type="button"
        className="attachment-row-open"
        onClick={() => void openAttachment(attachment, blob)}
        title={`Open ${attachment.original_filename}`}
      >
        <span className="attachment-row-preview" aria-hidden="true">
          {isImage && objectUrl ? <img src={objectUrl} alt="" /> : <span className="attachment-row-badge">{kind}</span>}
        </span>
        <span className="attachment-row-text">
          <span className="attachment-row-name">{attachment.original_filename || "Untitled"}</span>
          <span className="attachment-row-meta">
            {kind} · {fileSize(attachment.size_bytes)} · Added {formatDate(attachment.created_at)}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="danger attachment-row-remove"
        onClick={onDelete}
        aria-label={`Remove ${attachment.original_filename}`}
      >
        Remove
      </button>
    </li>
  );
}
