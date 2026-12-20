// Helpers for the list of files a post or comment is being written with
// (see FilePicker.jsx).
import { fileUrl } from '../../api.js';

/** An attachment already published, as the picker shows it. */
export const pickedFrom = (attachment) => ({
  key: `a${attachment.id}`,
  name: attachment.name,
  kind: attachment.kind,
  status: 'ready',
  published: true,
  attachment,
  preview: attachment.kind === 'image' ? (attachment.url ?? fileUrl(attachment.id)) : null,
});

/** The ids to send with the post or comment (only finished uploads). */
export const readyIds = (items) => items.filter((x) => x.status === 'ready').map((x) => x.attachment.id);

export const stillUploading = (items) => items.some((x) => x.status === 'uploading');
