import crypto from 'crypto';
import path from 'path';
import { User, ensureOrganizerId } from '../models/User.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { RegistrationOtp } from '../models/RegistrationOtp.js';
import { ContactInquiry } from '../models/ContactInquiry.js';
import { Ticket } from '../models/Ticket.js';
import { Event } from '../models/Event.js';
import { DocumentRecord } from '../models/DocumentRecord.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { ROLES, ROLE_META } from '../constants/roles.js';
import { env } from '../config/env.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateEmailVerificationToken,
  verifyEmailVerificationToken
} from '../services/tokenService.js';
import {
  sendEmail,
  sendRegistrationOtpEmail,
  sendPasswordResetOtpEmail,
  sendPasswordResetSuccessEmail,
  getEmailProviderStatus
} from '../services/emailService.js';
import {
  storeEncryptedKycDocument,
  fetchAndDecryptKycDocument,
  getS3StorageStatus,
  storeMediaAsset,
  fetchMediaAsset,
  fetchStoredDocument,
  generatePresignedS3DownloadUrl
} from '../services/documentStorageService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import {
  safeEqualStrings,
  ensureMinLengthPassword,
  encodeOtpForStorage,
  verifyOtpAgainstStored
} from '../utils/security.js';
import { findPlanForRole, buildPartnerPlanSubdoc, getEffectivePartnerPrivileges } from '../utils/partnerPlans.js';

async function syncKycDocumentRecords(targetUser) {
  if (!Array.isArray(targetUser?.kycDocuments) || targetUser.kycDocuments.length === 0) return;
  let dirty = false;
  for (const kycDoc of targetUser.kycDocuments) {
    const dlUrl = `/api/auth/kyc-documents/${targetUser._id}/${kycDoc._id}/download`;
    if (kycDoc.downloadUrl !== dlUrl) {
      kycDoc.downloadUrl = dlUrl;
      dirty = true;
    }
    if (!kycDoc.s3Key) continue;
    const existingRec = await DocumentRecord.findOne({ owner: targetUser._id, s3Key: kycDoc.s3Key });
    if (!existingRec) {
      await DocumentRecord.create({
        owner: targetUser._id,
        category: 'kyc_document',
        title: `${kycDoc.docType} (${kycDoc.docNumber})`,
        relatedModel: 'User',
        relatedId: targetUser._id.toString(),
        fileName: kycDoc.fileName,
        mimeType: kycDoc.mimeType,
        fileSize: kycDoc.fileSize,
        storageProvider: kycDoc.storageProvider,
        s3Bucket: kycDoc.s3Bucket || 'local-encrypted-vault',
        s3Region: env.awsRegion,
        s3Key: kycDoc.s3Key,
        s3Url: kycDoc.s3Url || dlUrl,
        s3Uri: kycDoc.s3Bucket === env.awsS3Bucket ? `s3://${kycDoc.s3Bucket}/${kycDoc.s3Key}` : `vault://${kycDoc.s3Key}`,
        downloadUrl: dlUrl,
        encrypted: true,
        encryptionAlgorithm: kycDoc.encryptionAlgorithm || 'AES-256-GCM',
        iv: kycDoc.iv || '',
        authTag: kycDoc.authTag || '',
        sha256Checksum: kycDoc.sha256Checksum || ''
      });
    }
  }
  if (dirty) {
    await targetUser.save();
  }
}

async function verifyRegistrationOtpRecord(cleanEmail, otp) {
  const record = await RegistrationOtp.findOne({ email: cleanEmail });
  if (!record) {
    throw new ApiError(400, 'No active email verification code found. Please request an OTP first.');
  }
  if ((record.attempts || 0) >= 5) {
    throw new ApiError(429, 'Too many invalid verification attempts. Please request a new OTP.');
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw new ApiError(400, 'Email verification OTP has expired. Please request a new code.');
  }
  if (!verifyOtpAgainstStored(otp, record.otpHash, env.nodeEnv)) {
    const nextAttempts = (record.attempts || 0) + 1;
    record.attempts = nextAttempts;
    if (nextAttempts >= 5) {
      record.expiresAt = new Date(Date.now() + 60 * 1000);
    }
    await record.save();
    throw new ApiError(
      nextAttempts >= 5 ? 429 : 400,
      nextAttempts >= 5
        ? 'Too many invalid verification attempts. Please request a new OTP.'
        : 'Invalid email verification code.'
    );
  }
  record.verified = true;
  await record.save();
  return record;
}

async function assertRegistrationEmailVerified({ email, verificationToken = '', otp = '' }) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (verificationToken) {
    try {
      verifyEmailVerificationToken(verificationToken, cleanEmail);
      return;
    } catch {
      throw new ApiError(400, 'Email verification session expired or invalid. Please verify your email OTP again.');
    }
  }
  if (otp && String(otp).trim()) {
    await verifyRegistrationOtpRecord(cleanEmail, otp);
    return;
  }
  throw new ApiError(400, 'Email OTP verification is required to complete registration.');
}

