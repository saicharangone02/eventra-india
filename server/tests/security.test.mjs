import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  safeEqualStrings,
  escapeRegex,
  createSafeSearchRegex,
  resolveSafeStoragePath,
  isValidMinPassword,
  ensureMinLengthPassword
} from '../src/utils/security.js';
import { ApiError } from '../src/middleware/errorHandler.js';
import { signQrPayload, verifyQrPayload } from '../src/services/qrService.js';
import { validateAndDecodeUpload } from '../src/services/documentStorageService.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { sendGroundStaffWelcomeEmail, buildGroundStaffWelcomeEmail } from '../src/services/emailService.js';
import {
  buildPartnerPlanSubdoc,
  calculatePlanUpgradeQuote,
  getEffectivePartnerPrivileges
} from '../src/utils/partnerPlans.js';
import {
  mergeAttractiveStarterPromos,
  findAndValidatePromoRule,
  hasUserRedeemedPromo,
  serializeEventPromosForClient
} from '../src/utils/promoHelper.js';
import {
  verifyOrganizerIdentityMatch,
  computeBulkPricing,
  normalizeBulkDelegates
} from '../src/utils/bulkTicketHelper.js';
import { generateOrganizerId } from '../src/models/User.js';
import {
  getEventLifecycle,
  isEventLiveNow,
  hasEventEnded,
  assertEventOpenForRegistration
} from '../src/utils/eventLifecycle.js';
import {
  generateEmailVerificationToken,
  verifyEmailVerificationToken
} from '../src/services/tokenService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('safeEqualStrings compares digests in constant time and rejects invalid/unequal inputs', () => {
  assert.equal(safeEqualStrings('abcdef123456', 'abcdef123456'), true);
  assert.equal(safeEqualStrings('abcdef123456', 'abcdef123457'), false);
  assert.equal(safeEqualStrings('short', 'longer_secret'), false);
  assert.equal(safeEqualStrings('', ''), false);
  assert.equal(safeEqualStrings(null, 'abc'), false);
});

test('escapeRegex and createSafeSearchRegex neutralize ReDoS payloads and bound length', () => {
  const malicious = '(a+)+$^[.*]?\\';
  const rx = createSafeSearchRegex(malicious);
  assert.ok(rx instanceof RegExp);
  assert.equal(rx.test('(a+)+$^[.*]?\\'), true);
  assert.equal(rx.test('aaaaaaaaaaaaaaaaaaaaa!'), false);

  const huge = 'x'.repeat(300);
  assert.equal(escapeRegex(huge, 80).length, 80);
  assert.equal(createSafeSearchRegex('   '), null);
});

test('resolveSafeStoragePath blocks traversal, null bytes, leading slashes, and .meta.json leaks', () => {
  const root = path.resolve(__dirname, '../storage/s3-assets');
  const valid = resolveSafeStoragePath(root, 'event-covers/user123/cover.jpg');
  assert.ok(valid.startsWith(`${root}${path.sep}`));

  for (const bad of ['../../.env', '../encrypted-kyc/secret.enc', '/etc/passwd', 'a/b\0.jpg', 'cover.jpg.meta.json', '..\\..\\package.json']) {
    assert.throws(() => resolveSafeStoragePath(root, bad), /Invalid|traversal/i, `Must block ${bad}`);
  }
});

test('QR payload HMAC signing rejects tampered payloads', () => {
  const payload = signQrPayload({
    ticketCode: 'AETH-12AB-34CD',
    eventId: '65f000000000000000000001',
    attendeeId: '65f000000000000000000002',
    tierName: 'VIP'
  });

  const ok = verifyQrPayload(payload);
  assert.equal(ok?.ticketCode, 'AETH-12AB-34CD');
  assert.equal(ok?.verifiedSignature, true);

  const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  decoded.data = decoded.data.replace('VIP', 'HACKED');
  const tampered = Buffer.from(JSON.stringify(decoded)).toString('base64');
  assert.equal(verifyQrPayload(tampered), null);
});

