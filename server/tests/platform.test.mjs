import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { Server as SocketIOServer } from 'socket.io';

import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { ROLES } from '../src/constants/roles.js';
import { User } from '../src/models/User.js';
import { PlatformConfig } from '../src/models/PlatformConfig.js';
import { Event } from '../src/models/Event.js';
import { Poll } from '../src/models/Poll.js';
import { VendorTask } from '../src/models/VendorTask.js';
import { Ticket } from '../src/models/Ticket.js';
import { Payment } from '../src/models/Payment.js';
import { DocumentRecord } from '../src/models/DocumentRecord.js';
import { sweepExpiredEventPolls } from '../src/controllers/interactionController.js';

let server;
let io;
let baseUrl;
let adminAuth;
let orgAuth;
let vendorAuth;
let attendeeAuth;

async function api(pathUrl, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}/api${pathUrl}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json, raw: text };
}

function buildIsolatedTestUri(uri) {
  const url = new URL(uri);
  url.pathname = '/eventra_integration_test';
  return url.toString();
}

before(async () => {
  await mongoose.connect(buildIsolatedTestUri(env.mongoUri), { serverSelectionTimeoutMS: 8000 });
  await mongoose.connection.dropDatabase();

  const { credentials } = env;
  await PlatformConfig.create({ key: 'default', requireKycForPartners: true });

  const [adminUser, orgUser, vendorUser, attendeeUser] = await User.create([
    {
      name: 'Ananya Deshmukh',
      email: credentials.adminEmail,
      password: credentials.adminPassword,
      role: ROLES.SUPER_ADMIN,
      organization: 'Eventra India Pvt. Ltd.'
    },
    {
      name: 'Rohan Kulkarni',
      email: credentials.organizerEmail,
      password: credentials.organizerPassword,
      role: ROLES.ORGANIZER,
      verificationStatus: 'approved',
      organization: 'Meridian Live India',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCM4821K', fileName: 'meridian-pan.pdf', verified: true }
      ]
    },
    {
      name: 'Meera Iyer',
      email: credentials.vendorEmail,
      password: credentials.vendorPassword,
      role: ROLES.VENDOR,
      verificationStatus: 'approved',
      organization: 'RazorCloud India',
      kycDocuments: [
        { docType: 'Business PAN', docNumber: 'AAACR9023L', fileName: 'razorcloud-pan.pdf', verified: true }
      ]
    },
    {
      name: 'Arjun Sharma',
      email: credentials.attendeeEmail,
      password: credentials.attendeePassword,
      role: ROLES.ATTENDEE,
      organization: 'FinStack Bengaluru',
      interests: ['AI', 'Cloud', 'Architecture']
    }
  ]);

  const now = Date.now();
  const liveEv = await Event.create({
    title: 'India AI & Cloud Summit 2026',
    slug: `india-ai-summit-test-${now}`,
    tagline: 'Enterprise AI & Cloud Architecture in Bengaluru',
    description: 'Flagship live AI and Cloud engineering summit hosted at BIEC Bengaluru.',
    category: 'AI & Tech',
    mode: 'hybrid',
    status: 'live',
    featured: true,
    moderationStatus: 'approved',
    organizer: orgUser._id,
    startDate: new Date(now - 3600 * 1000),
    endDate: new Date(now + 4 * 3600 * 1000),
    venue: { name: 'BIEC Hall 1', city: 'Bengaluru', country: 'India', address: 'Tumkur Road, Bengaluru' },
    ticketTiers: [
      { name: 'Delegate Pass', price: 2999, capacity: 200, sold: 0 },
      { name: 'Executive VIP', price: 6999, capacity: 50, sold: 0 }
    ],
    seatMap: {
      enabled: true,
      stageLabel: 'MAIN STAGE',
      layoutType: 'theater',
      sections: [
        { name: 'Executive VIP', tierName: 'Executive VIP', color: 'amber', price: 6999, rowLabels: ['A', 'B'], seatsPerRow: 10 },
        { name: 'Delegate Pass', tierName: 'Delegate Pass', color: 'cyan', price: 2999, rowLabels: ['C', 'D'], seatsPerRow: 10 }
      ],
      bookedSeats: []
    },
    promoCodes: [{ code: 'INDIA20', discountPercent: 20, maxUses: 50, usedCount: 0, active: true }]
  });

  await Event.create({
    title: 'Mumbai Symphonic Upcoming Gala',
    slug: `mumbai-symphonic-test-${now}`,
    tagline: 'Orchestral concert in Mumbai',
    description: 'Upcoming orchestral evening at Jio World Convention Centre.',
    category: 'Music & Culture',
    mode: 'in-person',
    status: 'published',
    featured: true,
    moderationStatus: 'approved',
    organizer: orgUser._id,
    startDate: new Date(now + 5 * 24 * 3600 * 1000),
    endDate: new Date(now + 5 * 24 * 3600 * 1000 + 3 * 3600 * 1000),
    venue: { name: 'Jio World Convention Centre', city: 'Mumbai', country: 'India' },
    ticketTiers: [{ name: 'Silver Circle', price: 2499, capacity: 150, sold: 0 }],
    seatMap: {
      enabled: true,
      stageLabel: 'MAIN CONCERT STAGE',
      layoutType: 'theater',
      sections: [
        { name: 'Silver Circle', tierName: 'Silver Circle', color: 'cyan', price: 2499, rowLabels: ['A', 'B'], seatsPerRow: 10 }
      ],
      bookedSeats: []
    }
  });

  await Poll.create({
    event: liveEv._id,
    createdBy: orgUser._id,
    question: 'Which architecture track next?',
    isActive: true,
    active: true,
    options: [{ text: 'Agentic Systems' }, { text: 'GPU Inference' }]
  });

  const app = createApp();
  server = http.createServer(app);
  io = new SocketIOServer(server, { cors: { origin: '*' } });
  app.set('io', io);
  await sweepExpiredEventPolls(io);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = async (email, password) => {
    assert.ok(email && password, 'Test credentials must be configured in server/.env');
    const res = await api('/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(res.status, 200, `Login failed for ${email}: ${res.raw}`);
    return res.data;
  };
  [adminAuth, orgAuth, vendorAuth, attendeeAuth] = await Promise.all([
    login(adminUser.email, credentials.adminPassword),
    login(orgUser.email, credentials.organizerPassword),
    login(vendorUser.email, credentials.vendorPassword),
    login(attendeeUser.email, credentials.attendeePassword)
  ]);
});

