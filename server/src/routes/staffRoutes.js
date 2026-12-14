import { Router } from 'express';
import {
  getOrganizerStaffRoster,
  assignOrCreateStaff,
  sendStaffCredentialsEmail,
  updateStaffAssignment,
  revokeStaffAccess,
  removeStaffAssignment,
  getStaffActivityLogs,
  getMyStaffAssignments,
  reportGateIncident,
  counterLookupTickets,
  issueManualCounterTicket,
  listEventCashPayments,
  confirmCashPayment
} from '../controllers/staffController.js';
import { protect, authorize, requireVerifiedPartner } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.get('/roster', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getOrganizerStaffRoster);
router.post('/assign', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, assignOrCreateStaff);
router.post('/:id/resend-invite', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, sendStaffCredentialsEmail);
router.post('/:id/send-credentials', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, sendStaffCredentialsEmail);
router.post('/:id/revoke', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, revokeStaffAccess);
router.get('/activity', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getStaffActivityLogs);
router.get('/my-assignments', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), getMyStaffAssignments);
router.get('/counter-lookup', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), counterLookupTickets);
router.post('/counter-issue', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), issueManualCounterTicket);
router.get('/cash-payments', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), listEventCashPayments);
router.post('/cash-payments/:paymentId/confirm', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), confirmCashPayment);
router.patch('/:id', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), updateStaffAssignment);
router.delete('/:id', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, removeStaffAssignment);
router.post('/:id/incidents', protect, authorize(ROLES.STAFF, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), reportGateIncident);

export default router;