export const sendRegistrationOtp = asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  const name = String(req.body?.name || '').trim();
  const role = String(req.body?.role || 'attendee').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    throw new ApiError(400, 'Please enter a valid email address for OTP verification.');
  }

  const existing = await User.findOne({ email: cleanEmail }).select('_id');
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists. Please sign in instead.');
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = encodeOtpForStorage(otp, env.nodeEnv);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await RegistrationOtp.findOneAndUpdate(
    { email: cleanEmail },
    {
      $set: {
        email: cleanEmail,
        name,
        role,
        otpHash,
        attempts: 0,
        verified: false,
        expiresAt
      }
    },
    { upsert: true, new: true }
  );

  const accountType =
    role === ROLES.ORGANIZER ? 'Organizer' : role === ROLES.VENDOR ? 'Vendor' : 'Member';
  const delivery = await sendRegistrationOtpEmail({
    to: cleanEmail,
    name,
    otp,
    accountType
  });

  if (!delivery.sent && env.nodeEnv === 'production') {
    throw new ApiError(502, `Unable to deliver verification email: ${delivery.error || 'SMTP delivery failed'}`);
  }

  res.json({
    success: true,
    message:
      delivery.mode === 'smtp_live'
        ? `A 6-digit verification OTP has been sent to ${cleanEmail}.`
        : `6-digit verification OTP generated for ${cleanEmail} (local preview active because SMTP is unconfigured).`,
    emailMode: delivery.mode,
    ...(delivery.mode === 'local_preview' && env.nodeEnv !== 'production' ? { devPreviewOtp: otp } : {})
  });
});

export const verifyRegistrationOtp = asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();

  if (!cleanEmail || !otp) {
    throw new ApiError(400, 'Email and 6-digit OTP verification code are required.');
  }

  const existing = await User.findOne({ email: cleanEmail }).select('_id');
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  const record = await verifyRegistrationOtpRecord(cleanEmail, otp);
  const verificationToken = generateEmailVerificationToken(cleanEmail, record.role || 'registration');

  res.json({
    success: true,
    verified: true,
    verificationToken,
    message: 'Email verified cleanly.'
  });
});

export const register = asyncHandler(async (req, res) => {
  const {
    name,
    email,
    password,
    role = ROLES.ATTENDEE,
    title = '',
    organization = '',
    interests = [],
    skills = [],
    verificationToken = '',
    otp = ''
  } = req.body;

  if (!name || !email || !password) {
    throw new ApiError(400, 'Name, email, and password (minimum 6 characters) are required.');
  }
  ensureMinLengthPassword(password, ApiError);
  if (role && role !== ROLES.ATTENDEE) {
    throw new ApiError(403, 'Organizer and Vendor registrations require business KYC documents via the Partner Application portal.');
  }

  const cleanEmail = email.toLowerCase().trim();
  const safeRole = ROLES.ATTENDEE;
  const existing = await User.findOne({ email: cleanEmail });
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  await assertRegistrationEmailVerified({ email: cleanEmail, verificationToken, otp });

  const user = new User({
    name: name.trim(),
    email: cleanEmail,
    password,
    role: safeRole,
    verificationStatus: 'not_required',
    title,
    organization,
    interests: Array.isArray(interests) ? interests : [],
    skills: Array.isArray(skills) ? skills : []
  });

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  user.refreshTokens = [refreshToken];
  user.lastLoginAt = new Date();
  await user.save();
  await RegistrationOtp.deleteOne({ email: cleanEmail }).catch(() => {});

  await Notification.create({
    user: user._id,
    title: 'Welcome to Eventra India',
    message: `Your ${ROLE_META[safeRole].label} workspace is ready. Discover live events and manage bookings seamlessly.`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'USER_REGISTERED',
    targetType: 'User',
    targetId: user._id.toString(),
    details: `Registered as ${safeRole}`
  });

  res.status(201).json({
    success: true,
    user: user.toSafeJSON(),
    permissions: ROLE_META[user.role]?.permissions || [],
    accessToken,
    refreshToken
  });
});

const PORTAL_ROLE_REJECTION_MESSAGE = Object.freeze({
  [ROLES.ATTENDEE]:
    'This Customer Sign In is only for normal user accounts. Please use your dedicated Organiser, Vendor, Ground Staff, or Super Admin login page.',
  [ROLES.ORGANIZER]: 'Access denied. Only Organiser accounts are permitted to sign in through the Organiser Portal.',
  [ROLES.VENDOR]: 'Access denied. Only Vendor accounts are permitted to sign in through the Vendor Portal.',
  [ROLES.STAFF]: 'Access denied. Only Ground Staff accounts are permitted to sign in through the Ground Staff Portal.',
  [ROLES.SUPER_ADMIN]: 'Access denied. This login portal is restricted to Super Admin accounts.'
});

export function createPortalLoginHandler(requiredRole = ROLES.ATTENDEE) {
  return asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
      throw new ApiError(400, 'Email and password are required.');
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() }).select('+password +refreshTokens');
    if (!user || !(await user.comparePassword(password))) {
      throw new ApiError(401, 'Invalid email or password.');
    }
    if (user.status === 'suspended') {
      throw new ApiError(403, 'Account has been suspended by an administrator or organiser.');
    }
    if (user.role === ROLES.STAFF && user.staffActivated === false) {
      throw new ApiError(
        403,
        'Your Ground Staff account is pending activation. Open the invitation link sent to your email to create your password.'
      );
    }
    if (user.role !== requiredRole) {
      throw new ApiError(
        403,
        PORTAL_ROLE_REJECTION_MESSAGE[requiredRole] || 'Access denied for this login portal.'
      );
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    user.refreshTokens = [...(user.refreshTokens || []).slice(-4), refreshToken];
    user.lastLoginAt = new Date();
    await ensureOrganizerId(user);
    await user.save();

    res.json({
      success: true,
      user: user.toSafeJSON(),
      permissions: ROLE_META[user.role]?.permissions || [],
      accessToken,
      refreshToken
    });
  });
}

export const login = createPortalLoginHandler(ROLES.ATTENDEE);
export const loginOrganizer = createPortalLoginHandler(ROLES.ORGANIZER);
export const loginVendor = createPortalLoginHandler(ROLES.VENDOR);
export const loginStaff = createPortalLoginHandler(ROLES.STAFF);
export const loginSuperAdmin = createPortalLoginHandler(ROLES.SUPER_ADMIN);

