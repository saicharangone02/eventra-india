import mongoose from 'mongoose';

const vendorPayoutSchema = new mongoose.Schema(
  {
    payoutReference: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    eventIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Event' }],
    transactionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'VendorTransaction' }],
    grossEarnedPaise: { type: Number, default: 0, min: 0 },
    commissionDeductedPaise: { type: Number, default: 0, min: 0 },
    recoverableDeductedPaise: { type: Number, default: 0, min: 0 },
    netPayoutPaise: { type: Number, required: true, min: 1 },
    payoutMethod: {
      type: String,
      enum: ['bank_transfer', 'upi', 'razorpayx'],
      default: 'bank_transfer'
    },
    destinationSnapshot: {
      accountHolderName: { type: String, default: '' },
      bankName: { type: String, default: '' },
      accountNumberMasked: { type: String, default: '' },
      ifscCode: { type: String, default: '' },
      upiId: { type: String, default: '' }
    },
    status: {
      type: String,
      enum: ['requested', 'approved', 'processing', 'completed', 'failed', 'rejected', 'cancelled'],
      default: 'requested',
      index: true
    },
    gatewayPayoutId: { type: String, default: '' },
    utrReference: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    notes: { type: String, default: '' },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestedAt: { type: Date, default: Date.now },
    approvedAt: { type: Date },
    processedAt: { type: Date },
    completedAt: { type: Date },
    failedAt: { type: Date }
  },
  { timestamps: true }
);

vendorPayoutSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
);
vendorPayoutSchema.index({ vendor: 1, status: 1, createdAt: -1 });

export const VendorPayout = mongoose.model('VendorPayout', vendorPayoutSchema);
