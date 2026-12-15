import "server-only";

export function validateCdnAttachment(url: string, name: string, mime: string, size: number) {
  const base = process.env.CDN_PUBLIC_BASE_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("CDN attachments are not configured yet.");
  const baseUrl = new URL(base);
  const uploadedUrl = new URL(url);
  if (uploadedUrl.origin !== baseUrl.origin || !uploadedUrl.pathname.startsWith(`${baseUrl.pathname}/`))
    throw new Error("The file must be uploaded through the approved CDN.");
  if (!name || !mime || !Number.isFinite(size) || size < 1 || size > 100 * 1024 * 1024)
    throw new Error("The file information is invalid.");
  return uploadedUrl.toString();
}