export const refresh = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) {
    throw new ApiError(400, 'Refresh token is required.');
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new ApiError(401, 'Invalid or expired refresh token.');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokens');
  if (!user || !user.refreshTokens.includes(refreshToken)) {
    throw new ApiError(401, 'Refresh token revoked.');
  }
  if (user.status === 'suspended' || (user.role === ROLES.STAFF && user.staffActivated === false)) {
    throw new ApiError(403, 'Account access is suspended or pending activation.');
  }

  const newAccessToken = generateAccessToken(user);
  const newRefreshToken = generateRefreshToken(user);
  user.refreshTokens = [...user.refreshTokens.filter((t) => t !== refreshToken).slice(-4), newRefreshToken];
  await user.save();

  res.json({
    success: true,
    accessToken: newAccessToken,
    refreshToken: newRefreshToken
  });
});

export const logout = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;
  if (req.user && refreshToken) {
    await User.findByIdAndUpdate(req.user._id, {
      $pull: { refreshTokens: refreshToken }
    });
  }
  res.json({ success: true, message: 'Signed out successfully.' });
});

export const getMe = asyncHandler(async (req, res) => {
  await ensureOrganizerId(req.user);
  const cfg = await getSingletonConfig();
  res.json({
    success: true,
    user: req.user.toSafeJSON(),
    permissions: ROLE_META[req.user.role]?.permissions || [],
    partnerPrivileges: ['organizer', 'vendor'].includes(req.user.role)
      ? getEffectivePartnerPrivileges(req.user, cfg)
      : null
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  if (req.body?.role !== undefined && req.body.role !== req.user.role) {
    throw new ApiError(403, 'Role changes are restricted to authorized administrative processes.');
  }
  const allowedFields = ['name', 'title', 'organization', 'phone', 'bio', 'interests', 'skills', 'networkingOptIn'];
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      req.user[field] = req.body[field];
    }
  }
  if (req.body.bankDetails && typeof req.body.bankDetails === 'object') {
    const bd = req.body.bankDetails;
    const rawAcct = String(bd.accountNumber || bd.accountNumberMasked || '').trim();
    req.user.bankDetails = {
      accountHolderName: bd.accountHolderName || req.user.bankDetails?.accountHolderName || req.user.organization || req.user.name,
      bankName: bd.bankName ?? req.user.bankDetails?.bankName ?? '',
      accountNumberMasked: rawAcct ? (rawAcct.startsWith('XXXXXX') ? rawAcct : `XXXXXX${rawAcct.slice(-4)}`) : (req.user.bankDetails?.accountNumberMasked || ''),
      ifscCode: bd.ifscCode ? String(bd.ifscCode).trim().toUpperCase() : (req.user.bankDetails?.ifscCode || ''),
      upiId: bd.upiId ?? req.user.bankDetails?.upiId ?? ''
    };
  }
  await req.user.save();
  res.json({
    success: true,
    user: req.user.toSafeJSON(),
    permissions: ROLE_META[req.user.role]?.permissions || []
  });
});

export const getRolesMatrix = asyncHandler(async (_req, res) => {
  res.json({ success: true, roles: ROLE_META });
});

export const getPartnerPlans = asyncHandler(async (_req, res) => {
  const cfg = await getSingletonConfig();
  res.json({
    success: true,
    organizerPlans: cfg.organizerPlans || [],
    vendorPlans: [],
    ticketPlatformCommissionPercent: cfg.ticketPlatformCommissionPercent ?? 5,
    ticketConvenienceFeePercent: cfg.ticketConvenienceFeePercent ?? 3,
    vendorFacilitationFeePercent: cfg.vendorFacilitationFeePercent ?? 4,
    gstRatePercent: cfg.gstRatePercent ?? 18,
    treasuryUpiId: cfg.treasuryUpiId,
    requireKycForPartners: cfg.requireKycForPartners
  });
});

