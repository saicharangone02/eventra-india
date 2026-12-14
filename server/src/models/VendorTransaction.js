import mongoose from 'mongoose';

const timelineEntrySchema = new mongoose.Schema(
  {
    stage: { type: String, trim: true },
    label: { type: String, trim: true },
    note: { type: String, trim: true, default: '' },
    status: { type: String, default: 'completed' },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const vendorTransactionSchema = new mongoose.Schema(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String },
    gatewayProvider: {
      type: String,
      enum: ['razorpay', 'eventra_gateway', 'escrow_settlement'],
      default: 'razorpay'
    },
    gatewayOrderId: { type: String, default: '' },
    gatewayPaymentId: { type: String, default: '' },
    gatewaySignature: { type: String, default: '' },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    payer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    vendorTask: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorTask', index: true },
    orderType: {
      type: String,
      enum: ['vendor_booking', 'vendor_order', 'vendor_service', 'rfp_escrow', 'work_order'],
      default: 'vendor_order'
    },
    orderReference: { type: String, trim: true, default: '' },
    customerName: { type: String, trim: true, default: '' },
    customerEmail: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    currency: { type: String, default: 'INR' },

    // Immutable minor-unit (paise) accounting snapshot recorded upon capture
    grossAmountPaise: { type: Number, required: true, min: 100 },
    taxAmountPaise: { type: Number, default: 0, min: 0 },
    gatewayFeePaise: { type: Number, default: 0, min: 0 },
    commissionAmountPaise: { type: Number, default: 0, min: 0 },
    vendorNetAmountPaise: { type: Number, default: 0, min: 0 },
    refundedAmountPaise: { type: Number, default: 0, min: 0 },
    reversedCommissionPaise: { type: Number, default: 0, min: 0 },
    reversedGatewayFeePaise: { type: Number, default: 0, min: 0 },

    commissionSnapshot: {
      ruleId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommissionRule', default: null },
      scope: { type: String, enum: ['vendor', 'event', 'platform_default'], default: 'platform_default' },
      commissionType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
      percentageRate: { type: Number, default: 4 },
      percentageBps: { type: Number, default: 400 },
      fixedAmountPaise: { type: Number, default: 0 },
      gatewayFeeBps: { type: Number, default: 0 },
      taxRateBps: { type: Number, default: 0 },
      roundingMode: { type: String, default: 'HALF_UP' },
      appliedAt: { type: Date }
    },

    paymentStatus: {
      type: String,
      enum: ['pending', 'succeeded', 'failed', 'cancelled', 'partially_refunded', 'refunded'],
      default: 'pending',
      index: true
    },
    settlementStatus: {
      type: String,
      enum: ['not_applicable', 'unsettled', 'pending_payout', 'settled', 'reversed'],
      default: 'not_applicable',
      index: true
    },
    payout: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorPayout', default: null },
    paymentMethod: { type: String, default: 'razorpay' },
    cardBrand: { type: String, default: '' },
    cardLast4: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    failedAt: { type: Date },
    cancelledAt: { type: Date },
    capturedAt: { type: Date, index: true },
    statusTimeline: { type: [timelineEntrySchema], default: [] },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

vendorTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
);
vendorTransactionSchema.index(
  { gatewayOrderId: 1 },
  { unique: true, partialFilterExpression: { gatewayOrderId: { $type: 'string', $gt: '' } } }
);
vendorTransactionSchema.index(
  { gatewayPaymentId: 1 },
  { unique: true, partialFilterExpression: { gatewayPaymentId: { $type: 'string', $gt: '' } } }
);
vendorTransactionSchema.index({ vendor: 1, event: 1, paymentStatus: 1, createdAt: -1 });

export const VendorTransaction = mongoose.model('VendorTransaction', vendorTransactionSchema);