after(async () => {
  io?.close();
  server?.close();
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
});

test('Vendor cannot self-book booths (404) or purchase attendee tickets (403)', async () => {
  const boothRes = await api('/vendors/book-booth', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { eventId: new mongoose.Types.ObjectId().toString() }
  });
  assert.equal(boothRes.status, 404);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  assert.ok(liveEv, 'Seeded live event should exist');

  const buyRes = await api('/payments/create-order', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: {
      eventId: liveEv._id,
      tierId: liveEv.ticketTiers?.[0]?._id,
      quantity: 1,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(buyRes.status, 403);
});

test('Live stage polls isolate by eventId, require login, stay hidden off-air, and auto-close on cancellation/end', async () => {
  const evRes = await api('/events');
  const events = evRes.data.events || [];
  const liveEv = events.find((e) => e.status === 'live');
  const futureEv = events.find((e) => e.status === 'published' && new Date(e.startDate) > new Date());
  assert.ok(liveEv && futureEv);

  // Unauthenticated users cannot access polls
  const guestPolls = await api(`/interactions/polls/event/${liveEv._id}`);
  assert.equal(guestPolls.status, 401);

  const livePolls = await api(`/interactions/polls/event/${liveEv._id}`, { token: attendeeAuth.accessToken });
  assert.equal(livePolls.status, 200);
  assert.equal(livePolls.data.isLiveShow, true);
  assert.ok(livePolls.data.polls.every((p) => String(p.event) === String(liveEv._id)));

  const futurePolls = await api(`/interactions/polls/event/${futureEv._id}`, { token: attendeeAuth.accessToken });
  assert.equal(futurePolls.status, 200);
  assert.equal(futurePolls.data.isLiveShow, false);
  assert.equal(futurePolls.data.polls.length, 0);

  const createOffAir = await api(`/interactions/polls/event/${futureEv._id}`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { question: 'Off-air test?', options: ['A', 'B'] }
  });
  assert.equal(createOffAir.status, 400);

  const suggestOffAir = await api(`/ai/suggest-poll/${futureEv._id}`, {
    method: 'POST',
    token: orgAuth.accessToken
  });
  assert.equal(suggestOffAir.status, 400);

  const registerStartedEv = await api('/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: liveEv._id,
      tierId: liveEv.ticketTiers?.[0]?._id,
      quantity: 1,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(registerStartedEv.status, 400);

  const cancelledEv = await Event.create({
    title: 'Test Cancelled Event',
    description: 'Temp event for poll sweep verification',
    organizer: orgAuth.user._id,
    status: 'cancelled',
    startDate: new Date(Date.now() - 3600 * 1000),
    endDate: new Date(Date.now() + 3600 * 1000),
    category: 'Music & Culture',
    mode: 'in-person'
  });
  const stalePoll = await Poll.create({
    event: cancelledEv._id,
    createdBy: orgAuth.user._id,
    question: 'Should close automatically?',
    isActive: true,
    active: true,
    options: [{ text: 'Yes' }, { text: 'No' }]
  });
  try {
    const checkCancelled = await api(`/interactions/polls/event/${cancelledEv._id}`, { token: attendeeAuth.accessToken });
    assert.equal(checkCancelled.data.isLiveShow, false);
    assert.equal(checkCancelled.data.polls.length, 0);
    const updatedPoll = await Poll.findById(stalePoll._id);
    assert.equal(updatedPoll.isActive, false);
  } finally {
    await Poll.deleteMany({ event: cancelledEv._id });
    await Event.findByIdAndDelete(cancelledEv._id);
  }

  // Ended show hidden on Home (featured=true) yet searchable via search & AI search
  const endedSearchShow = await Event.create({
    title: 'Unique Past Tech Confluence 2025',
    description: 'Ended featured conference for home vs search test',
    organizer: orgAuth.user._id,
    status: 'published',
    featured: true,
    moderationStatus: 'approved',
    startDate: new Date(Date.now() - 48 * 3600 * 1000),
    endDate: new Date(Date.now() - 24 * 3600 * 1000),
    category: 'AI & Tech',
    mode: 'in-person'
  });
  try {
    const homeRes = await api('/events?featured=true');
    assert.equal(homeRes.status, 200);
    assert.ok(!(homeRes.data.events || []).some((e) => String(e._id) === String(endedSearchShow._id)), 'Ended event must not appear on Home featured');

    const searchRes = await api('/events?search=Confluence%202025');
    assert.equal(searchRes.status, 200);
    assert.ok((searchRes.data.events || []).some((e) => String(e._id) === String(endedSearchShow._id)), 'Ended event must still appear in Search');
  } finally {
    await Event.findByIdAndDelete(endedSearchShow._id);
  }
});

test('Gemini AI Copilot and Event Concierge return live AI answers', async () => {
  const statusRes = await api('/ai/status');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.data.mode, 'live');

  const copilotRes = await api('/ai/copilot', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      message: 'Which AI event is in Bengaluru right now?',
      history: [{ role: 'assistant', text: 'Hello! How can I assist you?' }]
    }
  });
  assert.equal(copilotRes.status, 200);
  assert.match(copilotRes.data.engine, /Gemini/i);
  assert.ok(copilotRes.data.reply.length > 20);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  const conciergeRes = await api(`/ai/concierge/${liveEv._id}`, {
    method: 'POST',
    body: { question: 'Where is the venue located?' }
  });
  assert.equal(conciergeRes.status, 200);
  assert.match(conciergeRes.data.engine, /Gemini/i);
  assert.ok(conciergeRes.data.answer.length > 15);
});

