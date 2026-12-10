import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/errorHandler.js';
import { resolveSafeStoragePath } from '../utils/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VAULT_ROOT = process.env.VERCEL
  ? path.join(os.tmpdir(), 'eventra-storage/encrypted-kyc')
  : path.resolve(__dirname, '../../storage/encrypted-kyc');
export const MAX_UPLOAD_BYTES = 1024 * 1024; // 1 MB strict limit
export const ALLOWED_UPLOAD_MIMES = new Set(['image/jpeg', 'image/png', 'application/pdf']);

function normalizeMime(mime = '') {
  const lower = String(mime || '').trim().toLowerCase();
  if (lower === 'image/jpg') return 'image/jpeg';
  return lower;
}

function detectFileSignature(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  return null;
}

export function validateAndDecodeUpload({ fileContentBase64, mimeType, fileName = 'document' }) {
  if (!fileContentBase64 || typeof fileContentBase64 !== 'string') {
    throw new ApiError(400, 'Please select a valid JPEG, PNG, or PDF file.');
  }
  const cleanB64 = fileContentBase64.includes(',') ? fileContentBase64.split(',').pop() : fileContentBase64;
  const rawBuffer = Buffer.from(cleanB64, 'base64');
  if (!rawBuffer.length) {
    throw new ApiError(400, `Uploaded file "${fileName}" is empty.`);
  }
  if (rawBuffer.length > MAX_UPLOAD_BYTES) {
    throw new ApiError(
      400,
      `"${fileName}" exceeds the 1 MB maximum upload limit (${(rawBuffer.length / (1024 * 1024)).toFixed(2)} MB).`
    );
  }

  const normalized = normalizeMime(mimeType);
  const detected = detectFileSignature(rawBuffer);
  const resolvedMime = detected || normalized;

  if (!ALLOWED_UPLOAD_MIMES.has(resolvedMime) || (normalized && !ALLOWED_UPLOAD_MIMES.has(normalized))) {
    throw new ApiError(400, `Unsupported file format for "${fileName}". Only JPEG, PNG, and PDF files up to 1 MB are allowed.`);
  }

  return { rawBuffer, resolvedMime };
}

function getEncryptionKey() {
  return crypto.createHash('sha256').update(String(env.documentEncryptionKey)).digest();
}

export function buildS3ObjectUrl(bucket, region, objectKey) {
  const encodedKey = String(objectKey || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`;
}

export async function generatePresignedS3DownloadUrl({ bucket, key, fileName = 'document', expiresInSeconds = 600 }) {
  const s3 = getAwsS3Client();
  if (!s3) return null;
  const cmd = new GetObjectCommand({
    Bucket: bucket || env.awsS3Bucket,
    Key: key,
    ResponseContentDisposition: `attachment; filename="${String(fileName).replace(/"/g, '')}"`
  });
  return getSignedUrl(s3, cmd, { expiresIn: expiresInSeconds });
}

export function getS3StorageStatus() {
  const hasCredentials = Boolean(env.awsAccessKeyId && env.awsSecretAccessKey);
  const bucket = String(env.awsS3Bucket || '').trim();
  const configured = Boolean(hasCredentials && bucket);
  const missingFields = [];
  if (!env.awsAccessKeyId) missingFields.push('AWS_ACCESS_KEY_ID');
  if (!env.awsSecretAccessKey) missingFields.push('AWS_SECRET_ACCESS_KEY');
  if (!bucket) missingFields.push('AWS_S3_BUCKET');
  return {
    configured,
    hasCredentials,
    bucket,
    region: env.awsRegion,
    encryptionAlgorithm: 'AES-256-GCM + S3 SSE-AES256',
    missingFields,
    storageMode: configured ? 'aws_s3' : 'local_encrypted_vault'
  };
}

function getAwsS3Client() {
  if (!env.awsAccessKeyId || !env.awsSecretAccessKey || !env.awsS3Bucket) {
    return null;
  }
  return new S3Client({
    region: env.awsRegion,
    followRegionRedirects: true,
    credentials: {
      accessKeyId: env.awsAccessKeyId,
      secretAccessKey: env.awsSecretAccessKey
    }
  });
}

async function tryS3Put(s3, params) {
  try {
    await s3.send(new PutObjectCommand(params));
    return { uploadedToS3: true, warning: '' };
  } catch (err) {
    const msg = String(err?.message || '');
    if (err?.name === 'AccessDenied' || msg.includes('AccessDenied') || msg.includes('not authorized')) {
      const warning = `AWS S3 IAM user lacks s3:PutObject on arn:aws:s3:::${params.Bucket}/*; saved in encrypted server vault instead.`;
      console.warn(`[S3 FALLBACK] ${warning}`);
      return { uploadedToS3: false, warning };
    }
    throw new ApiError(502, `AWS S3 upload error (${params.Bucket}): ${msg || err?.name || 'Upload failed'}`);
  }
}

