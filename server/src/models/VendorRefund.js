import mongoose from 'mongoose';

const vendorRefundSchema = new mongoose.Schema(
  {
    refundReference: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String },
    transaction: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorTransaction', required: true, index: true },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    gatewayRefundId: { type: String, default: '' },
    refundType: { type: String, enum: ['full', 'partial'], required: true },
    refundAmountPaise: { type: Number, required: true, min: 1 },
    commissionReversedPaise: { type: Number, default: 0, min: 0 },
    gatewayFeeAdjustedPaise: { type: Number, default: 0, min: 0 },
    vendorNetReversalPaise: { type: Number, default: 0, min: 0 },
    deductedFromAvailablePaise: { type: Number, default: 0, min: 0 },
    recoverableDebtAddedPaise: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['pending', 'processing', 'processed', 'failed'],
      default: 'processed',
      index: true
    },
    isDispute: { type: Boolean, default: false, index: true },
    disputeStatus: {
      type: String,
      enum: ['none', 'open', 'under_review', 'resolved_refunded', 'resolved_won'],
      default: 'none'
    },
    reason: { type: String, trim: true, default: '' },
    initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    processedAt: { type: Date }
  },
  { timestamps: true }
);

vendorRefundSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
);
vendorRefundSchema.index({ gatewayRefundId: 1 }, { sparse: true });

export const VendorRefund = mongoose.model('VendorRefund', vendorRefundSchema);
