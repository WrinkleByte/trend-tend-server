// SPDX-FileCopyrightText: 2026 WrinkleByte LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteAttachment,
  fetchAttachmentBlob,
  listAttachments,
  setAttachmentSyncToDevices,
  uploadAttachment,
} from "../../api/attachments";
import type { AttachmentEntityType } from "../../api/attachments";
import type { Attachment } from "../../api/types";
import { StatusMessage } from "../../components/StatusMessage";
import { formatDate } from "../../lib/format";
import {
  browseLibrary,
  downloadName,
  fileKind,
  fileSize,
  isLargeFile,
  librarySummary,
  MAX_UPLOAD_BYTES,
  viewableType,
} from "./viewAttachment";
import type { LibraryKind, LibrarySort } from "./viewAttachment";
import { plural, t } from "../../i18n/index.ts";

export function AttachmentsSection({
  entityType,
  entityId,
  addButtonLabel = t("Add Picture"),
  emptyLabel = t("No photos attached."),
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
    mutationFn: ({ file, syncToDevices }: { file: File; syncToDevices: boolean }) =>
      uploadAttachment(entityType, entityId, file, { syncToDevices }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const syncMutation = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => setAttachmentSyncToDevices(id, on),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const inputRef = useRef<HTMLInputElement>(null);
  // Files over 20 MB wait here for a choice before uploading (list layout only).
  const [largeFiles, setLargeFiles] = useState<File[]>([]);
  const [tooBig, setTooBig] = useState<File[]>([]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LibraryKind>("all");
  const [sort, setSort] = useState<LibrarySort>("newest");

  function addFiles(picked: File[]) {
    // The server turns away anything over 150 MB: say so rather than fail the upload.
    setTooBig(picked.filter((f) => f.size > MAX_UPLOAD_BYTES));
    const files = picked.filter((f) => f.size <= MAX_UPLOAD_BYTES);
    if (layout !== "list") {
      for (const file of files) uploadMutation.mutate({ file, syncToDevices: true });
      return;
    }
    for (const file of files.filter((f) => !isLargeFile(f.size))) uploadMutation.mutate({ file, syncToDevices: true });
    const large = files.filter((f) => isLargeFile(f.size));
    if (large.length > 0) setLargeFiles((waiting) => [...waiting, ...large]);
  }

  function uploadLarge(syncToDevices: boolean) {
    for (const file of largeFiles) uploadMutation.mutate({ file, syncToDevices });
    setLargeFiles([]);
  }

  const shown = layout === "list" ? browseLibrary(attachments ?? [], { query, kind, sort }) : (attachments ?? []);
  const filtering = query.trim() !== "" || kind !== "all";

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
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {tooBig.length > 0 && (
        <StatusMessage variant="error">
          {plural(
            tooBig.length,
            "{files} is over the 150 MB a file can be, so it wasn't added.",
            "{files} are over the 150 MB a file can be, so they weren't added.",
            { files: tooBig.map((f) => `"${f.name}" (${fileSize(f.size)})`).join(", ") },
          )}
        </StatusMessage>
      )}
      {largeFiles.length > 0 && (
        <div className="large-file-prompt" role="alertdialog" aria-labelledby="large-file-title">
          <p id="large-file-title">
            <strong>
              {largeFiles.length === 1
                ? t("\"{name}\" is {size}.", { name: largeFiles[0].name, size: fileSize(largeFiles[0].size) })
                : t("{n} files are over 20 MB.", { n: largeFiles.length })}
            </strong>{" "}
            {largeFiles.length === 1
              ? t("Sending large files to your phones uses their storage and data. You can keep it here only and send it to phones later.")
              : t("Sending large files to your phones uses their storage and data. You can keep them here only and send them to phones later.")}
          </p>
          <div className="large-file-prompt-actions">
            <button type="button" onClick={() => uploadLarge(false)}>
              {t("Keep Off Phones")}
            </button>
            <button type="button" className="secondary" onClick={() => uploadLarge(true)}>
              {t("Send to Phones Too")}
            </button>
            <button type="button" className="secondary" onClick={() => setLargeFiles([])}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}
      {uploadMutation.isPending && <p className="field-hint">{t("Uploading…")}</p>}
      {isLoading && <p>{layout === "list" ? t("Loading…") : t("Loading photos…")}</p>}
      {layout === "list" ? (
        <>
          {(attachments?.length ?? 0) > 1 && (
            <div className="library-toolbar">
              <input
                type="search"
                placeholder={t("Search by name")}
                aria-label={t("Search files by name")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select aria-label={t("Show")} value={kind} onChange={(e) => setKind(e.target.value as LibraryKind)}>
                <option value="all">{t("All Files")}</option>
                <option value="pdf">{t("PDFs")}</option>
                <option value="photo">{t("Photos")}</option>
              </select>
              <select aria-label={t("Sort by")} value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
                <option value="newest">{t("Newest First")}</option>
                <option value="name">{t("Name")}</option>
                <option value="largest">{t("Largest First")}</option>
              </select>
            </div>
          )}
          {(attachments?.length ?? 0) > 0 && (
            <p className="library-summary">
              {filtering ? `${shown.length} of ${librarySummary(attachments ?? [])}` : librarySummary(attachments ?? [])}
            </p>
          )}
          <ul className="attachment-list">
            {shown.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                onSetSync={(on) => syncMutation.mutate({ id: attachment.id, on })}
                syncing={syncMutation.isPending && syncMutation.variables?.id === attachment.id}
                onDelete={() => {
                  const question =
                    attachment.sync_to_devices === false
                      ? t("Remove \"{file}\"?", { file: attachment.original_filename })
                      : t("Remove \"{file}\"? It's removed from your phones too.", { file: attachment.original_filename });
                  if (window.confirm(question)) {
                    deleteMutation.mutate(attachment.id);
                  }
                }}
              />
            ))}
          </ul>
          {filtering && shown.length === 0 && (attachments?.length ?? 0) > 0 && <p>{t("No files match.")}</p>}
        </>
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
        aria-label={t("View {file}", { file: attachment.original_filename })}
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
        aria-label={t("Remove {file}", { file: attachment.original_filename })}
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

/** One file in a Library: a small preview, its name, then type, size, date and
 * whether phones get it, with a switch for that. */
function AttachmentRow({
  attachment,
  onDelete,
  onSetSync,
  syncing,
}: {
  attachment: Attachment;
  onDelete: () => void;
  onSetSync: (on: boolean) => void;
  syncing: boolean;
}) {
  const onPhones = attachment.sync_to_devices !== false;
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
        title={t("Open {file}", { file: attachment.original_filename })}
      >
        <span className="attachment-row-preview" aria-hidden="true">
          {isImage && objectUrl ? <img src={objectUrl} alt="" /> : <span className="attachment-row-badge">{kind}</span>}
        </span>
        <span className="attachment-row-text">
          <span className="attachment-row-name">{attachment.original_filename || t("Untitled")}</span>
          <span className="attachment-row-meta">
            {t("{kind} · {size} · Added {date}", { kind, size: fileSize(attachment.size_bytes), date: formatDate(attachment.created_at) })}
          </span>
          <span className={onPhones ? "attachment-row-sync" : "attachment-row-sync server-only"}>
            {onPhones ? t("On your phones") : t("This server only")}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="secondary attachment-row-sync-toggle"
        disabled={syncing}
        onClick={() => onSetSync(!onPhones)}
        aria-label={
          onPhones
            ? t("Keep {file} off your phones", { file: attachment.original_filename })
            : t("Send {file} to your phones", { file: attachment.original_filename })
        }
      >
        {onPhones ? t("Keep Off Phones") : t("Send to Phones")}
      </button>
      <button
        type="button"
        className="danger attachment-row-remove"
        onClick={onDelete}
        aria-label={t("Remove {file}", { file: attachment.original_filename })}
      >
        {t("Remove")}
      </button>
    </li>
  );
}
