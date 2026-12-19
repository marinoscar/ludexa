// A small S3-compatible store for end-to-end tests (#163): the deployment's object storage,
// in memory, on 127.0.0.1. It answers the calls the platform's S3 provider makes (HeadBucket,
// PutObject, GetObject, HeadObject, DeleteObject, DeleteObjects, and the multipart upload the
// client uses for an object over 5 MB: CreateMultipartUpload, UploadPart, CompleteMultipartUpload,
// AbortMultipartUpload, #170) with path style addressing. Signatures are not checked. Never used
// outside a test.
import { createServer } from 'node:http';

/** Starts the store; resolves to `{ endpoint, objects, close }`. */
export function startFakeS3(bucket) {
  const objects = new Map();
  const uploads = new Map();
  let nextUpload = 1;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const [, name = '', ...rest] = url.pathname.split('/');
      const key = decodeURIComponent(rest.join('/'));
      if (name !== bucket) {
        res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchBucket</Code></Error>');
        return;
      }
      if (key === '') {
        if (req.method === 'POST' && url.searchParams.has('delete')) {
          const body = Buffer.concat(chunks).toString('utf8');
          for (const match of body.matchAll(/<Key>([^<]*)<\/Key>/g)) objects.delete(match[1]);
          res.writeHead(200, { 'content-type': 'application/xml' }).end('<DeleteResult/>');
          return;
        }
        res.writeHead(200).end(); // HeadBucket, and anything else on the bucket
        return;
      }
      const uploadId = url.searchParams.get('uploadId');
      if (req.method === 'POST' && url.searchParams.has('uploads')) {
        const id = `e2e-upload-${nextUpload++}`;
        uploads.set(id, { key, type: req.headers['content-type'] ?? 'application/octet-stream', parts: new Map() });
        res.writeHead(200, { 'content-type': 'application/xml' }).end(`<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
        return;
      }
      if (uploadId) {
        const upload = uploads.get(uploadId);
        if (!upload) {
          res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchUpload</Code></Error>');
          return;
        }
        if (req.method === 'PUT') {
          const part = Number(url.searchParams.get('partNumber'));
          upload.parts.set(part, Buffer.concat(chunks));
          res.writeHead(200, { etag: `"e2e-part-${part}"` }).end();
          return;
        }
        if (req.method === 'POST') {
          const order = [...upload.parts.keys()].sort((a, b) => a - b);
          objects.set(upload.key, { body: Buffer.concat(order.map((n) => upload.parts.get(n))), type: upload.type });
          uploads.delete(uploadId);
          res.writeHead(200, { 'content-type': 'application/xml' }).end(`<CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${upload.key}</Key><ETag>"e2e"</ETag></CompleteMultipartUploadResult>`);
          return;
        }
        uploads.delete(uploadId);
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'PUT') {
        objects.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] ?? 'application/octet-stream' });
        res.writeHead(200, { etag: '"e2e"' }).end();
        return;
      }
      const object = objects.get(key);
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204).end();
        return;
      }
      if (!object) {
        res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      res.writeHead(200, { 'content-type': object.type, 'content-length': String(object.body.length), etag: '"e2e"' });
      res.end(req.method === 'HEAD' ? undefined : object.body);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ endpoint: `http://127.0.0.1:${port}`, objects, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
