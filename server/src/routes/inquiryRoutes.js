import { Router } from 'express';
import {
  getOrganizerInquiries,
  createOrganizerInquiry,
  postInquiryMessage
} from '../controllers/inquiryController.js';
import { protect, authorize } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.get('/organizer/my', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), getOrganizerInquiries);
router.post('/organizer', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), createOrganizerInquiry);
router.post('/:id/messages', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), postInquiryMessage);

export default router;
