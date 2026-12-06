import { UploadFile } from '@/api/integrations';

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Returns an error message, or null when the file is acceptable. */
export function validateForumFile(file, { maxBytes, allowPdf = false }) {
  const isImage = IMAGE_TYPES.includes(file.type);
  const isPdf = file.type === 'application/pdf';
  if (!isImage && !(allowPdf && isPdf)) return `${file.name}: only ${allowPdf ? 'images and PDF files' : 'images'} are allowed.`;
  if (file.size > maxBytes) return `${file.name}: files must be ${Math.round(maxBytes / 1048576)} MB or smaller.`;
  return null;
}

/** Uploads to the forum folder; PDFs are private, images public. */
export async function uploadForumFile(file) {
  const isPdf = file.type === 'application/pdf';
  const res = await UploadFile({ file, folder: 'forum', is_private: isPdf });
  return {
    key: res.key,
    url: res.url || res.file_url,
    name: file.name,
    mimetype: file.type,
    size: file.size,
    kind: isPdf ? 'document' : 'image',
  };
}