test('KYC download enforces owner or Super Admin RBAC and reports AWS S3 config status', async () => {
  const storageRes = await api('/auth/storage-status', { token: adminAuth.accessToken });
  assert.equal(storageRes.status, 200);
  assert.equal(storageRes.data.storage.configured, true);
  assert.equal(storageRes.data.storage.bucket, 'eventra-docs');

  const orgId = orgAuth.user._id;
  const ownerDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: orgAuth.accessToken });
  assert.equal(ownerDl.status, 200);
  assert.ok(ownerDl.raw.includes('Meridian'));

  const adminDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: adminAuth.accessToken });
  assert.equal(adminDl.status, 200);

  const attendeeDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: attendeeAuth.accessToken });
  assert.equal(attendeeDl.status, 403);

  const vendorDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: vendorAuth.accessToken });
  assert.equal(vendorDl.status, 403);
});

test('Razorpay settlement works end-to-end and legacy fake payout bypasses are disabled', async () => {
  const bypassRes = await api('/admin/treasury/release', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { organizerId: orgAuth.user._id }
  });
  assert.equal(bypassRes.status, 400);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');

  const task = await VendorTask.create({
    event: liveEv._id,
    vendor: vendorAuth.user._id,
    organizer: orgAuth.user._id,
    companyName: 'RazorCloud India',
    contractType: 'service_payout',
    boothCode: 'WO-TEST-01',
    deliverableTitle: 'Test Audio Calibration',
    sponsorshipValue: 15000,
    gstAmount: 2700,
    netPayableAmount: 17700,
    paymentStatus: 'invoice_sent'
  });

  let createdPaymentId;
  try {
    const orderRes = await api('/payments/create-order', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { vendorPayoutTaskId: task._id.toString(), paymentMethod: 'razorpay' }
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.mode, 'razorpay_live');
    createdPaymentId = orderRes.data.paymentId;

    const rzpPayId = 'pay_e2e_testwork99';
    const verifyRes = await api('/payments/verify', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: {
        paymentId: createdPaymentId,
        razorpay_order_id: orderRes.data.orderId,
        razorpay_payment_id: rzpPayId,
        razorpay_signature: crypto
          .createHmac('sha256', env.razorpayKeySecret)
          .update(`${orderRes.data.orderId}|${rzpPayId}`)
          .digest('hex'),
        paymentMethod: 'razorpay'
      }
    });
    assert.equal(verifyRes.status, 200);
    const updatedTask = await VendorTask.findById(task._id);
    assert.equal(updatedTask.paymentStatus, 'settled');
  } finally {
    if (createdPaymentId) await Payment.findByIdAndDelete(createdPaymentId);
    await VendorTask.findByIdAndDelete(task._id);
  }
});

test('Seat limit enforces max 4 seats per user per event', async () => {
  const evRes = await api('/events');
  const seatEv = (evRes.data.events || []).find((e) => e.seatMap?.enabled && new Date(e.startDate) > new Date());
  assert.ok(seatEv);

  const booked = new Set(seatEv.seatMap.bookedSeats || []);
  const freeSeats = [];
  for (const sec of seatEv.seatMap.sections || []) {
    for (const r of sec.rowLabels || []) {
      for (let c = 1; c <= (sec.seatsPerRow || 10); c += 1) {
        const s = `${r}${c}`;
        if (!booked.has(s)) freeSeats.push(s);
        if (freeSeats.length >= 5) break;
      }
      if (freeSeats.length >= 5) break;
    }
    if (freeSeats.length >= 5) break;
  }
  assert.ok(freeSeats.length >= 5, 'Need at least 5 free seats for limit test');

  const overLimit = await api('/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: seatEv._id,
      selectedSeats: freeSeats.slice(0, 5),
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(overLimit.status, 400);
});

test('Concurrent seat booking race condition permits exactly one winner (201) and rejects conflict (409)', async () => {
  const evRes = await api('/events');
  const seatEv = (evRes.data.events || []).find((e) => e.seatMap?.enabled && new Date(e.startDate) > new Date());
  assert.ok(seatEv);

  const booked = new Set(seatEv.seatMap.bookedSeats || []);
  let targetSeat = null;
  for (const sec of seatEv.seatMap.sections || []) {
    for (const r of sec.rowLabels || []) {
      for (let c = 1; c <= (sec.seatsPerRow || 10); c += 1) {
        const s = `${r}${c}`;
        if (!booked.has(s)) {
          targetSeat = s;
          break;
        }
      }
      if (targetSeat) break;
    }
    if (targetSeat) break;
  }
  assert.ok(targetSeat, 'Need 1 open seat for race test');

  const [r1, r2] = await Promise.all([
    api('/payments/create-order', {
      method: 'POST',
      token: attendeeAuth.accessToken,
      body: { eventId: seatEv._id, selectedSeats: [targetSeat], paymentMethod: 'razorpay' }
    }),
    api('/payments/create-order', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { eventId: seatEv._id, selectedSeats: [targetSeat], paymentMethod: 'razorpay' }
    })
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], `Expected one 201 and one 409 on concurrent seat lock, got ${statuses}`);

  const winner = r1.status === 201 ? r1 : r2;
  await api(`/payments/${winner.data.paymentId}/fail`, {
    method: 'POST',
    token: r1.status === 201 ? attendeeAuth.accessToken : orgAuth.accessToken,
    body: { reason: 'Race test cleanup' }
  });
  await Payment.findByIdAndDelete(winner.data.paymentId);
});

