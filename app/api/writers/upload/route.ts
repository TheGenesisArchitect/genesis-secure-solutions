// Writer's Room upload (pilot invite gate: staff or an email in writers/access.json): multipart {file, title,
// accept_terms=yes}; PDF / .fdx / .fountain up to 4 MB (WRITER_UPLOAD_MAX_BYTES), checked by bytes, SHA-256 computed here, stored in private Blob
// at writers/inbox/<uploadId>/source.<ext> + receipt.json (status queued). Returns the receipt without the email.
// Pilot cap is 4 MB because Vercel Functions take ~4.5 MB request bodies; a direct-to-Blob flow comes later.
import { uploadPOST } from '@/lib/writers-handlers';
import { realDeps } from '@/lib/writers-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const POST = (req: Request) => uploadPOST(req, realDeps);
