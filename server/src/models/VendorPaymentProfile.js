import mongoose from 'mongoose';

const vendorPaymentProfileSchema = new mongoose.Schema(
  {
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true
    },
    registrationFeePaise: {
      type: Number,
      default: 0,
      min: 0,
      max: 0
    },
    payoutEligible: {
      type: Boolean,
      default: true,
      index: true
    },
    suspensionReason: {
      type: String,
      trim: true,
      default: ''
    },
    suspendedAt: { type: Date },
    suspendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reactivatedAt: { type: Date },
    reactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    bankVerificationStatus: {
      type: String,
      enum: ['unverified', 'pending_verification', 'verified', 'rejected'],
      default: 'unverified',
      index: true
    },
    bankVerificationNotes: { type: String, trim: true, default: '' },
    bankVerifiedAt: { type: Date },
    bankVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    bankDetails: {
      accountHolderName: { type: String, trim: true, default: '' },
      bankName: { type: String, trim: true, default: '' },
      accountNumberMasked: { type: String, trim: true, default: '' },
      ifscCode: { type: String, trim: true, uppercase: true, default: '' },
      upiId: { type: String, trim: true, default: '' },
      preferredMethod: { type: String, enum: ['bank_transfer', 'upi'], default: 'bank_transfer' }
    },
    minimumPayoutPaise: {
      type: Number,
      default: 10000,
      min: 100
    },
    autoPayoutEnabled: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

export const VendorPaymentProfile = mongoose.model('VendorPaymentProfile', vendorPaymentProfileSchema);