test('Upload API rejects >1MB files and disallowed MIME types while accepting valid <=1MB PNG', async () => {
  const badMime = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'script.txt',
      mimeType: 'text/plain',
      fileContentBase64: Buffer.from('NOT_AN_IMAGE').toString('base64')
    }
  });
  assert.equal(badMime.status, 400);

  const oversized = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'huge.png',
      mimeType: 'image/png',
      fileContentBase64: Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(1024 * 1024 + 128, 0x41)
      ]).toString('base64')
    }
  });
  assert.equal(oversized.status, 400);

  // Valid 1x1 PNG (< 1 MB)
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1oAAAAASUVORK5CYII=';
  const okPng = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'cover.png',
      mimeType: 'image/png',
      fileContentBase64: `data:image/png;base64,${tinyPngB64}`
    }
  });
  assert.equal(okPng.status, 201);
  assert.ok(okPng.data.asset.url.startsWith('/api/auth/media/'));
  assert.ok(okPng.data.document?._id, 'DocumentRecord should be persisted in MongoDB');
  assert.ok(okPng.data.document?.s3Url, 'MongoDB DocumentRecord should store s3Url link');
  assert.ok(okPng.data.document?.downloadUrl?.startsWith('/api/auth/documents/'), 'MongoDB DocumentRecord should store downloadUrl');

  const docsListRes = await api('/auth/documents', { token: orgAuth.accessToken });
  assert.equal(docsListRes.status, 200);
  assert.ok((docsListRes.data.documents || []).some((d) => String(d._id) === String(okPng.data.document._id)));

  const dlRes = await fetch(`${baseUrl}${okPng.data.document.downloadUrl}`, {
    headers: { Authorization: `Bearer ${orgAuth.accessToken}` }
  });
  assert.equal(dlRes.status, 200);
  assert.ok((dlRes.headers.get('content-disposition') || '').includes('attachment'));

  const fetchBack = await fetch(`${baseUrl}${okPng.data.asset.url}`);
  assert.equal(fetchBack.status, 200);
  await DocumentRecord.findByIdAndDelete(okPng.data.document._id);
  if (okPng.data.asset.storageProvider === 'local_encrypted_vault' && okPng.data.asset.s3Key) {
    const f = path.resolve(process.cwd(), 'storage', 's3-assets', okPng.data.asset.s3Key);
    await fs.unlink(f).catch(() => {});
    await fs.unlink(`${f}.meta.json`).catch(() => {});
  }
});

test('Multi-vendor competitive RFP proposal and contract award workflow', async () => {
  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  const createRes = await api('/vendors/rfps', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: liveEv._id,
      deliverableTitle: 'Competitive Test Lighting Rig',
      shopCategory: 'Stage & AV Production',
      budgetEstimate: 75000
    }
  });
  assert.equal(createRes.status, 201);
  const rfpId = createRes.data.rfp._id;

  try {
    const bidRes = await api(`/vendors/rfps/${rfpId}/bid`, {
      method: 'POST',
      token: vendorAuth.accessToken,
      body: { bidAmount: 68000, proposedDays: 5, proposalNotes: 'DMX line array & backup generator' }
    });
    assert.equal(bidRes.status, 200);
    assert.equal(bidRes.data.rfp.proposals.length, 1);

    const proposalId = bidRes.data.rfp.proposals[0]._id;
    const awardRes = await api(`/vendors/rfps/${rfpId}/award`, {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { proposalId }
    });
    assert.equal(awardRes.status, 200);
    assert.equal(awardRes.data.rfp.escrowAmount, 68000);
  } finally {
    await VendorTask.findByIdAndDelete(rfpId);
  }
});

test('Forgot password OTP flow resets password cleanly and restores original credentials', async () => {
  const { attendeeEmail, attendeePassword } = env.credentials;
  const forgotRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: attendeeEmail }
  });
  assert.equal(forgotRes.status, 200);
  let otp = forgotRes.data.devPreviewOtp;
  if (!otp) {
    assert.equal(forgotRes.data.emailMode, 'smtp_live');
    otp = '654321';
    await User.updateOne(
      { email: attendeeEmail },
      {
        resetPasswordOtpHash: crypto.createHash('sha256').update(otp).digest('hex'),
        resetPasswordOtpExpires: new Date(Date.now() + 15 * 60 * 1000)
      }
    );
  }

  const verifyOtpRes = await api('/auth/verify-reset-otp', {
    method: 'POST',
    body: { email: attendeeEmail, otp }
  });
  assert.equal(verifyOtpRes.status, 200);
  assert.equal(verifyOtpRes.data.verified, true);

  // Reusing the existing password must be rejected
  const reuseRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: attendeeEmail, otp, newPassword: attendeePassword }
  });
  assert.equal(reuseRes.status, 400);

  const tempPass = '482910';
  const resetRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: attendeeEmail, otp, newPassword: tempPass }
  });
  assert.equal(resetRes.status, 200);

  // Old password MUST fail to authenticate immediately after update
  const oldLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: attendeeEmail, password: attendeePassword }
  });
  assert.equal(oldLogin.status, 401);

  const loginNew = await api('/auth/login', {
    method: 'POST',
    body: { email: attendeeEmail, password: tempPass }
  });
  assert.equal(loginNew.status, 200);

  // Restore original password so other test runs remain deterministic
  const uDoc = await User.findOne({ email: attendeeEmail }).select('+password');
  uDoc.password = attendeePassword;
  await uDoc.save();
});

