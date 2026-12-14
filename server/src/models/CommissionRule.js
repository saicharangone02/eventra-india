import mongoose from 'mongoose';

const commissionRuleSchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ['platform_default', 'event', 'vendor'],
      required: true
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      default: null,
      index: true
    },
    commissionType: {
      type: String,
      enum: ['percentage', 'fixed'],
      required: true,
      default: 'percentage'
    },
    percentageRate: {
      type: Number,
      min: 0,
      max: 50,
      default: 4
    },
    percentageBps: {
      type: Number,
      min: 0,
      max: 5000,
      default: 400
    },
    fixedAmountPaise: {
      type: Number,
      min: 0,
      default: 0
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: ''
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

commissionRuleSchema.index(
  { scope: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, scope: 'platform_default' }
  }
);

commissionRuleSchema.index(
  { scope: 1, event: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, scope: 'event', event: { $type: 'objectId' } }
  }
);

commissionRuleSchema.index(
  { scope: 1, vendor: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, scope: 'vendor', vendor: { $type: 'objectId' } }
  }
);

export const CommissionRule = mongoose.model('CommissionRule', commissionRuleSchema);