export const partnerRegister = asyncHandler(async (req, res) => {
  const {
    role,
    name,
    email,
    password,
    phone = '',
    title = '',
    organization = '',
    bio = '',
    planKey = '',
    bankDetails = {},
    kycDocuments = [],
    verificationToken = '',
    otp = ''
  } = req.body;

  if (![ROLES.ORGANIZER, ROLES.VENDOR].includes(role)) {
    throw new ApiError(400, 'Partner registration must select either Organizer or Vendor track.');
  }
  if (!name || !email || !password || !organization) {
    throw new ApiError(400, 'Contact name, work email, password (min 6 chars), and company/shop name are required.');
  }
  ensureMinLengthPassword(password, ApiError);

  const validDocs = (Array.isArray(kycDocuments) ? kycDocuments : []).filter(
    (d) => d.docType && d.docNumber && String(d.docNumber).trim().length >= 4
  );

  const cleanEmail = email.toLowerCase().trim();
  const existing = await User.findOne({ email: cleanEmail });
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  await assertRegistrationEmailVerified({ email: cleanEmail, verificationToken, otp });

  const config = await getSingletonConfig();
  const isOrganizer = role === ROLES.ORGANIZER;
  const selectedPlan = isOrganizer ? findPlanForRole(config, role, planKey) : null;
  if (isOrganizer && planKey && !selectedPlan) {
    throw new ApiError(400, 'Selected organizer package does not exist.');
  }
  const verificationStatus = config.requireKycForPartners ? 'pending_review' : 'approved';
  const initialPartnerPlan = selectedPlan
    ? buildPartnerPlanSubdoc(selectedPlan, {
        status: verificationStatus === 'approved' ? 'active' : 'pending_payment',
        pricePaid: 0
      })
    : undefined;
  const rawAcct = String(bankDetails.accountNumber || bankDetails.accountNumberMasked || '').trim();
  const maskedAcct = rawAcct ? `XXXXXX${rawAcct.slice(-4)}` : '';

  const storedDocs = [];
  for (const d of validDocs) {
    const encryptedMeta = await storeEncryptedKycDocument({
      userId: cleanEmail.replace(/[^a-z0-9]/gi, '_'),
      docType: d.docType,
      docNumber: d.docNumber,
      fileName: d.fileName,
      mimeType: d.mimeType,
      fileContentBase64: d.fileContentBase64,
      organization: organization.trim(),
      ownerEmail: cleanEmail
    });
    storedDocs.push({
      ...encryptedMeta,
      verified: verificationStatus === 'approved'
    });
  }

  const user = new User({
    name: name.trim(),
    email: cleanEmail,
    password,
    phone: phone.trim(),
    role,
    verificationStatus,
    kycSubmittedAt: new Date(),
    kycDocuments: storedDocs,
    bankDetails: {
      accountHolderName: bankDetails.accountHolderName || organization,
      bankName: bankDetails.bankName || '',
      accountNumberMasked: maskedAcct,
      ifscCode: String(bankDetails.ifscCode || '').trim().toUpperCase(),
      upiId: bankDetails.upiId || ''
    },
    ...(initialPartnerPlan ? { partnerPlan: initialPartnerPlan } : {}),
    title: title || (role === ROLES.ORGANIZER ? 'Event Director' : 'Business Partner'),
    organization: organization.trim(),
    ...(role === ROLES.ORGANIZER && (req.body?.assignedVenue?.name || req.body?.venueName)
      ? {
          assignedVenue: {
            name: String(req.body?.assignedVenue?.name || req.body?.venueName || '').trim(),
            city: String(req.body?.assignedVenue?.city || req.body?.venueCity || '').trim(),
            address: String(req.body?.assignedVenue?.address || req.body?.venueAddress || '').trim()
          }
        }
      : {}),
    bio
  });

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  user.refreshTokens = [refreshToken];
  user.lastLoginAt = new Date();
  await user.save();
  await RegistrationOtp.deleteOne({ email: cleanEmail }).catch(() => {});
  await syncKycDocumentRecords(user);
  if (role === ROLES.VENDOR) {
    const { ensureVendorPaymentProfile } = await import('../services/vendorFinanceService.js');
    await ensureVendorPaymentProfile(user._id).catch(() => {});
  }

  const requiresPlanPayment = initialPartnerPlan?.status === 'pending_payment';

  if (!requiresPlanPayment) {
    const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
    if (admins.length) {
      await Notification.insertMany(
        admins.map((adm) => ({
          user: adm._id,
          title: `New ${role === ROLES.ORGANIZER ? 'Organizer' : 'Vendor'} KYC Application`,
          message: `${organization} (${name}) submitted ${validDocs.length} KYC documents for verification.`,
          type: 'system',
          link: '/dashboard'
        }))
      );
    }
  }

  await Notification.create({
    user: user._id,
    title: requiresPlanPayment ? 'Complete Subscription Payment to Enter Approval' : 'Partner Application Received',
    message: requiresPlanPayment
      ? `Your KYC docs for ${organization} are saved. Complete payment for ${selectedPlan.name} to enter Super Admin's approval queue.`
      : verificationStatus === 'pending_review'
        ? `Your KYC documents for ${organization} are under Super Admin review.`
        : `Your ${ROLE_META[role].label} workspace is verified and ready.`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'PARTNER_KYC_SUBMITTED',
    targetType: 'User',
    targetId: user._id.toString(),
    details: `${organization} applied as ${role} (${selectedPlan?.name || 'Standard'}) with ${validDocs.map((d) => d.docType).join(', ')}${requiresPlanPayment ? ' — awaiting subscription payment' : ''}`
  });

  res.status(201).json({
    success: true,
    requiresSubscriptionPayment: requiresPlanPayment,
    user: user.toSafeJSON(),
    permissions: ROLE_META[user.role]?.permissions || [],
    accessToken,
    refreshToken
  });
});

