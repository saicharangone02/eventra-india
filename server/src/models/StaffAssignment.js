import mongoose from 'mongoose';

export const STAFF_PERMISSIONS = Object.freeze([
  'on_location_booking',
  'cash_collection',
  'cash_confirmation',
  'qr_verification',
  'attendance_management',
  'view_bookings'
]);

const incidentSchema = new mongoose.Schema(
  {
    message: { type: String, required: true, trim: true },
    severity: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    reportedAt: { type: Date, default: Date.now },
    resolved: { type: Boolean, default: false }
  },
  { _id: true }
);

const staffAssignmentSchema = new mongoose.Schema(
  {
    organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    staffUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    employeeCode: { type: String, required: true },
    staffRole: {
      type: String,
      enum: [
        'Gate Check-In Officer',
        'Box Office / Manual Counter',
        'VIP Concierge',
        'Stage Coordinator',
        'Vendor Liaison',
        'Security Lead'
      ],
      default: 'Gate Check-In Officer'
    },
    permissions: {
      type: [String],
      enum: STAFF_PERMISSIONS,
      default: () => [...STAFF_PERMISSIONS]
    },
    assignedGate: { type: String, default: 'Gate A - Main Entry' },
    shiftStart: { type: String, default: '08:00' },
    shiftEnd: { type: String, default: '18:00' },
    counterNotes: { type: String, trim: true, default: '' },
    invitationStatus: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'accepted' },
    inviteTokenHash: { type: String, select: false, default: '' },
    inviteTokenExpiresAt: { type: Date, select: false },
    invitedAt: { type: Date },
    activatedAt: { type: Date },
    revokedAt: { type: Date },
    revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    lastCredentialsEmailedAt: { type: Date },
    status: { type: String, enum: ['active', 'on_break', 'off_duty', 'inactive', 'revoked'], default: 'active' },
    checkInsProcessed: { type: Number, default: 0 },
    incidents: [incidentSchema]
  },
  { timestamps: true }
);

staffAssignmentSchema.index({ event: 1, staffUser: 1 }, { unique: true });

export const StaffAssignment = mongoose.model('StaffAssignment', staffAssignmentSchema);