test('Promo validation, waitlist notification, and signed Razorpay webhook capture work end-to-end', async () => {
  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  assert.ok(liveEv);

  // 1. Add and validate promo code
  const testCode = 'FREEFIT15';
  const addPromo = await api(`/events/${liveEv._id}/promos`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { code: testCode, discountPercent: 15, maxUses: 5, active: true }
  });
  assert.equal(addPromo.status, 201);

  const checkPromo = await api(`/events/${liveEv._id}/promo-validate`, {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { code: testCode }
  });
  assert.equal(checkPromo.status, 200);
  assert.equal(checkPromo.data.promo.discountPercent, 15);

  // 2. Join waitlist & confirm
  const waitRes = await api(`/events/${liveEv._id}/waitlist`, {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { tierName: liveEv.ticketTiers[0].name, seatsRequested: 1 }
  });
  assert.ok([200, 201].includes(waitRes.status));

  // 3. Reject unsigned/invalid webhook (401)
  const badWebhook = await api('/payments/webhook', {
    method: 'POST',
    body: { event: 'payment.captured' }
  });
  assert.equal(badWebhook.status, 401);

  // 4. Create order and capture via valid HMAC-SHA256 Razorpay webhook
  const tier = liveEv.ticketTiers[0];
  const orderRes = await api('/payments/create-order', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { eventId: liveEv._id, tierId: tier._id, quantity: 1, promoCode: testCode }
  });
  assert.equal(orderRes.status, 201);

  const webhookBody = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_webhook_test_001',
          order_id: orderRes.data.orderId,
          method: 'upi'
        }
      }
    }
  });
  const sig = crypto
    .createHmac('sha256', env.razorpayWebhookSecret || env.razorpayKeySecret)
    .update(webhookBody)
    .digest('hex');

  const okWebhookRes = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig },
    body: webhookBody
  });
  assert.equal(okWebhookRes.status, 200);
  const webhookJson = await okWebhookRes.json();
  assert.equal(webhookJson.handled, 'payment.captured');

  const updatedPay = await Payment.findById(orderRes.data.paymentId);
  assert.equal(updatedPay.paymentStatus, 'succeeded');
  assert.ok(updatedPay.ticket, 'Webhook should issue ticket automatically');

  // Cleanup test artifacts
  if (updatedPay?.ticket) {
    await api(`/tickets/${updatedPay.ticket}/cancel`, {
      method: 'POST',
      token: adminAuth.accessToken,
      body: { reason: 'Automated webhook test cleanup' }
    });
    await Ticket.findByIdAndDelete(updatedPay.ticket);
  }
  await Payment.findByIdAndDelete(orderRes.data.paymentId);
  await Event.updateOne(
    { _id: liveEv._id },
    {
      $pull: {
        promoCodes: { code: testCode },
        waitlist: { email: env.credentials.attendeeEmail }
      }
    }
  );
});