export const resubmitKyc = asyncHandler(async (req, res) => {
  if (![ROLES.ORGANIZER, ROLES.VENDOR].includes(req.user.role)) {
    throw new ApiError(403, 'Only Organizer or Vendor accounts submit business KYC.');
  }

  if (req.user.role === ROLES.ORGANIZER && req.user.partnerPlan?.status === 'pending_payment') {
    throw new ApiError(403, 'Please pay your subscription package fee first before uploading KYC documents.');
  }

  const hasAdminRequest = Boolean(req.user.kycUpdateRequest?.requested);
  if (req.user.verificationStatus === 'approved' && !hasAdminRequest) {
    throw new ApiError(403, 'Your KYC is already verified. Document uploads unlock only when Super Admin requests an update.');
  }

  const { kycDocuments = [], bankDetails = {}, organization } = req.body;
  const validDocs = (Array.isArray(kycDocuments) ? kycDocuments : []).filter(
    (d) => d.docType && d.docNumber && String(d.docNumber).trim().length >= 4
  );
  const existingCount = Array.isArray(req.user.kycDocuments) ? req.user.kycDocuments.length : 0;
  const minRequiredDocs = existingCount < 2 && req.user.verificationStatus !== 'approved' ? 2 : 1;
  if (validDocs.length < minRequiredDocs) {
    throw new ApiError(
      400,
      minRequiredDocs === 2
        ? 'Please upload at least 2 valid Indian KYC documents (e.g., PAN and GSTIN / License).'
        : 'Please provide at least 1 valid KYC document number and file.'
    );
  }

  if (organization) req.user.organization = organization.trim();

  const existingDocs = Array.isArray(req.user.kycDocuments)
    ? req.user.kycDocuments.map((d) => (d.toObject ? d.toObject() : { ...d }))
    : [];

  for (const d of validDocs) {
    const encryptedMeta = await storeEncryptedKycDocument({
      userId: req.user._id.toString(),
      docType: d.docType.trim(),
      docNumber: d.docNumber,
      fileName: d.fileName,
      mimeType: d.mimeType,
      fileContentBase64: d.fileContentBase64,
      organization: req.user.organization,
      ownerEmail: req.user.email
    });
    const newDocEntry = { ...encryptedMeta, verified: false };
    const matchIdx = existingDocs.findIndex(
      (ed) => String(ed.docType || '').toLowerCase() === String(d.docType).trim().toLowerCase()
    );
    if (matchIdx >= 0) {
      existingDocs[matchIdx] = newDocEntry;
    } else {
      existingDocs.push(newDocEntry);
    }
  }

  req.user.kycDocuments = existingDocs;
  if (bankDetails.ifscCode) {
    const rawAcct = String(bankDetails.accountNumber || bankDetails.accountNumberMasked || '').trim();
    req.user.bankDetails = {
      accountHolderName: bankDetails.accountHolderName || req.user.organization,
      bankName: bankDetails.bankName || '',
      accountNumberMasked: rawAcct ? `XXXXXX${rawAcct.slice(-4)}` : req.user.bankDetails?.accountNumberMasked || '',
      ifscCode: String(bankDetails.ifscCode).trim().toUpperCase(),
      upiId: bankDetails.upiId || ''
    };
  }

  const wasApproved = req.user.verificationStatus === 'approved';
  if (wasApproved) {
    // Keep already-verified partners unblocked while Admin reviews the single requested document
    req.user.verificationStatus = 'approved';
    req.user.kycUpdateRequest = {
      ...(req.user.kycUpdateRequest?.toObject ? req.user.kycUpdateRequest.toObject() : req.user.kycUpdateRequest || {}),
      requested: false,
      submittedAt: new Date()
    };
  } else {
    req.user.verificationStatus = 'pending_review';
    req.user.kycRejectionReason = '';
    req.user.kycReviewedAt = undefined;
    req.user.kycReviewedBy = undefined;
  }
  req.user.kycSubmittedAt = new Date();
  await req.user.save();
  await syncKycDocumentRecords(req.user);

  const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
  if (admins.length) {
    await Notification.insertMany(
      admins.map((adm) => ({
        user: adm._id,
        title: wasApproved ? 'Requested KYC Document Uploaded (Portal Active)' : 'Partner KYC Resubmitted',
        message: `${req.user.organization || req.user.name} (${req.user.role}) uploaded ${validDocs.map((d) => d.docType).join(', ')}.`,
        type: 'system',
        link: '/dashboard'
      }))
    );
  }

  await Notification.create({
    user: req.user._id,
    title: wasApproved ? 'Requested Document Uploaded' : 'KYC Documents Updated — Under Admin Review',
    message: wasApproved
      ? 'Your requested compliance document has been uploaded for Super Admin verification. All portal operations remain active.'
      : 'Your updated KYC documents were encrypted and queued for Super Admin verification.',
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: wasApproved ? 'PARTNER_REQUESTED_KYC_UPLOADED' : 'PARTNER_KYC_RESUBMITTED',
    targetType: 'User',
    targetId: req.user._id.toString(),
    details: `${req.user.organization || req.user.email} uploaded ${validDocs.map((d) => d.docType).join(', ')}${wasApproved ? ' (portal remained active)' : ' (pending initial approval)'}`
  });

  res.json({
    success: true,
    reverificationRequired: true,
    portalBlocked: !wasApproved,
    user: req.user.toSafeJSON(),
    message: wasApproved
      ? 'Requested document submitted for Super Admin review. Your portal remains active.'
      : 'Updated KYC submitted. Your portal will unlock once Super Admin approves.'
  });
});

export const downloadKycDocument = asyncHandler(async (req, res) => {
  const { userId, docId } = req.params;
  const isSelf = String(req.user._id) === String(userId);
  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;
  if (!isSelf && !isAdmin) {
    throw new ApiError(403, 'Access denied: only the document owner or Super Admin can decrypt and download KYC documents.');
  }

  const targetUser = await User.findById(userId);
  if (!targetUser) throw new ApiError(404, 'Account not found.');

  const doc =
    targetUser.kycDocuments.id(docId) ||
    (!Number.isNaN(Number(docId)) ? targetUser.kycDocuments[Number(docId)] : null);
  if (!doc) throw new ApiError(404, 'KYC document not found.');

  const { buffer, fileName, mimeType } = await fetchAndDecryptKycDocument(doc, {
    organization: targetUser.organization,
    email: targetUser.email
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'KYC_DOCUMENT_DOWNLOADED',
    targetType: 'User',
    targetId: targetUser._id.toString(),
    details: `Decrypted & downloaded "${doc.docType}" (${doc.storageProvider || 'vault'} / ${doc.encryptionAlgorithm || 'AES-256-GCM'})`
  });

  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
  res.send(buffer);
});