test('validateAndDecodeUpload enforces 1 MB cap and magic-byte mime checks', () => {
  const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ok = validateAndDecodeUpload({ fileContentBase64: tinyPng, mimeType: 'image/png', fileName: 'logo.png' });
  assert.equal(ok.resolvedMime, 'image/png');

  const fakeExe = Buffer.from('MZfake-binary-executable').toString('base64');
  assert.throws(
    () => validateAndDecodeUpload({ fileContentBase64: fakeExe, mimeType: 'application/x-msdownload', fileName: 'bad.exe' }),
    /Unsupported file format/
  );

  const tooLarge = Buffer.alloc(1024 * 1024 + 50, 0x25).toString('base64');
  assert.throws(
    () => validateAndDecodeUpload({ fileContentBase64: tooLarge, mimeType: 'application/pdf', fileName: 'huge.pdf' }),
    /1 MB maximum/
  );
});

test('errorHandler masks internal 500 error details when NODE_ENV=production', () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const prevConsoleError = console.error;
  console.error = () => {};

  let statusSeen = 0;
  let bodySeen = null;
  const mockRes = {
    status(code) {
      statusSeen = code;
      return this;
    },
    json(payload) {
      bodySeen = payload;
    }
  };

  try {
    errorHandler(new Error('mongodb://internal:secret@cluster/db connection failed'), {}, mockRes, () => {});
    assert.equal(statusSeen, 500);
    assert.equal(bodySeen?.message, 'Internal Server Error');
  } finally {
    console.error = prevConsoleError;
    process.env.NODE_ENV = prevEnv;
  }
});

test('sendGroundStaffWelcomeEmail renders clean template safely escaping HTML inputs', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevLogs = console.log;
  process.env.NODE_ENV = 'test';
  console.log = () => {};
  try {
    const params = {
      to: 'crew@eventra.in',
      name: '<script>alert(1)</script>Crew',
      password: 'EVT-TEST1234',
      employerName: 'Meridian Live',
      employeeCode: 'EMP-9001',
      eventTitle: 'Mumbai Design Gala',
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Counter 2',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      counterNotes: 'Verify photo ID <b>strictly</b>',
      customMessage: 'Welcome onboard'
    };
    const built = buildGroundStaffWelcomeEmail(params);
    assert.ok(built.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;Crew'));
    assert.ok(!built.html.includes('<script>alert(1)</script>'));
    assert.ok(built.html.includes('/auth'));
    assert.ok(built.html.includes('EVT-TEST1234'));
    assert.ok(built.html.includes('EMP-9001'));

    const res = await sendGroundStaffWelcomeEmail(params);
    assert.equal(res.sent, true);
    assert.equal(res.mode, 'local_preview');
  } finally {
    console.log = prevLogs;
    process.env.NODE_ENV = prevEnv;
  }
});

test('partnerPlans enforces privileges and charges only remaining differential amount on upgrade', () => {
  const mockConfig = {
    gstRatePercent: 18,
    ticketPlatformCommissionPercent: 5,
    vendorFacilitationFeePercent: 4,
    organizerPlans: [
      { key: 'starter', name: 'Starter Studio', price: 4999, billingCycle: 'monthly', commissionPercent: 5, maxEvents: 3, maxStaffPerEvent: 4, features: ['Starter'] },
      { key: 'pro', name: 'Pro Operations', price: 14999, billingCycle: 'monthly', commissionPercent: 3, maxEvents: 25, maxStaffPerEvent: 25, features: ['Pro'] },
      { key: 'enterprise', name: 'Enterprise Summit', price: 39999, billingCycle: 'monthly', commissionPercent: 1.5, maxEvents: 999, maxStaffPerEvent: 200, features: ['Ent'] }
    ],
    vendorPlans: [
      { key: 'verified_listing', name: 'Verified Partner', price: 2999, billingCycle: 'quarterly', commissionPercent: 4, maxEvents: 10, maxStaffPerEvent: 2, features: ['Base'] },
      { key: 'featured_partner', name: 'Featured National Partner', price: 9999, billingCycle: 'quarterly', commissionPercent: 2, maxEvents: 100, maxStaffPerEvent: 10, features: ['Featured'] }
    ]
  };

  const pendingOrgUser = {
    role: 'organizer',
    partnerPlan: buildPartnerPlanSubdoc(mockConfig.organizerPlans[0], { status: 'pending_payment', pricePaid: 0 })
  };
  const initialQuote = calculatePlanUpgradeQuote({
    user: pendingOrgUser,
    targetPlan: mockConfig.organizerPlans[0],
    config: mockConfig
  });
  assert.equal(initialQuote.isUpgrade, false);
  assert.equal(initialQuote.creditedAmount, 0);
  assert.equal(initialQuote.remainingSubtotal, 4999);

  const orgUser = {
    role: 'organizer',
    partnerPlan: buildPartnerPlanSubdoc(mockConfig.organizerPlans[0])
  };
  const privs = getEffectivePartnerPrivileges(orgUser, mockConfig);
  assert.equal(privs.planKey, 'starter');
  assert.equal(privs.commissionPercent, 5);
  assert.equal(privs.maxEvents, 3);
  assert.equal(privs.maxStaffPerEvent, 4);

  const quote = calculatePlanUpgradeQuote({
    user: orgUser,
    targetPlan: mockConfig.organizerPlans[1],
    config: mockConfig
  });
  assert.equal(quote.isUpgrade, true);
  assert.equal(quote.creditedAmount, 4999);
  assert.equal(quote.remainingSubtotal, 10000);
  assert.equal(quote.taxAmount, 1800);
  assert.equal(quote.totalPayable, 11800);

  assert.throws(
    () => calculatePlanUpgradeQuote({ user: orgUser, targetPlan: mockConfig.organizerPlans[0], config: mockConfig }),
    /already active/
  );
});

