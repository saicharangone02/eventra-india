import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { ALL_ROLES, ROLES } from '../constants/roles.js';

export function generateOrganizerId() {
  return `ORG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, minlength: 6, select: false },
    role: { type: String, enum: ALL_ROLES, default: ROLES.ATTENDEE },
    organizerId: { type: String, trim: true, uppercase: true, unique: true, sparse: true },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    verificationStatus: {
      type: String,
      enum: ['not_required', 'pending_review', 'approved', 'rejected'],
      default: 'not_required'
    },
    kycSubmittedAt: { type: Date },
    kycReviewedAt: { type: Date },
    kycReviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    kycRejectionReason: { type: String, default: '' },
    kycDocuments: [
      {
        docType: { type: String, trim: true },
        docNumber: { type: String, trim: true },
        fileName: { type: String, trim: true },
        mimeType: { type: String, trim: true, default: 'application/pdf' },
        fileSize: { type: Number, default: 0 },
        storageProvider: { type: String, enum: ['aws_s3', 'local_encrypted_vault'], default: 'local_encrypted_vault' },
        s3Bucket: { type: String, default: '' },
        s3Key: { type: String, default: '' },
        s3Url: { type: String, default: '' },
        downloadUrl: { type: String, default: '' },
        encryptionAlgorithm: { type: String, default: 'AES-256-GCM' },
        iv: { type: String, default: '' },
        authTag: { type: String, default: '' },
        sha256Checksum: { type: String, default: '' },
        verified: { type: Boolean, default: false },
        uploadedAt: { type: Date, default: Date.now }
      }
    ],
    partnerPlan: {
      planKey: { type: String, default: '' },
      planName: { type: String, default: '' },
      status: { type: String, enum: ['none', 'active', 'pending_payment', 'expired'], default: 'none' },
      billingCycle: { type: String, default: 'monthly' },
      basePrice: { type: Number, default: 0 },
      pricePaid: { type: Number, default: 0 },
      commissionPercent: { type: Number, default: 5 },
      maxEvents: { type: Number, default: 3 },
      maxStaffPerEvent: { type: Number, default: 5 },
      features: [{ type: String }],
      validUntil: { type: Date }
    },
    kycUpdateRequest: {
      requested: { type: Boolean, default: false },
      requestedDocs: [{ type: String, trim: true }],
      reason: { type: String, trim: true, default: '' },
      requestedAt: { type: Date },
      requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      submittedAt: { type: Date }
    },
    bankDetails: {
      accountHolderName: { type: String, default: '' },
      bankName: { type: String, default: '' },
      accountNumberMasked: { type: String, default: '' },
      ifscCode: { type: String, default: '' },
      upiId: { type: String, default: '' }
    },
    avatar: { type: String, default: '' },
    title: { type: String, trim: true, default: '' },
    organization: { type: String, trim: true, default: '' },
    assignedVenue: {
      name: { type: String, trim: true, default: '' },
      city: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' }
    },
    phone: { type: String, trim: true, default: '' },
    employedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    staffActivated: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 0 },
    bio: { type: String, trim: true, maxlength: 500, default: '' },
    interests: [{ type: String, trim: true }],
    skills: [{ type: String, trim: true }],
    networkingOptIn: { type: Boolean, default: true },
    bookmarkedEvents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Event' }],
    refreshTokens: [{ type: String, select: false }],
    resetPasswordOtpHash: { type: String, select: false },
    resetPasswordOtpExpires: { type: Date, select: false },
    resetPasswordOtpAttempts: { type: Number, default: 0, select: false },
    lastLoginAt: { type: Date }
  },
  { timestamps: true }
);

userSchema.pre('save', async function assignOrganizerCodeAndHashPassword(next) {
  if (this.role === ROLES.ORGANIZER && !this.organizerId) {
    this.organizerId = generateOrganizerId();
  }
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  const obj = this.toObject();
  delete obj.password;
  delete obj.refreshTokens;
  if (Array.isArray(obj.kycDocuments)) {
    obj.kycDocuments = obj.kycDocuments.map(({ iv, authTag, ...rest }) => rest);
  }
  return obj;
};

export const User = mongoose.model('User', userSchema);

export async function ensureOrganizerId(userDoc) {
  if (!userDoc || userDoc.role !== ROLES.ORGANIZER) return null;
  if (userDoc.organizerId) return userDoc.organizerId;
  const generated = generateOrganizerId();
  await User.updateOne(
    { _id: userDoc._id, $or: [{ organizerId: { $exists: false } }, { organizerId: '' }, { organizerId: null }] },
    { $set: { organizerId: generated } }
  );
  const fresh = await User.findById(userDoc._id).select('organizerId');
  userDoc.organizerId = fresh?.organizerId || generated;
  return userDoc.organizerId;
}