test('Partner forgot password and KYC document update lock access until Super Admin re-verifies', async () => {
  const { vendorEmail, vendorPassword } = env.credentials;

  // 1. Partner password reset OTP verification
  const fRes = await api('/auth/forgot-password', { method: 'POST', body: { email: vendorEmail } });
  assert.equal(fRes.status, 200);
  let partnerOtp = fRes.data.devPreviewOtp;
  if (!partnerOtp) {
    assert.equal(fRes.data.emailMode, 'smtp_live');
    partnerOtp = '778899';
    await User.updateOne(
      { email: vendorEmail },
      {
        resetPasswordOtpHash: crypto.createHash('sha256').update(partnerOtp).digest('hex'),
        resetPasswordOtpExpires: new Date(Date.now() + 15 * 60 * 1000)
      }
    );
  }
  const rRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: vendorEmail, otp: partnerOtp, newPassword: '739204' }
  });
  assert.equal(rRes.status, 200);

  const reLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: vendorEmail, password: '739204' }
  });
  assert.equal(reLogin.status, 200);

  // Restore original vendor password
  const vDoc = await User.findOne({ email: vendorEmail }).select('+password');
  vDoc.password = vendorPassword;
  await vDoc.save();

  // 2. Unprompted KYC upload by approved partner is rejected until Super Admin requests update (403)
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  ).toString('base64');

  const unrequestedUpload = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: reLogin.data.accessToken,
    body: {
      kycDocuments: [
        {
          docType: 'Trade / FSSAI / Shop Act License',
          docNumber: 'FSSAI-UNREQ-2026',
          fileName: 'unrequested.png',
          mimeType: 'image/png',
          fileContentBase64: tinyPng
        }
      ]
    }
  });
  assert.equal(unrequestedUpload.status, 403);

  // 3. Super Admin requests a single document re-upload (portal remains active)
  const reqKycRes = await api(`/admin/users/${reLogin.data.user._id}/request-kyc-update`, {
    method: 'POST',
    token: adminAuth.accessToken,
    body: {
      requestedDocs: ['Trade / FSSAI / Shop Act License'],
      reason: 'Renewed license certificate requested'
    }
  });
  assert.equal(reqKycRes.status, 200);
  assert.equal(reqKycRes.data.user.kycUpdateRequest?.requested, true);
  assert.equal(reqKycRes.data.user.verificationStatus, 'approved');

  // 4. Partner uploads requested doc -> portal stays unblocked (approved, NOT pending_review)
  const updateKycRes = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: reLogin.data.accessToken,
    body: {
      kycDocuments: [
        {
          docType: 'Trade / FSSAI / Shop Act License',
          docNumber: 'FSSAI-UPD-2026',
          fileName: 'updated-trade-license.png',
          mimeType: 'image/png',
          fileContentBase64: tinyPng
        }
      ]
    }
  });
  assert.equal(updateKycRes.status, 200);
  assert.equal(updateKycRes.data.portalBlocked, false);
  assert.equal(updateKycRes.data.user.verificationStatus, 'approved');

  // 5. Partner commercial RFP operations remain completely active (200) while awaiting Admin doc sign-off
  const activeOpsRes = await api('/vendors/rfps', {
    token: reLogin.data.accessToken
  });
  assert.equal(activeOpsRes.status, 200);

  // 6. Super Admin marks updated doc approved cleanly
  const approveRes = await api(`/admin/users/${reLogin.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Updated license verified' }
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.user.verificationStatus, 'approved');
});

test('Event creation enforces valid date/time and auto-removes expired shows from current & show pages', async () => {
  // Missing or inverted close date/time must be rejected (400)
  const badPast = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Invalid Past Event',
      description: 'Should be rejected because close time is in the past',
      startDate: new Date(Date.now() - 7200 * 1000).toISOString(),
      endDate: new Date(Date.now() - 3600 * 1000).toISOString()
    }
  });
  assert.equal(badPast.status, 400);

  const badInverted = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Inverted Dates Event',
      description: 'Close date is before start date',
      startDate: new Date(Date.now() + 7200 * 1000).toISOString(),
      endDate: new Date(Date.now() + 3600 * 1000).toISOString()
    }
  });
  assert.equal(badInverted.status, 400);

  // Create a valid active show expiring in 2 hours, verify it shows in current & shows listings, then advance close time past now
  const validRes = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Auto Expiry Verification Show',
      description: 'Tests close time removal from current events and show listings',
      category: 'Music & Culture',
      mode: 'in-person',
      startDate: new Date(Date.now() + 60 * 1000).toISOString(),
      endDate: new Date(Date.now() + 7200 * 1000).toISOString(),
      venue: { name: 'NCPA Stage', city: 'Mumbai', country: 'India' }
    }
  });
  assert.equal(validRes.status, 201);
  const createdId = validRes.data.event._id;

  try {
    const beforeExpire = await api('/events');
    assert.ok((beforeExpire.data.events || []).some((e) => String(e._id) === String(createdId)));

    // Simulate closing time passing
    await Event.updateOne(
      { _id: createdId },
      { $set: { startDate: new Date(Date.now() - 7200 * 1000), endDate: new Date(Date.now() - 1000) } }
    );

    const afterExpire = await api('/events');
    assert.ok(!(afterExpire.data.events || []).some((e) => String(e._id) === String(createdId)), 'Expired event must be removed from current/show listings');

    const dbEv = await Event.findById(createdId);
    assert.equal(dbEv.status, 'completed', 'Expired event status should auto-transition to completed');
  } finally {
    await Event.findByIdAndDelete(createdId);
  }
});

test('Ground staff accounts are restricted to Organizer/Super Admin, dispatch onboarding email, and support manual counter pass issuance', async () => {
  const liveEvent = await Event.findOne({ title: 'India AI & Cloud Summit 2026' });
  assert.ok(liveEvent, 'Live test event must exist');

  // 1. Vendor and Attendee accounts must be blocked from assigning/creating ground staff (403)
  const vendorAttempt = await api('/staff/assign', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: {
      eventId: liveEvent._id,
      name: 'Unauthorized Vendor Staff',
      email: 'unauth.vendor.staff@eventra.in',
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Box Office Counter 9'
    }
  });
  assert.equal(vendorAttempt.status, 403);

  const attendeeAttempt = await api('/staff/assign', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: liveEvent._id,
      name: 'Unauthorized Attendee Staff',
      email: 'unauth.attendee.staff@eventra.in',
      staffRole: 'Gate Scanner',
      assignedGate: 'Main Entry'
    }
  });
  assert.equal(attendeeAttempt.status, 403);

  // 2. Organizer creates a Ground Staff member with Box Office / Manual Counter duties
  const staffEmail = `counter.staff.${Date.now()}@eventra.in`;
  const staffPassword = '582914';
  const orgAssign = await api('/staff/assign', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: liveEvent._id,
      name: 'Vikramaditya Nair',
      email: staffEmail,
      phone: '+91 98200 11223',
      password: staffPassword,
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Box Office Counter 1',
      shiftStart: '08:30 AM',
      shiftEnd: '06:30 PM',
      counterNotes: 'Verify photo ID for walk-in delegates before admitting.'
    }
  });
  assert.equal(orgAssign.status, 201);
  assert.equal(orgAssign.data.emailSent, true);
  assert.equal(orgAssign.data.assignment.staffRole, 'Box Office / Manual Counter');
  assert.equal(orgAssign.data.assignment.counterNotes, 'Verify photo ID for walk-in delegates before admitting.');

  // 2b. Organizer mails fresh credentials & login link afterward from the roster
  const vendorMailAttempt = await api(`/staff/${orgAssign.data.assignment._id}/send-credentials`, {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { resetPassword: true }
  });
  assert.equal(vendorMailAttempt.status, 403);

  const rotatedStaffPassword = '649201';
  const mailCredsRes = await api(`/staff/${orgAssign.data.assignment._id}/send-credentials`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      resetPassword: true,
      temporaryPassword: rotatedStaffPassword,
      customMessage: 'Report at Box Office Counter 1 at 08:15 AM.'
    }
  });
  assert.equal(mailCredsRes.status, 200);
  assert.equal(mailCredsRes.data.emailDelivery?.sent, true);
  assert.ok(mailCredsRes.data.assignment?.lastCredentialsEmailedAt);

  // Old password should no longer authenticate; newly emailed password works
  const staleStaffLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: staffEmail, password: staffPassword }
  });
  assert.equal(staleStaffLogin.status, 401);

  // 3. Super Admin can also create a Ground Staff account directly
  const adminStaffEmail = `admin.staff.${Date.now()}@eventra.in`;
  const adminCreateStaff = await api('/admin/users', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: {
      name: 'Neha Kulkarni',
      email: adminStaffEmail,
      password: '910482',
      role: 'staff',
      organization: 'Eventra Gate Ops',
      eventId: liveEvent._id,
      staffRole: 'Registration Desk',
      assignedGate: 'Desk B',
      counterNotes: 'VIP badge desk coverage'
    }
  });
  assert.equal(adminCreateStaff.status, 201);
  assert.equal(adminCreateStaff.data.user.role, 'staff');

  // 4. Ground staff logs in with newly emailed credentials and issues a manual counter walk-in pass + looks up tickets
  const staffLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: staffEmail, password: rotatedStaffPassword }
  });
  assert.equal(staffLogin.status, 200);
  assert.equal(staffLogin.data.user.role, 'staff');

  const staffToken = staffLogin.data.accessToken;
  const myAssignments = await api('/staff/my-assignments', { token: staffToken });
  assert.equal(myAssignments.status, 200);
  assert.ok(myAssignments.data.assignments.some((a) => a.assignedGate === 'Box Office Counter 1'));

  const tierId = liveEvent.ticketTiers[0]._id;
  const issueRes = await api('/staff/counter-issue', {
    method: 'POST',
    token: staffToken,
    body: {
      eventId: liveEvent._id,
      tierId,
      fullName: 'Walk-in Guest Rao',
      phone: '+91 98111 44556',
      email: 'walkin.guest@example.in',
      quantity: 1,
      collectionMode: 'cash_at_counter',
      admitNow: true,
      counterNotes: 'Walk-in delegate verified at Box Office Counter 1'
    }
  });
  assert.equal(issueRes.status, 201);
  assert.equal(issueRes.data.ticket.status, 'checked_in');
  assert.ok(issueRes.data.ticket.ticketCode);
  assert.ok(issueRes.data.ticket.qrDataUrl);
  assert.equal(issueRes.data.payment.taxAmount, 0, 'Manual counter booking must exclude GST');
  assert.equal(issueRes.data.payment.platformFee, 0);
  assert.equal(issueRes.data.payment.platformCommission, 0);
  assert.equal(issueRes.data.payment.collectedInto, 'ORGANIZER_DIRECT_ACCOUNT');
  assert.equal(issueRes.data.payment.settlementStatus, 'direct_to_organizer');
  assert.equal(issueRes.data.payment.organizerNetShare, issueRes.data.payment.totalAmount);
  assert.equal(issueRes.data.billingSummary?.gstExcluded, true);

  const orgTreasuryRes = await api('/payments/organizer/treasury', { token: orgAuth.accessToken });
  assert.equal(orgTreasuryRes.status, 200);
  assert.ok(orgTreasuryRes.data.treasury.directCounterCollected >= issueRes.data.payment.totalAmount);

  const lookupRes = await api(`/staff/counter-lookup?eventId=${liveEvent._id}&q=Walk-in`, {
    token: staffToken
  });
  assert.equal(lookupRes.status, 200);
  assert.ok(lookupRes.data.tickets.some((t) => t.ticketCode === issueRes.data.ticket.ticketCode));
});

test('Security hardening: blocks ReDoS search queries, media path traversal, unauthenticated webhook spoofs, and OTP brute force', async () => {
  // 1. ReDoS payload safely escaped on public and admin search routes
  const redosEvents = await api('/events?search=(a%2B)%2B%24');
  assert.equal(redosEvents.status, 200);

  const redosUsers = await api('/admin/users?search=(a%2B)%2B%24', { token: adminAuth.accessToken });
  assert.equal(redosUsers.status, 200);

  // 2. Path traversal attempt on media route must be blocked
  const traversalRes = await api('/auth/media/..%2F..%2F.env');
  assert.equal(traversalRes.status, 400);

  // 3. Razorpay webhook with missing/invalid HMAC signature must fail closed (401/503)
  const webhookSpoof = await api('/payments/webhook/razorpay', {
    method: 'POST',
    body: { event: 'payment.captured', payload: { payment: { entity: { order_id: 'order_spoof_123' } } } }
  });
  assert.ok([401, 503].includes(webhookSpoof.status), `Expected 401/503 on unsigned webhook, got ${webhookSpoof.status}`);

  // 4. OTP brute-force lockout after 5 invalid attempts
  await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: attendeeAuth.user.email }
  });
  for (let i = 0; i < 4; i += 1) {
    const attempt = await api('/auth/verify-reset-otp', {
      method: 'POST',
      body: { email: attendeeAuth.user.email, otp: '000000' }
    });
    assert.equal(attempt.status, 400);
  }
  const lockedAttempt = await api('/auth/verify-reset-otp', {
    method: 'POST',
    body: { email: attendeeAuth.user.email, otp: '000000' }
  });
  assert.equal(lockedAttempt.status, 429);
});

test('Partner pay-first funnel, post-payment KYC upload, differential upgrade, and Super Admin financial/vendor governance work end-to-end', async () => {
  const pkgOrgEmail = `pkg.org.${Date.now()}@eventra.in`;

  // Partner registration without email OTP verification must fail (400)
  const unverifiedRes = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'organizer',
      name: 'Riya Malhotra',
      email: pkgOrgEmail,
      password: 'StageCraft@2026',
      organization: 'StageCraft India Pvt Ltd',
      planKey: 'starter',
      bankDetails: { bankName: 'HDFC', ifscCode: 'HDFC0000142', accountNumber: '1234567890' }
    }
  });
  assert.equal(unverifiedRes.status, 400);

  // Send & verify registration OTP via email
  const sendOtpRes = await api('/auth/send-registration-otp', {
    method: 'POST',
    body: { email: pkgOrgEmail, name: 'Riya Malhotra', role: 'organizer' }
  });
  assert.equal(sendOtpRes.status, 200);
  assert.ok(sendOtpRes.data.devPreviewOtp, 'OTP should be generated in local test mode');

  const verifyOtpRes = await api('/auth/verify-registration-otp', {
    method: 'POST',
    body: { email: pkgOrgEmail, otp: sendOtpRes.data.devPreviewOtp }
  });
  assert.equal(verifyOtpRes.status, 200);
  assert.ok(verifyOtpRes.data.verificationToken);

  const regRes = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'organizer',
      name: 'Riya Malhotra',
      email: pkgOrgEmail,
      password: 'StageCraft@2026',
      organization: 'StageCraft India Pvt Ltd',
      planKey: 'starter',
      bankDetails: { bankName: 'HDFC', ifscCode: 'HDFC0000142', accountNumber: '1234567890' },
      verificationToken: verifyOtpRes.data.verificationToken
    }
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.requiresSubscriptionPayment, true);
  assert.equal(regRes.data.user.partnerPlan.planKey, 'starter');
  assert.equal(regRes.data.user.partnerPlan.status, 'pending_payment');

  const pkgToken = regRes.data.accessToken;

  // Uploading KYC before paying subscription fee must be blocked (403)
  const kycBeforePay = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: pkgToken,
    body: {
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCS1234D', fileName: 'pan.pdf' },
        { docType: 'GSTIN Registration', docNumber: '27AABCS1234D1Z5', fileName: 'gst.pdf' }
      ]
    }
  });
  assert.equal(kycBeforePay.status, 403);

  // Admin cannot approve partner until subscription fee paid & 2+ KYC docs uploaded
  const prematureApprove = await api(`/admin/users/${regRes.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Attempt before payment' }
  });
  assert.equal(prematureApprove.status, 400);

  // Partner pays initial Starter subscription -> unlocks KYC upload
  const initOrder = await api('/payments/create-order', {
    method: 'POST',
    token: pkgToken,
    body: { planKey: 'starter', paymentMethod: 'razorpay' }
  });
  assert.equal(initOrder.status, 201);
  assert.equal(initOrder.data.amount, 5899);

  const initVerify = await api('/payments/verify', {
    method: 'POST',
    token: pkgToken,
    body: {
      paymentId: initOrder.data.paymentId,
      orderToken: initOrder.data.orderToken,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(initVerify.status, 200);
  assert.equal(initVerify.data.partnerPlan.status, 'active');

  // Now partner uploads 2 KYC documents after subscription payment
  const kycAfterPay = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: pkgToken,
    body: {
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCS1234D', fileName: 'pan.pdf' },
        { docType: 'GSTIN Registration', docNumber: '27AABCS1234D1Z5', fileName: 'gst.pdf' }
      ]
    }
  });
  assert.equal(kycAfterPay.status, 200);

  const approveOrg = await api(`/admin/users/${regRes.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Package payment & KYC verified' }
  });
  assert.equal(approveOrg.status, 200);

  // Post-login differential upgrade from Starter (4999) to Pro (14999) pays remaining 10000 + 18% GST = 11800
  const upgradeOrd = await api('/payments/create-order', {
    method: 'POST',
    token: pkgToken,
    body: { planKey: 'pro', paymentMethod: 'razorpay' }
  });
  assert.equal(upgradeOrd.status, 201);
  assert.equal(upgradeOrd.data.upgradeQuote.isUpgrade, true);
  assert.equal(upgradeOrd.data.upgradeQuote.creditedAmount, 4999);
  assert.equal(upgradeOrd.data.upgradeQuote.remainingSubtotal, 10000);
  assert.equal(upgradeOrd.data.amount, 11800);

  const verifiedUpgrade = await api('/payments/verify', {
    method: 'POST',
    token: pkgToken,
    body: {
      paymentId: upgradeOrd.data.paymentId,
      orderToken: upgradeOrd.data.orderToken,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(verifiedUpgrade.status, 200);
  assert.equal(verifiedUpgrade.data.partnerPlan.planKey, 'pro');
  assert.equal(verifiedUpgrade.data.partnerPlan.maxEvents, 25);
  assert.equal(verifiedUpgrade.data.partnerPlan.commissionPercent, 3);

  // Super Admin financial hub loads unified money flow, subscriptions, and vendor contracts
  const hubRes = await api('/admin/financial-hub', { token: adminAuth.accessToken });
  assert.equal(hubRes.status, 200);
  assert.ok(hubRes.data.moneyFlow.subscriptionRevenue >= 17699);
});