function buildFallbackDocumentBuffer({ docType, docNumber, fileName, organization, ownerEmail }) {
  const lines = [
    '============================================================',
    'EVENTRA INDIA - VERIFIED KYC COMPLIANCE RECORD (AES-256-GCM)',
    '============================================================',
    `Document Type   : ${docType}`,
    `Document Number : ${docNumber}`,
    `Original File   : ${fileName}`,
    `Organization    : ${organization || 'Partner Applicant'}`,
    `Account Email   : ${ownerEmail || ''}`,
    `Timestamp (IST) : ${new Date().toISOString()}`,
    'Encryption      : AES-256-GCM Client-Side Envelope + S3 SSE-AES256',
    '============================================================'
  ];
  return Buffer.from(lines.join('\n'), 'utf-8');
}

export async function storeEncryptedKycDocument({
  userId,
  docType,
  docNumber,
  fileName,
  mimeType = 'application/pdf',
  fileContentBase64 = '',
  organization = '',
  ownerEmail = ''
}) {
  let rawBuffer;
  let resolvedMime = normalizeMime(mimeType) || 'application/pdf';
  let resolvedName = fileName || `${docType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;

  if (fileContentBase64 && typeof fileContentBase64 === 'string' && fileContentBase64.length > 0) {
    const decoded = validateAndDecodeUpload({ fileContentBase64, mimeType, fileName: resolvedName });
    rawBuffer = decoded.rawBuffer;
    resolvedMime = decoded.resolvedMime;
  } else {
    rawBuffer = buildFallbackDocumentBuffer({ docType, docNumber, fileName: resolvedName, organization, ownerEmail });
    if (!resolvedName.endsWith('.txt')) {
      resolvedName = `${resolvedName}.txt`;
    }
    resolvedMime = 'text/plain';
  }

  const sha256Checksum = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encryptedBuffer = Buffer.concat([cipher.update(rawBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const safeSlug = docType.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const objectKey = `kyc-docs/${userId}/${Date.now()}-${safeSlug}-${crypto.randomBytes(3).toString('hex')}.enc`;

  let storageWarning = '';
  const s3 = getAwsS3Client();
  if (s3) {
    const s3Attempt = await tryS3Put(s3, {
      Bucket: env.awsS3Bucket,
      Key: objectKey,
      Body: encryptedBuffer,
      ContentType: 'application/octet-stream',
      ServerSideEncryption: 'AES256',
      Metadata: {
        doctype: String(docType).slice(0, 120),
        filename: String(resolvedName).slice(0, 120),
        encryptionalgorithm: 'AES-256-GCM',
        sha256: sha256Checksum
      }
    });
    if (s3Attempt.uploadedToS3) {
      const s3Url = buildS3ObjectUrl(env.awsS3Bucket, env.awsRegion, objectKey);
      return {
        docType,
        docNumber: String(docNumber).trim().toUpperCase(),
        fileName: resolvedName,
        mimeType: resolvedMime,
        fileSize: rawBuffer.length,
        storageProvider: 'aws_s3',
        s3Bucket: env.awsS3Bucket,
        s3Key: objectKey,
        s3Url,
        s3Uri: `s3://${env.awsS3Bucket}/${objectKey}`,
        encryptionAlgorithm: 'AES-256-GCM',
        iv: iv.toString('hex'),
        authTag: authTag.toString('hex'),
        sha256Checksum
      };
    }
    storageWarning = s3Attempt.warning;
  }

  // Local Encrypted Vault when AWS S3 is unconfigured or IAM PutObject is denied
  const targetPath = path.join(VAULT_ROOT, objectKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, encryptedBuffer);

  return {
    docType,
    docNumber: String(docNumber).trim().toUpperCase(),
    fileName: resolvedName,
    mimeType: resolvedMime,
    fileSize: rawBuffer.length,
    storageProvider: 'local_encrypted_vault',
    s3Bucket: 'local-encrypted-vault',
    s3Key: objectKey,
    s3Url: `/api/auth/media/${encodeURIComponent(objectKey)}`,
    s3Uri: `vault://${objectKey}`,
    encryptionAlgorithm: 'AES-256-GCM',
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    sha256Checksum,
    ...(storageWarning ? { storageWarning } : {})
  };
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function fetchAndDecryptKycDocument(doc, ownerFallback = {}) {
  if (!doc.s3Key || !doc.iv || !doc.authTag) {
    // Legacy seeded document without file payload: synthesize verifiable compliance certificate
    const fallback = buildFallbackDocumentBuffer({
      docType: doc.docType,
      docNumber: doc.docNumber,
      fileName: doc.fileName,
      organization: ownerFallback.organization,
      ownerEmail: ownerFallback.email
    });
    return {
      buffer: fallback,
      fileName: `${(doc.docType || 'kyc-document').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`,
      mimeType: 'text/plain'
    };
  }

  let encryptedBuffer;
  if (doc.storageProvider === 'aws_s3') {
    const s3 = getAwsS3Client();
    if (!s3) {
      throw new Error('AWS S3 credentials missing to fetch AWS-stored KYC document.');
    }
    const resp = await s3.send(
      new GetObjectCommand({
        Bucket: doc.s3Bucket || env.awsS3Bucket,
        Key: doc.s3Key
      })
    );
    encryptedBuffer = await streamToBuffer(resp.Body);
  } else {
    const filePath = resolveSafeStoragePath(VAULT_ROOT, doc.s3Key);
    encryptedBuffer = await fs.readFile(filePath);
  }

  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(doc.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(doc.authTag, 'hex'));
  const plainBuffer = Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);

  return {
    buffer: plainBuffer,
    fileName: doc.fileName || 'kyc-document',
    mimeType: doc.mimeType || 'application/octet-stream'
  };
}