export const getStorageStatus = asyncHandler(async (_req, res) => {
  res.json({
    success: true,
    storage: getS3StorageStatus(),
    email: getEmailProviderStatus(),
    webhook: {
      razorpayWebhookConfigured: Boolean(env.razorpayWebhookSecret)
    }
  });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  if (!email) throw new ApiError(400, 'Please enter your registered email address.');

  const user = await User.findOne({ email }).select('+resetPasswordOtpHash +resetPasswordOtpExpires');
  if (!user) {
    return res.json({
      success: true,
      message: 'If an account matches this email, a verification code has been sent.'
    });
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  user.resetPasswordOtpHash = encodeOtpForStorage(otp, env.nodeEnv);
  user.resetPasswordOtpExpires = new Date(Date.now() + 15 * 60 * 1000);
  user.resetPasswordOtpAttempts = 0;
  await user.save({ validateBeforeSave: false });

  const delivery = await sendPasswordResetOtpEmail({ to: user.email, name: user.name, otp });

  res.json({
    success: true,
    message: delivery.mode === 'smtp_live'
      ? `A 6-digit reset verification code was sent to ${user.email}.`
      : `Verification code generated for ${user.email} (local preview active because SMTP is unconfigured).`,
    emailMode: delivery.mode,
    ...(delivery.mode === 'local_preview' && env.nodeEnv !== 'production' ? { devPreviewOtp: otp } : {})
  });
});

export const verifyResetOtp = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();
  if (!email || !otp) {
    throw new ApiError(400, 'Email and 6-digit verification code are required.');
  }

  const user = await User.findOne({ email }).select('+resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordOtpAttempts');
  if (!user || !user.resetPasswordOtpHash || !user.resetPasswordOtpExpires) {
    throw new ApiError(400, 'No active password reset request found. Please request a new code.');
  }
  if ((user.resetPasswordOtpAttempts || 0) >= 5) {
    throw new ApiError(429, 'Too many invalid verification attempts. Please request a new OTP.');
  }
  if (user.resetPasswordOtpExpires.getTime() < Date.now()) {
    throw new ApiError(400, 'Verification code has expired. Please request a new code.');
  }
  if (!verifyOtpAgainstStored(otp, user.resetPasswordOtpHash, env.nodeEnv)) {
    const nextAttempts = (user.resetPasswordOtpAttempts || 0) + 1;
    user.resetPasswordOtpAttempts = nextAttempts;
    if (nextAttempts >= 5) {
      user.resetPasswordOtpHash = undefined;
      user.resetPasswordOtpExpires = undefined;
    }
    await user.save({ validateBeforeSave: false });
    throw new ApiError(nextAttempts >= 5 ? 429 : 400, nextAttempts >= 5 ? 'Too many invalid verification attempts. Please request a new OTP.' : 'Invalid verification code.');
  }

  res.json({ success: true, verified: true, message: 'Verification code confirmed. Enter your new password.' });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!email || !otp) {
    throw new ApiError(400, 'Email and 6-digit verification code are required.');
  }
  ensureMinLengthPassword(newPassword, ApiError);

  const user = await User.findOne({ email }).select('+password +resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordOtpAttempts +refreshTokens');
  if (!user || !user.resetPasswordOtpHash || !user.resetPasswordOtpExpires) {
    throw new ApiError(400, 'No active password reset request found. Please request a new code.');
  }
  if ((user.resetPasswordOtpAttempts || 0) >= 5) {
    throw new ApiError(429, 'Too many invalid verification attempts. Please request a new OTP.');
  }
  if (user.resetPasswordOtpExpires.getTime() < Date.now()) {
    throw new ApiError(400, 'Verification code has expired. Please request a new code.');
  }

  if (!verifyOtpAgainstStored(otp, user.resetPasswordOtpHash, env.nodeEnv)) {
    const nextAttempts = (user.resetPasswordOtpAttempts || 0) + 1;
    user.resetPasswordOtpAttempts = nextAttempts;
    if (nextAttempts >= 5) {
      user.resetPasswordOtpHash = undefined;
      user.resetPasswordOtpExpires = undefined;
    }
    await user.save({ validateBeforeSave: false });
    throw new ApiError(nextAttempts >= 5 ? 429 : 400, nextAttempts >= 5 ? 'Too many invalid verification attempts. Please request a new OTP.' : 'Invalid verification code.');
  }

  const sameAsCurrent = await user.comparePassword(newPassword);
  if (sameAsCurrent) {
    throw new ApiError(400, 'New password must be different from your current password.');
  }

  const wasPendingStaff = user.role === ROLES.STAFF && user.staffActivated === false;
  user.password = newPassword;
  if (wasPendingStaff) {
    user.staffActivated = true;
  }
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  user.resetPasswordOtpHash = undefined;
  user.resetPasswordOtpExpires = undefined;
  user.resetPasswordOtpAttempts = 0;
  user.refreshTokens = [];
  await user.save();

  if (wasPendingStaff) {
    await StaffAssignment.updateMany(
      { staffUser: user._id, invitationStatus: 'pending' },
      {
        $set: { invitationStatus: 'accepted', activatedAt: new Date(), inviteTokenHash: '' },
        $unset: { inviteTokenExpiresAt: 1 }
      }
    );
  }

  sendPasswordResetSuccessEmail({ to: user.email, name: user.name }).catch(() => {});

  await AuditLog.create({
    actor: user._id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'PASSWORD_RESET_COMPLETED',
    targetType: 'User',
    targetId: user._id.toString(),
    details: 'Password updated via verified OTP; previous password and refresh tokens invalidated'
  });

  res.json({ success: true, message: 'Password updated successfully. Previous password is now disabled.' });
});

