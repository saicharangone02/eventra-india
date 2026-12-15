import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_LIVE_CLIENT_URL = 'https://eventra-india-six.vercel.app';

export const env = {
  port: Number(process.env.PORT) || 5050,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/aetheria_events',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'aetheria_dev_access_secret_2026',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'aetheria_dev_refresh_secret_2026',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '30m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  clientUrl: process.env.CLIENT_URL || DEFAULT_LIVE_CLIENT_URL,
  liveClientUrl: process.env.LIVE_CLIENT_URL || DEFAULT_LIVE_CLIENT_URL,
  geminiApiKey: process.env.GEMINI_API_KEY || process.env.AI_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  aiApiKey: process.env.AI_API_KEY || '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  merchantUpiId: process.env.MERCHANT_UPI_ID || 'eventra.payments@okicici',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.EMAIL_FROM || 'Eventra India <noreply@eventra.in>'
  },
  awsRegion: process.env.AWS_REGION || 'ap-south-1',
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
  awsS3Bucket: process.env.AWS_S3_BUCKET || '',
  documentEncryptionKey: process.env.DOCUMENT_ENCRYPTION_KEY || process.env.JWT_ACCESS_SECRET || 'eventra_kyc_aes256_vault_key_2026',
  mongodPath: process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe',
  credentials: {
    defaultPassword: process.env.SEED_DEFAULT_PASSWORD || '',
    adminEmail: process.env.SEED_ADMIN_EMAIL || '',
    adminPassword: process.env.SEED_ADMIN_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || '',
    organizerEmail: process.env.SEED_ORGANIZER_EMAIL || '',
    organizerPassword: process.env.SEED_ORGANIZER_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || '',
    pendingOrganizerEmail: process.env.SEED_ORGANIZER_PENDING_EMAIL || '',
    vendorEmail: process.env.SEED_VENDOR_EMAIL || '',
    vendorPassword: process.env.SEED_VENDOR_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || '',
    secondaryVendorEmail: process.env.SEED_VENDOR_SECONDARY_EMAIL || '',
    attendeeEmail: process.env.SEED_ATTENDEE_EMAIL || '',
    attendeePassword: process.env.SEED_ATTENDEE_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || '',
    priyaEmail: process.env.SEED_ATTENDEE_PRIYA_EMAIL || '',
    siddharthEmail: process.env.SEED_ATTENDEE_SIDDHARTH_EMAIL || '',
    staffEmail: process.env.SEED_STAFF_EMAIL || '',
    staffPassword: process.env.SEED_STAFF_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || '',
    secondaryStaffEmail: process.env.SEED_STAFF_SECONDARY_EMAIL || ''
  }
};

function isLocalOrigin(urlStr) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(String(urlStr || '').trim());
}

/**
 * Resolves the public frontend origin dynamically so staff & partner emails
 * always point to the live deployment (https://eventra-india-six.vercel.app)
 * even when triggered from a local development session.
 */
export function resolveClientBaseUrl(req = null) {
  if (req) {
    const originHeader = String(req.headers?.origin || '').trim().replace(/\/$/, '');
    if (originHeader && /^https?:\/\//i.test(originHeader) && !isLocalOrigin(originHeader)) {
      return originHeader;
    }
    const forwardedHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
    const forwardedProto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
    if (forwardedHost && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(forwardedHost)) {
      return `${forwardedProto}://${forwardedHost}`;
    }
  }

  const liveConfigured = String(process.env.LIVE_CLIENT_URL || '').trim().replace(/\/$/, '');
  if (liveConfigured && !isLocalOrigin(liveConfigured)) {
    return liveConfigured;
  }

  const configured = String(process.env.CLIENT_URL || env.clientUrl || '').trim().replace(/\/$/, '');
  if (configured && !isLocalOrigin(configured)) {
    return configured;
  }

  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
  if (vercelHost) {
    return vercelHost.startsWith('http') ? vercelHost.replace(/\/$/, '') : `https://${vercelHost.replace(/\/$/, '')}`;
  }

  if (process.env.ALLOW_LOCALHOST_EMAIL_LINKS === 'true' && configured) {
    return configured;
  }

  return DEFAULT_LIVE_CLIENT_URL;
}