test('minimum 6-character password validator allows letters, numbers, and special characters', () => {
  assert.equal(isValidMinPassword('482910'), true);
  assert.equal(isValidMinPassword('Pass@123!'), true);
  assert.equal(isValidMinPassword('abc#99'), true);
  for (const bad of ['12345', 'a@1b!', 'short', '', null, undefined]) {
    assert.equal(isValidMinPassword(bad), false, `Must reject ${bad}`);
    assert.throws(() => ensureMinLengthPassword(bad, ApiError), /at least 6 characters/);
  }
});

test('promoHelper validates coupon rules, enforces single-use per user, and sanitizes attractive offers', () => {
  const promos = mergeAttractiveStarterPromos([{ code: 'CUSTOM25', discountPercent: 25 }]);
  assert.equal(promos.length, 3);
  assert.equal(promos[0].code, 'CUSTOM25');
  assert.ok(promos.some((p) => p.code === 'INDIA20'));

  const mockEvent = {
    promoCodes: [
      { code: 'INDIA20', discountPercent: 20, maxUses: 10, usedCount: 2, usedBy: ['user_1'], active: true },
      { code: 'PAUSED10', discountPercent: 10, maxUses: 10, usedCount: 0, active: false },
      { code: 'FULL5', discountPercent: 5, maxUses: 1, usedCount: 1, active: true },
      { code: 'OLD5', discountPercent: 5, maxUses: 10, usedCount: 0, expiresAt: new Date(Date.now() - 60000), active: true }
    ]
  };

  const valid = findAndValidatePromoRule(mockEvent, ' india20 ');
  assert.equal(valid.cleanCode, 'INDIA20');
  assert.equal(valid.discountPercent, 20);
  assert.equal(valid.remainingUses, 8);

  assert.throws(() => findAndValidatePromoRule(mockEvent, 'NOPE'), /not valid/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'PAUSED10'), /no longer active/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'FULL5'), /redemption cap/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'OLD5'), /expired/);

  assert.equal(
    hasUserRedeemedPromo({ promo: mockEvent.promoCodes[0], cleanCode: 'INDIA20', userId: 'user_1' }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userTickets: [{ promoCode: 'INDIA20', status: 'confirmed' }]
    }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userPayments: [{ promoCode: 'INDIA20', paymentStatus: 'pending', createdAt: new Date() }]
    }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userTickets: [{ promoCode: 'INDIA20', status: 'cancelled' }],
      userPayments: [{ promoCode: 'INDIA20', paymentStatus: 'failed', createdAt: new Date() }]
    }),
    false
  );

  const clientList = serializeEventPromosForClient(mockEvent.promoCodes, new Set(['INDIA20']));
  assert.equal(clientList[0].alreadyUsed, true);
  assert.equal('usedBy' in clientList[0], false);
  assert.equal(clientList[1].alreadyUsed, false);
});