export const uploadMediaToS3 = asyncHandler(async (req, res) => {
  const {
    folder = 'media',
    category = '',
    title = '',
    relatedModel = '',
    relatedId = '',
    fileName,
    mimeType = 'image/jpeg',
    fileContentBase64
  } = req.body || {};
  if (!fileName || !fileContentBase64) {
    throw new ApiError(400, 'Please select a JPEG, PNG, or PDF file (max 1 MB) to upload.');
  }
  const allowedFolders = ['event-covers', 'vendor-proofs', 'media', 'e2e-covers', 'documents'];
  const safeFolder = allowedFolders.includes(folder) ? folder : 'media';

  const uploaded = await storeMediaAsset({
    folder: safeFolder,
    userId: req.user._id.toString(),
    fileName,
    mimeType,
    fileContentBase64
  });

  const resolvedCategory = ['kyc_document', 'vendor_proof', 'event_media', 'general_document'].includes(category)
    ? category
    : safeFolder === 'vendor-proofs'
    ? 'vendor_proof'
    : safeFolder === 'event-covers'
    ? 'event_media'
    : 'general_document';

  const record = await DocumentRecord.create({
    owner: req.user._id,
    category: resolvedCategory,
    title: String(title || fileName).trim(),
    relatedModel: String(relatedModel || ''),
    relatedId: String(relatedId || ''),
    fileName,
    mimeType: uploaded.mimeType,
    fileSize: uploaded.fileSize,
    storageProvider: uploaded.storageProvider,
    s3Bucket: uploaded.s3Bucket,
    s3Region: uploaded.s3Region || env.awsRegion,
    s3Key: uploaded.s3Key,
    s3Url: uploaded.s3Url,
    s3Uri: uploaded.s3Uri || '',
    previewUrl: uploaded.url,
    encrypted: false,
    sha256Checksum: uploaded.sha256Checksum || ''
  });
  record.downloadUrl = `/api/auth/documents/${record._id}/download`;
  await record.save();

  res.status(201).json({
    success: true,
    document: record,
    asset: {
      ...uploaded,
      documentId: record._id,
      downloadUrl: record.downloadUrl
    }
  });
});

export const listStoredDocuments = asyncHandler(async (req, res) => {
  const filter = req.user.role === ROLES.SUPER_ADMIN && req.query.scope === 'all' ? {} : { owner: req.user._id };
  if (req.query.category) filter.category = req.query.category;

  const documents = await DocumentRecord.find(filter)
    .populate('owner', 'name email organization role')
    .sort({ createdAt: -1 })
    .limit(100);

  res.json({ success: true, count: documents.length, documents });
});

export const downloadStoredDocument = asyncHandler(async (req, res) => {
  const record = await DocumentRecord.findById(req.params.id).select('+iv +authTag');
  if (!record) throw new ApiError(404, 'Document record not found.');

  const isOwner = String(record.owner) === String(req.user._id);
  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;
  if (record.category !== 'event_media' && !isOwner && !isAdmin) {
    throw new ApiError(403, 'Access denied: only the document owner or Super Admin can download private records.');
  }

  if (req.query.presigned === 'true' && record.storageProvider === 'aws_s3' && !record.encrypted) {
    const presignedUrl = await generatePresignedS3DownloadUrl({
      bucket: record.s3Bucket,
      key: record.s3Key,
      fileName: record.fileName
    });
    if (presignedUrl) {
      return res.json({ success: true, presignedUrl, s3Url: record.s3Url, expiresInSeconds: 600 });
    }
  }

  const { buffer, fileName, mimeType } = await fetchStoredDocument(record);
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${String(fileName || 'document').replace(/"/g, '')}"`);
  res.send(buffer);
});

export const getStaffInviteInfo = asyncHandler(async (req, res) => {
  const rawToken = String(req.params.token || '').trim();
  if (!rawToken || rawToken.length < 16) {
    throw new ApiError(400, 'Invalid invitation link.');
  }
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const assignment = await StaffAssignment.findOne({ inviteTokenHash: tokenHash })
    .select('+inviteTokenExpiresAt')
    .populate('staffUser', 'name email phone status staffActivated')
    .populate('organizer', 'name organization')
    .populate('event', 'title startDate venue');

  if (!assignment || !assignment.staffUser) {
    throw new ApiError(404, 'Invitation link is invalid or has already been used.');
  }
  if (
    ['revoked', 'inactive'].includes(assignment.status) ||
    assignment.invitationStatus === 'revoked' ||
    assignment.staffUser.status === 'suspended'
  ) {
    throw new ApiError(403, 'This staff invitation has been deactivated or revoked by the organiser.');
  }
  if (!assignment.inviteTokenExpiresAt || assignment.inviteTokenExpiresAt.getTime() < Date.now()) {
    throw new ApiError(400, 'This staff invitation link has expired. Ask your organiser to resend an invitation.');
  }

  res.json({
    success: true,
    invite: {
      staffName: assignment.staffUser.name,
      staffEmail: assignment.staffUser.email,
      staffPhone: assignment.staffUser.phone || '',
      organizerName: assignment.organizer?.organization || assignment.organizer?.name || 'Organiser',
      eventTitle: assignment.event?.title || 'Event Desk',
      assignedGate: assignment.assignedGate,
      staffRole: assignment.staffRole,
      permissions: assignment.permissions || [],
      expiresAt: assignment.inviteTokenExpiresAt
    }
  });
});

export const activateStaffInvite = asyncHandler(async (req, res) => {
  const rawToken = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  const updatedName = String(req.body?.name || '').trim();
  const updatedPhone = String(req.body?.phone || '').trim();
  if (!rawToken || rawToken.length < 16) {
    throw new ApiError(400, 'Valid invitation token is required.');
  }
  ensureMinLengthPassword(password, ApiError);

  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const assignment = await StaffAssignment.findOne({ inviteTokenHash: tokenHash })
    .select('+inviteTokenHash +inviteTokenExpiresAt')
    .populate('organizer', 'name organization')
    .populate('event', 'title');

  if (!assignment) {
    throw new ApiError(400, 'Invitation link is invalid or has already been used.');
  }
  if (['revoked', 'inactive'].includes(assignment.status) || assignment.invitationStatus === 'revoked') {
    throw new ApiError(403, 'This staff invitation was deactivated or revoked by the organiser.');
  }
  if (!assignment.inviteTokenExpiresAt || assignment.inviteTokenExpiresAt.getTime() < Date.now()) {
    throw new ApiError(400, 'This staff invitation link has expired. Request a new invitation from your organiser.');
  }

  const staffUser = await User.findById(assignment.staffUser).select('+password +refreshTokens');
  if (!staffUser || staffUser.role !== ROLES.STAFF) {
    throw new ApiError(404, 'Ground Staff account not found.');
  }
  if (staffUser.status === 'suspended') {
    throw new ApiError(403, 'This staff account has been deactivated by the organiser.');
  }

  const now = new Date();
  if (updatedName) staffUser.name = updatedName.slice(0, 80);
  if (updatedPhone) staffUser.phone = updatedPhone.slice(0, 25);
  staffUser.password = password;
  staffUser.staffActivated = true;
  staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
  staffUser.refreshTokens = [];
  await staffUser.save();

  assignment.invitationStatus = 'accepted';
  assignment.activatedAt = now;
  assignment.inviteTokenHash = '';
  assignment.inviteTokenExpiresAt = undefined;
  await assignment.save();

  await StaffAssignment.updateMany(
    { staffUser: staffUser._id, _id: { $ne: assignment._id }, invitationStatus: 'pending' },
    {
      $set: { invitationStatus: 'accepted', activatedAt: now, inviteTokenHash: '' },
      $unset: { inviteTokenExpiresAt: 1 }
    }
  );

  await AuditLog.create({
    actor: staffUser._id,
    actorEmail: staffUser.email,
    actorRole: staffUser.role,
    action: 'STAFF_ACCOUNT_ACTIVATED',
    targetType: 'StaffAssignment',
    targetId: assignment.employeeCode,
    details: `${staffUser.email} activated Ground Staff account for "${assignment.event?.title || 'Event'}"`
  });

  res.json({
    success: true,
    message: 'Your Ground Staff password has been set and your account is active.',
    loginPath: '/staff-portal/login',
    email: staffUser.email
  });
});

export const serveMediaFromS3 = asyncHandler(async (req, res) => {
  const objectKey = decodeURIComponent(req.params[0] || req.params.key || '');
  const { buffer, mimeType } = await fetchMediaAsset(objectKey);
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.query.download === '1' || req.query.download === 'true') {
    const baseName = path.basename(objectKey) || 'asset';
    res.setHeader('Content-Disposition', `attachment; filename="${baseName.replace(/"/g, '')}"`);
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buffer);
});

