import mongoose from 'mongoose';

export const LEDGER_ACCOUNTS = Object.freeze([
  'PLATFORM_CLEARING',
  'VENDOR_AVAILABLE',
  'VENDOR_PENDING_PAYOUT',
  'VENDOR_PAID_OUT',
  'VENDOR_RECOVERABLE',
  'PLATFORM_COMMISSION',
  'GATEWAY_CHARGES',
  'TAX_LIABILITY',
  'REFUND_LIABILITY'
]);

const ledgerEntrySchema = new mongoose.Schema(
  {
    entryId: { type: String, required: true, unique: true, index: true },
    journalBatchId: { type: String, required: true, index: true },
    idempotencyKey: { type: String },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', index: true },
    transaction: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorTransaction', index: true },
    payout: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorPayout', index: true },
    refund: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorRefund', index: true },
    account: { type: String, enum: LEDGER_ACCOUNTS, required: true, index: true },
    direction: { type: String, enum: ['DEBIT', 'CREDIT'], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    entryType: {
      type: String,
      enum: [
        'PAYMENT_CAPTURE',
        'COMMISSION_CHARGE',
        'GATEWAY_FEE',
        'TAX_RECORD',
        'PAYOUT_REQUEST',
        'PAYOUT_SETTLED',
        'PAYOUT_FAILED_REVERSAL',
        'REFUND_PRINCIPAL',
        'COMMISSION_REVERSAL',
        'GATEWAY_FEE_ADJUSTMENT',
        'RECOVERABLE_CHARGE',
        'RECOVERABLE_OFFSET'
      ],
      required: true,
      index: true
    },
    description: { type: String, required: true, trim: true },
    immutable: { type: Boolean, default: true, immutable: true }
  },
  { timestamps: true }
);

ledgerEntrySchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
);
ledgerEntrySchema.index({ vendor: 1, account: 1, direction: 1 });
ledgerEntrySchema.index({ vendor: 1, event: 1, createdAt: -1 });

function preventLedgerMutation(next) {
  next(new Error('Ledger entries are immutable and cannot be modified or deleted.'));
}

ledgerEntrySchema.pre('updateOne', preventLedgerMutation);
ledgerEntrySchema.pre('updateMany', preventLedgerMutation);
ledgerEntrySchema.pre('findOneAndUpdate', preventLedgerMutation);
ledgerEntrySchema.pre('deleteOne', preventLedgerMutation);
ledgerEntrySchema.pre('findOneAndDelete', preventLedgerMutation);

export const LedgerEntry = mongoose.model('LedgerEntry', ledgerEntrySchema);