test('bulkTicketHelper verifies Organizer ID ownership, pricing, UPI cap, and delegate roster normalization', () => {
  const genId = generateOrganizerId();
  assert.match(genId, /^ORG-[A-F0-9]{6}$/);

  const targetOrg = { _id: 'org_1', role: 'organizer', organizerId: 'ORG-EVN101', status: 'active' };
  const verifiedCode = verifyOrganizerIdentityMatch({
    suppliedOrganizerId: 'org-evn101',
    actingUser: { _id: 'org_1', role: 'organizer' },
    targetOrganizer: targetOrg
  });
  assert.equal(verifiedCode, 'ORG-EVN101');

  assert.throws(
    () =>
      verifyOrganizerIdentityMatch({
        suppliedOrganizerId: 'ORG-EVN101',
        actingUser: { _id: 'org_other', role: 'organizer' },
        targetOrganizer: targetOrg
      }),
    /own Organizer ID/
  );
  assert.throws(
    () =>
      verifyOrganizerIdentityMatch({
        suppliedOrganizerId: 'ORG-WRONG',
        actingUser: { _id: 'org_1', role: 'organizer' },
        targetOrganizer: targetOrg
      }),
    /does not match/
  );

  const corpPricing = computeBulkPricing({
    unitPrice: 2500,
    quantity: 50,
    bulkDiscountPercent: 20,
    collectionMode: 'corporate_invoice'
  });
  assert.equal(corpPricing.grossSubtotal, 125000);
  assert.equal(corpPricing.discountAmount, 25000);
  assert.equal(corpPricing.netSubtotal, 100000);

  assert.throws(
    () =>
      computeBulkPricing({
        unitPrice: 3000,
        quantity: 40,
        bulkDiscountPercent: 0,
        collectionMode: 'upi_direct'
      }),
    /NPCI UPI limit/
  );

  const roster = normalizeBulkDelegates({
    quantity: 3,
    delegates: [{ fullName: 'Aarav Mehta', email: 'AARAV@ACME.IN' }],
    groupName: 'Acme India',
    contactPhone: '+91 9820011111'
  });
  assert.equal(roster.length, 3);
  assert.equal(roster[0].fullName, 'Aarav Mehta');
  assert.equal(roster[0].email, 'aarav@acme.in');
  assert.equal(roster[1].fullName, 'Acme India #2');
  assert.equal(roster[2].phone, '+91 9820011111');
});

test('eventLifecycle strictly separates upcoming registration, live-only polls, and ended expiration states', () => {
  const now = Date.now();
  const upcoming = {
    status: 'published',
    startDate: new Date(now + 3600_000),
    endDate: new Date(now + 7200_000)
  };
  const live = {
    status: 'published',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };
  const ended = {
    status: 'live',
    startDate: new Date(now - 7200_000),
    endDate: new Date(now)
  };
  const cancelled = {
    status: 'cancelled',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };
  const draft = {
    status: 'draft',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };

  assert.equal(getEventLifecycle(upcoming, now).canRegister, true);
  assert.equal(isEventLiveNow(upcoming, now), false);
  assert.equal(hasEventEnded(upcoming, now), false);
  assert.doesNotThrow(() => assertEventOpenForRegistration(upcoming, ApiError, now));

  assert.equal(getEventLifecycle(live, now).phase, 'live');
  assert.equal(getEventLifecycle(live, now).canRegister, false);
  assert.equal(isEventLiveNow(live, now), true);
  assert.throws(() => assertEventOpenForRegistration(live, ApiError, now), /already started/);

  assert.equal(getEventLifecycle(ended, now).phase, 'ended');
  assert.equal(hasEventEnded(ended, now), true);
  assert.equal(isEventLiveNow(ended, now), false);
  assert.throws(() => assertEventOpenForRegistration(ended, ApiError, now), /already ended/);

  assert.equal(isEventLiveNow(cancelled, now), false);
  assert.throws(() => assertEventOpenForRegistration(cancelled, ApiError, now), /cancelled/);

  assert.equal(isEventLiveNow(draft, now), false);
  assert.throws(() => assertEventOpenForRegistration(draft, ApiError, now), /draft/);
});

test('registration email verification token enforces exact email and rejects wrong email or tampered token', () => {
  const tok = generateEmailVerificationToken('Riya@Eventra.in', 'organizer');
  const decoded = verifyEmailVerificationToken(tok, 'riya@eventra.in');
  assert.equal(decoded.email, 'riya@eventra.in');
  assert.equal(decoded.type, 'registration_email_verified');

  assert.throws(() => verifyEmailVerificationToken(tok, 'attacker@eventra.in'));
  assert.throws(() => verifyEmailVerificationToken(`${tok}tamper`, 'riya@eventra.in'));
});
