import { Router } from 'express';
import {
  getVendorTasks,
  createVendorTask,
  updateVendorTask,
  settleVendorPayout,
  listVendorsDirectory,
  listRfps,
  createRfp,
  updateRfpProposalWindow,
  bidOnRfp,
  awardRfpProposal,
  fundRfpEscrow,
  markRfpDelivered,
  requestRfpRevision,
  releaseRfpEscrow,
  postVendorMessage,
  sendAttendeeManifestToVendor,
  respondToVendorAssignment,
  requestVendorTaskPayout
} from '../controllers/vendorController.js';
import { protect, authorize, requireVerifiedPartner } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.get('/directory', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, listVendorsDirectory);
router.get('/tasks', protect, authorize(ROLES.VENDOR, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getVendorTasks);
router.post('/tasks', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, createVendorTask);
router.patch('/tasks/:id', protect, authorize(ROLES.VENDOR, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, updateVendorTask);
router.post('/tasks/:id/messages', protect, authorize(ROLES.VENDOR, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, postVendorMessage);
router.post('/tasks/:id/send-attendee-manifest', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, sendAttendeeManifestToVendor);
router.post('/tasks/:id/respond', protect, authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN), requireVerifiedPartner, respondToVendorAssignment);
router.post('/tasks/:id/request-payout', protect, authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN), requireVerifiedPartner, requestVendorTaskPayout);
router.post('/tasks/:id/settle', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, settleVendorPayout);

// RFP, Escrow Milestone & Revision Workflow
router.get('/rfps', protect, authorize(ROLES.VENDOR, ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, listRfps);
router.post('/rfps', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, createRfp);
router.patch('/rfps/:id/proposal-window', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, updateRfpProposalWindow);
router.post('/rfps/:id/bid', protect, authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN), requireVerifiedPartner, bidOnRfp);
router.post('/rfps/:id/award', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, awardRfpProposal);
router.post('/rfps/:id/fund-escrow', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, fundRfpEscrow);
router.post('/rfps/:id/mark-delivered', protect, authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN), requireVerifiedPartner, markRfpDelivered);
router.post('/rfps/:id/request-revision', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, requestRfpRevision);
router.post('/rfps/:id/release-escrow', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, releaseRfpEscrow);

export default router;