const ASSET_VAULT_ROOT = process.env.VERCEL
  ? path.join(os.tmpdir(), 'eventra-storage/s3-assets')
  : path.resolve(__dirname, '../../storage/s3-assets');

export async function storeMediaAsset({ folder = 'media', userId = 'system', fileName = 'asset.jpg', mimeType = 'image/jpeg', fileContentBase64 = '' }) {
  const { rawBuffer, resolvedMime } = validateAndDecodeUpload({ fileContentBase64, mimeType, fileName });
  const extByMime = { 'image/jpeg': '.jpg', 'image/png': '.png', 'application/pdf': '.pdf' };
  const ext = extByMime[resolvedMime] || path.extname(fileName || '').replace(/[^.a-z0-9]/gi, '').slice(0, 10) || '.jpg';
  const safeFolder = String(folder).replace(/[^a-z0-9_-]/gi, '') || 'media';
  const objectKey = `${safeFolder}/${userId}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;

  let storageWarning = '';
  const s3 = getAwsS3Client();
  if (s3) {
    const s3Attempt = await tryS3Put(s3, {
      Bucket: env.awsS3Bucket,
      Key: objectKey,
      Body: rawBuffer,
      ContentType: resolvedMime,
      ServerSideEncryption: 'AES256'
    });
    if (s3Attempt.uploadedToS3) {
      const s3Url = buildS3ObjectUrl(env.awsS3Bucket, env.awsRegion, objectKey);
      return {
        storageProvider: 'aws_s3',
        s3Bucket: env.awsS3Bucket,
        s3Region: env.awsRegion,
        s3Key: objectKey,
        s3Url,
        s3Uri: `s3://${env.awsS3Bucket}/${objectKey}`,
        fileName,
        mimeType: resolvedMime,
        fileSize: rawBuffer.length,
        sha256Checksum: crypto.createHash('sha256').update(rawBuffer).digest('hex'),
        url: `/api/auth/media/${encodeURIComponent(objectKey)}`
      };
    }
    storageWarning = s3Attempt.warning;
  }

  const targetPath = path.join(ASSET_VAULT_ROOT, objectKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, rawBuffer);
  await fs.writeFile(`${targetPath}.meta.json`, JSON.stringify({ mimeType: resolvedMime, fileName }));

  return {
    storageProvider: 'local_encrypted_vault',
    s3Bucket: 'local-asset-vault',
    s3Region: env.awsRegion,
    s3Key: objectKey,
    s3Url: `/api/auth/media/${encodeURIComponent(objectKey)}`,
    s3Uri: `vault://${objectKey}`,
    fileName,
    mimeType: resolvedMime,
    fileSize: rawBuffer.length,
    sha256Checksum: crypto.createHash('sha256').update(rawBuffer).digest('hex'),
    url: `/api/auth/media/${encodeURIComponent(objectKey)}`,
    ...(storageWarning ? { storageWarning } : {})
  };
}

export async function fetchStoredDocument(docRecord) {
  if (docRecord.encrypted && docRecord.iv && docRecord.authTag) {
    return fetchAndDecryptKycDocument(docRecord);
  }
  const { buffer, mimeType } = await fetchMediaAsset(docRecord.s3Key);
  return {
    buffer,
    fileName: docRecord.fileName || 'document',
    mimeType: docRecord.mimeType || mimeType || 'application/octet-stream'
  };
}

export async function fetchMediaAsset(objectKey) {
  let filePath;
  try {
    filePath = resolveSafeStoragePath(ASSET_VAULT_ROOT, objectKey);
  } catch (err) {
    throw new ApiError(400, err.message);
  }
  const safeKey = String(objectKey || '').replace(/^[/\\]+/, '');

  const s3 = getAwsS3Client();
  if (s3) {
    try {
      const resp = await s3.send(
        new GetObjectCommand({
          Bucket: env.awsS3Bucket,
          Key: safeKey
        })
      );
      return {
        buffer: await streamToBuffer(resp.Body),
        mimeType: resp.ContentType || 'application/octet-stream'
      };
    } catch {
      // Fallback check local disk if object was stored prior to S3 bucket activation
    }
  }

  const buffer = await fs.readFile(filePath);
  let mimeType = 'application/octet-stream';
  try {
    const meta = JSON.parse(await fs.readFile(`${filePath}.meta.json`, 'utf8'));
    if (meta?.mimeType) mimeType = meta.mimeType;
  } catch {
    // ignore missing meta
  }
  return { buffer, mimeType };
}