export const submitContactInquiry = asyncHandler(async (req, res) => {
  const { name, email, topic = 'General Support', reference = '', message } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').toLowerCase().trim();
  const cleanTopic = String(topic || 'General Support').trim();
  const cleanRef = String(reference || '').trim().slice(0, 60);
  const cleanMsg = String(message || '').trim();

  if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) || cleanMsg.length < 10) {
    throw new ApiError(400, 'Please enter your name, a valid email address, and a clear message (at least 10 characters).');
  }

  const referenceId = `CNT-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const supportInbox = env.smtp?.user || 'support@eventra.in';

  let relatedEventId;
  let relatedOrganizerId = req.user?.role === ROLES.ORGANIZER ? req.user._id : undefined;

  if (cleanRef) {
    const matchedTicket = await Ticket.findOne({ ticketCode: cleanRef.toUpperCase() }).populate('event', 'organizer');
    if (matchedTicket?.event) {
      relatedEventId = matchedTicket.event._id;
      relatedOrganizerId = relatedOrganizerId || matchedTicket.event.organizer;
    } else if (/^[a-f0-9]{24}$/i.test(cleanRef)) {
      const matchedEv = await Event.findById(cleanRef).select('_id organizer');
      if (matchedEv) {
        relatedEventId = matchedEv._id;
        relatedOrganizerId = relatedOrganizerId || matchedEv.organizer;
      }
    }
  }

  const createdInquiry = await ContactInquiry.create({
    referenceId,
    source: req.user?.role === ROLES.ORGANIZER ? 'organizer_escalation' : 'contact_us',
    priority: req.user?.role === ROLES.ORGANIZER ? 'high' : 'normal',
    name: cleanName,
    email: cleanEmail,
    topic: cleanTopic,
    reference: cleanRef,
    message: cleanMsg,
    senderUser: req.user?._id || undefined,
    relatedOrganizer: relatedOrganizerId,
    relatedEvent: relatedEventId,
    messages: [
      {
        sender: req.user?._id || undefined,
        senderName: cleanName,
        senderRole: req.user?.role || 'guest',
        text: cleanMsg
      }
    ]
  });

  req.app?.get('io')?.emit('inquiry:created', createdInquiry);

  const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
  if (admins.length) {
    await Notification.insertMany(
      admins.map((adm) => ({
        user: adm._id,
        title: `New Contact Inquiry (${referenceId})`,
        message: `${cleanName} (${cleanTopic}): ${cleanMsg.slice(0, 120)}`,
        type: 'system',
        link: '/admin/dashboard'
      }))
    );
  }

  await Promise.all([
    sendEmail({
      to: supportInbox,
      subject: `[${referenceId}] Contact Inquiry (${cleanTopic}) — ${cleanName}`,
      text: `Reference: ${referenceId}\nFrom: ${cleanName} (${cleanEmail})\nTopic: ${cleanTopic}\nBooking / Event Ref: ${cleanRef || 'None'}\n\nMessage:\n${cleanMsg}`
    }).catch(() => {}),
    sendEmail({
      to: cleanEmail,
      subject: `Eventra Support Received [${referenceId}]`,
      text: `Hi ${cleanName},\n\nThank you for contacting Eventra India Support. Your inquiry (${cleanTopic}) has been logged under reference ${referenceId}.\n\nOur support team typically responds within 1 business day.\n\n— Eventra India Support Team`
    }).catch(() => {})
  ]);

  res.status(201).json({
    success: true,
    referenceId,
    message: `Your message has been sent (Reference: ${referenceId}). A confirmation has been queued for ${cleanEmail}.`
  });
});
