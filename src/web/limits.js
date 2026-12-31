// How large a request body may be, by where it is posted. Kept apart from server.js so it can be tested
// without opening a port.

// Forms that carry one uploaded file.
const ONE_FILE = /^\/(clients\/\d+\/documents|documents\/\d+\/edit|clients\/import|bids\/\d+\/(versions|attachments))\/?$/;
// A bid pack: several PDFs in one upload (config.pack). Each file is still held to config.maxUploadBytes.
const PACK = /^\/bids\/(new|\d+\/files)\/?$/;
const FORM_OVERHEAD = 64 * 1024;

/** The most bytes a request to `path` may carry. Only multipart posts to an upload form get more than a plain form. */
export function bodyLimit(path, multipart, config) {
  if (multipart && PACK.test(path)) return config.pack.maxTotalBytes + FORM_OVERHEAD;
  if (multipart && ONE_FILE.test(path)) return config.maxUploadBytes + FORM_OVERHEAD;
  return config.maxFormBytes;
}
