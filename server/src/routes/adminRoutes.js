import { Router } from 'express';
import {
  getPlatformOverview,
  listUsers,
  createUserByAdmin,
  updateUserRoleOrStatus,
  verifyUserKyc,
  requestUserKycUpdate,
  deleteUserAccount,
  moderateEvent,
  getPlatformConfig,
  updatePlatformConfig,
  releaseOrganizerEscrow,
  getAdminFinancialHub,
  adminAssignPartnerPlan,
  adminReleaseVendorPayout,
  listContactInquiries,
  updateContactInquiryStatus
} from '../controllers/adminController.js';
import { protect, authorize } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.use(protect, authorize(ROLES.SUPER_ADMIN));

router.get('/overview', getPlatformOverview);
router.get('/users', listUsers);
router.post('/users', createUserByAdmin);
router.patch('/users/:id', updateUserRoleOrStatus);
router.patch('/users/:id/kyc', verifyUserKyc);
router.post('/users/:id/request-kyc-update', requestUserKycUpdate);
router.patch('/users/:id/plan', adminAssignPartnerPlan);
router.delete('/users/:id', deleteUserAccount);
router.patch('/events/:id/moderate', moderateEvent);
router.get('/config', getPlatformConfig);
router.patch('/config', updatePlatformConfig);
router.get('/financial-hub', getAdminFinancialHub);
router.get('/inquiries', listContactInquiries);
router.patch('/inquiries/:id', updateContactInquiryStatus);
router.post('/vendors/:taskId/release-payout', adminReleaseVendorPayout);
router.post('/treasury/release', releaseOrganizerEscrow);

export default router;
