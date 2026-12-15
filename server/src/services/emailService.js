import nodemailer from 'nodemailer';
import { env, resolveClientBaseUrl } from '../config/env.js';

let cachedSmtpTransporter = null;
let cachedPreviewTransporter = null;

function isSmtpConfigured() {
  if (process.env.NODE_ENV === 'test') return false;
  return Boolean(env.smtp?.host && env.smtp?.user && env.smtp?.pass);
}

function getTransporter() {
  if (isSmtpConfigured()) {
    if (!cachedSmtpTransporter) {
      cachedSmtpTransporter = nodemailer.createTransport({
        host: env.smtp.host,
        port: env.smtp.port,
        secure: env.smtp.secure,
        auth: {
          user: env.smtp.user,
          pass: env.smtp.pass
        }
      });
    }
    return cachedSmtpTransporter;
  }
  if (!cachedPreviewTransporter) {
    cachedPreviewTransporter = nodemailer.createTransport({ jsonTransport: true });
  }
  return cachedPreviewTransporter;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapBrandEmailTemplate({ badge = 'Eventra Notification', heading, bodyHtml, clientBaseUrl = '' }) {
  const safeBadge = escapeHtml(badge);
  const safeHeading = escapeHtml(heading);
  const portalUrl = escapeHtml((clientBaseUrl || resolveClientBaseUrl()).replace(/\/$/, ''));
  return `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  </head>
  <body style="margin:0;padding:32px 16px;background-color:#FAF9F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif;color:#18181B;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #E4E4E7;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="background-color:#065F46;padding:24px 32px;color:#FFFFFF;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#A7F3D0;margin-bottom:6px;">
            ${safeBadge}
          </div>
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">
            Eventra India
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:32px;">
          <h1 style="margin:0 0 16px;font-size:21px;line-height:1.35;font-weight:700;color:#18181B;">${safeHeading}</h1>
          ${bodyHtml}
        </td>
      </tr>
      <tr>
        <td style="padding:18px 32px;background-color:#FAF9F6;border-top:1px solid #E4E4E7;font-size:12px;line-height:1.5;color:#71717A;">
          Sent by Eventra India Operations &bull; <a href="${portalUrl}" style="color:#065F46;text-decoration:none;font-weight:600;">${portalUrl}</a>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function getEmailProviderStatus() {
  return {
    configured: isSmtpConfigured(),
    mode: isSmtpConfigured() ? 'smtp_live' : 'local_preview',
    host: env.smtp?.host || 'not-configured (local preview active)',
    from: env.smtp?.from || 'Eventra India <noreply@eventra.in>'
  };
}

export async function sendEmail({ to, subject, text, html }) {
  if (!to) return { sent: false, reason: 'No recipient specified' };
  const transporter = getTransporter();
  const mailOptions = {
    from: env.smtp.from,
    to,
    subject,
    text,
    html:
      html ||
      wrapBrandEmailTemplate({
        heading: subject,
        bodyHtml: `<p style="font-size:14px;line-height:1.65;color:#141413;">${String(text || '').replace(/\n/g, '<br/>')}</p>`
      })
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    const mode = isSmtpConfigured() ? 'smtp_live' : 'local_preview';
    if (mode === 'local_preview') {
      console.log(`[EMAIL PREVIEW] To: ${to} | Subject: ${subject}`);
    }
    return { sent: true, mode, messageId: info.messageId };
  } catch (err) {
    console.warn(`[EMAIL FALLBACK] Delivery error for ${to}: ${err.message}`);
    return { sent: false, mode: 'error', error: err.message };
  }
}

export async function sendRegistrationOtpEmail({ to, name, otp, accountType = 'Member' }) {
  const subject = 'Eventra — Verify Your Email to Complete Registration';
  const text = `Hi ${name || 'there'},\n\nUse verification code ${otp} to verify your email address and complete your ${accountType} registration on Eventra India. This code expires in 10 minutes.\n\nIf you did not initiate this sign-up, you can ignore this email.\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: 'Email Verification',
    heading: 'Confirm Your Email Address',
    bodyHtml: `
      <p style="font-size:14px;color:#141413;line-height:1.6;">Hi ${name || 'there'},</p>
      <p style="font-size:14px;color:#6B6B73;line-height:1.6;">
        Enter the 6-digit verification code below to confirm your email and activate your Eventra ${accountType} registration.
      </p>
      <div style="margin:22px 0;padding:18px;text-align:center;background:#FAF8F4;border:1px solid #A7F3D0;border-radius:14px;">
        <span style="font-family:'JetBrains Mono',monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#065F46;">${otp}</span>
      </div>
      <p style="font-size:12px;color:#6B6B73;">Valid for 10 minutes. Never share this verification code with anyone.</p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

export async function sendPasswordResetOtpEmail({ to, name, otp }) {
  const subject = 'Eventra — Password Reset Verification Code';
  const text = `Hi ${name || 'Member'},\n\nUse verification code ${otp} to reset your Eventra account password. This code expires in 15 minutes.\n\nIf you did not request a reset, ignore this email.\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: 'Security Verification',
    heading: 'Reset Your Eventra Password',
    bodyHtml: `
      <p style="font-size:14px;color:#141413;line-height:1.6;">Hi ${name || 'Member'},</p>
      <p style="font-size:14px;color:#6B6B73;line-height:1.6;">
        Enter the 6-digit verification code below to confirm your identity and set a new password. Once updated, your previous password will no longer authenticate.
      </p>
      <div style="margin:22px 0;padding:18px;text-align:center;background:#FAF8F4;border:1px solid #A7F3D0;border-radius:14px;">
        <span style="font-family:'JetBrains Mono',monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#065F46;">${otp}</span>
      </div>
      <p style="font-size:12px;color:#6B6B73;">Valid for 15 minutes. Never share this code with anyone.</p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

export async function sendPasswordResetSuccessEmail({ to, name }) {
  const subject = 'Eventra — Your Password Was Updated';
  const text = `Hi ${name || 'Member'},\n\nYour Eventra account password was just updated and previous sessions were signed out. You can now sign in with your new password.\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: 'Account Security Alert',
    heading: 'Password Successfully Updated',
    bodyHtml: `
      <p style="font-size:14px;color:#141413;line-height:1.6;">Hi ${name || 'Member'},</p>
      <p style="font-size:14px;color:#6B6B73;line-height:1.6;">
        Your Eventra account password has been updated in our database and all prior refresh sessions have been revoked. Previous passwords are now disabled.
      </p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

export async function sendTicketConfirmationEmail({
  to,
  name,
  eventTitle,
  venueName,
  startDate,
  ticketCode,
  seats = [],
  tierName,
  totalPaid
}) {
  const dateText = startDate ? new Date(startDate).toLocaleString('en-IN') : 'Upcoming';
  const seatSummary = seats?.length ? seats.join(', ') : tierName;
  const amountFmt = `₹${Number(totalPaid || 0).toLocaleString('en-IN')}`;
  const subject = `Eventra Pass Confirmed — ${eventTitle} (${ticketCode})`;
  const text = `Hi ${name || 'Guest'},\n\nYour booking for "${eventTitle}" is confirmed!\nTicket Code: ${ticketCode}\nSeats / Tier: ${seatSummary}\nVenue: ${venueName || 'Venue TBA'}\nDate: ${dateText}\nAmount Paid: ${amountFmt}\n\nOpen your Ticket Wallet on Eventra to download your QR pass and invoice PDF.\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: 'Digital Pass Issued',
    heading: `You’re Confirmed for ${eventTitle}`,
    bodyHtml: `
      <p style="font-size:14px;color:#141413;">Hi ${name || 'Guest'}, your seats and digital QR pass are ready.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tr><td style="padding:8px 0;color:#6B6B73;border-bottom:1px solid #EFECE4;">Ticket Code</td><td style="padding:8px 0;text-align:right;font-family:monospace;font-weight:700;color:#065F46;border-bottom:1px solid #EFECE4;">${ticketCode}</td></tr>
        <tr><td style="padding:8px 0;color:#6B6B73;border-bottom:1px solid #EFECE4;">Seats / Pass</td><td style="padding:8px 0;text-align:right;font-weight:600;border-bottom:1px solid #EFECE4;">${seatSummary}</td></tr>
        <tr><td style="padding:8px 0;color:#6B6B73;border-bottom:1px solid #EFECE4;">Venue</td><td style="padding:8px 0;text-align:right;border-bottom:1px solid #EFECE4;">${venueName || 'Venue TBA'}</td></tr>
        <tr><td style="padding:8px 0;color:#6B6B73;border-bottom:1px solid #EFECE4;">Schedule</td><td style="padding:8px 0;text-align:right;border-bottom:1px solid #EFECE4;">${dateText}</td></tr>
        <tr><td style="padding:8px 0;color:#6B6B73;">Total Paid</td><td style="padding:8px 0;text-align:right;font-family:monospace;font-weight:700;">${amountFmt}</td></tr>
      </table>
      <p style="font-size:12px;color:#6B6B73;">Open your Eventra Ticket Wallet to view your QR pass or download your invoice PDF.</p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

export async function sendWaitlistAvailableEmail({ to, name, eventTitle, tierName, seatsFreed = 1 }) {
  const subject = `Seats Available Now — ${eventTitle} on Eventra`;
  const text = `Hi ${name || 'Guest'},\n\nGood news! ${seatsFreed} seat(s)/pass(es) just opened up for "${eventTitle}" (${tierName || 'General'}).\n\nBook quickly from the event page before they are reserved again.\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: 'Priority Waitlist Alert',
    heading: `Seats Opened for ${eventTitle}`,
    bodyHtml: `
      <p style="font-size:14px;color:#141413;">Hi ${name || 'Guest'},</p>
      <p style="font-size:14px;color:#6B6B73;line-height:1.6;">
        <strong>${seatsFreed} seat(s)</strong> just became available in <strong>${tierName || 'General'}</strong>. Visit the event page on Eventra to reserve your seats before they fill up.
      </p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

export async function sendKycDecisionEmail({ to, name, organization, decision, reason = '' }) {
  const approved = decision === 'approved';
  const subject = approved
    ? `Eventra Partner Verification Approved — ${organization || name}`
    : `Eventra Verification Update Required — ${organization || name}`;
  const text = approved
    ? `Hi ${name},\n\nCongratulations! Your partner account for "${organization || name}" has been approved. Sign in to your Eventra dashboard to publish events or submit commercial proposals.\n\n— Eventra India`
    : `Hi ${name},\n\nYour partner KYC verification for "${organization || name}" requires attention: ${reason || 'Please review your uploaded documents and resubmit.'}\n\n— Eventra India`;
  const html = wrapBrandEmailTemplate({
    badge: approved ? 'Partner Verified' : 'Action Required',
    heading: approved ? 'Your Partner Workspace Is Live' : 'KYC Review Update Needed',
    bodyHtml: `
      <p style="font-size:14px;color:#141413;">Hi ${name},</p>
      <p style="font-size:14px;color:#6B6B73;line-height:1.6;">
        ${
          approved
            ? `Your compliance verification for <strong>${organization || name}</strong> has been approved by Super Admin. Your commercial dashboard is now unlocked.`
            : `Your KYC verification for <strong>${organization || name}</strong> needs an update: <em>${reason || 'Please review and re-upload your documents.'}</em>`
        }
      </p>
    `
  });
  return sendEmail({ to, subject, text, html });
}

const PERMISSION_LABELS = Object.freeze({
  on_location_booking: 'On-Location Ticket Booking',
  cash_collection: 'Cash Collection',
  cash_confirmation: 'Cash Payment Confirmation',
  qr_verification: 'QR Code Verification',
  attendance_management: 'Attendance Management',
  view_bookings: 'View Assigned Bookings'
});

export function buildGroundStaffWelcomeEmail({
  to,
  name,
  employerName = 'Eventra Operations',
  employeeCode = '',
  eventTitle = 'Assigned Event Desk',
  eventDate = '',
  eventVenue = '',
  staffRole = 'Gate Check-In Officer',
  assignedGate = 'Gate A - Main Entry',
  shiftStart = '08:00',
  shiftEnd = '18:00',
  permissions = [],
  counterNotes = '',
  customMessage = '',
  inviteToken = '',
  isNewAccount = true,
  clientBaseUrl = ''
}) {
  const baseUrl = String(clientBaseUrl || resolveClientBaseUrl()).replace(/\/$/, '');
  const loginUrl = `${baseUrl}/staff-portal/login`;
  const activationUrl = inviteToken ? `${baseUrl}/staff-portal/activate?token=${encodeURIComponent(inviteToken)}` : '';
  const workspaceUrl = `${baseUrl}/staff/dashboard`;
  const hasActivationLink = Boolean(activationUrl);

  const subject = hasActivationLink
    ? `Eventra Ground Staff Invitation — ${eventTitle} (${employeeCode || 'Crew'})`
    : `Eventra Ground Staff Shift Assignment — ${eventTitle}`;

  const safeName = escapeHtml(name || 'Crew Member');
  const safeEmployer = escapeHtml(employerName);
  const safeEmail = escapeHtml(to);
  const safeEmployeeCode = escapeHtml(employeeCode);
  const safeEvent = escapeHtml(eventTitle);
  const safeEventDate = escapeHtml(eventDate);
  const safeEventVenue = escapeHtml(eventVenue);
  const safeRole = escapeHtml(staffRole);
  const safeGate = escapeHtml(assignedGate);
  const safeShift = `${escapeHtml(shiftStart)} – ${escapeHtml(shiftEnd)}`;
  const safeNotes = escapeHtml(counterNotes);
  const safeCustomMsg = escapeHtml(customMessage);
  const safeLoginUrl = escapeHtml(loginUrl);
  const safeActivationUrl = escapeHtml(activationUrl);
  const safeWorkspaceUrl = escapeHtml(workspaceUrl);

  const readablePermissions = (Array.isArray(permissions) ? permissions : [])
    .map((p) => PERMISSION_LABELS[p] || p)
    .filter(Boolean);
  const permissionsText = readablePermissions.length
    ? readablePermissions.join(', ')
    : 'Gate QR Verification, On-Location Booking, Attendance';

  const text = [
    `Hi ${name || 'Crew Member'},`,
    '',
    `${employerName} has invited you to join Ground Staff operations for "${eventTitle}".`,
    customMessage ? `\nMessage from Organiser:\n${customMessage}\n` : '',
    `Login Email: ${to}`,
    hasActivationLink
      ? `Account Activation Link (Create Your Password — valid for 48 hours, single-use):\n${activationUrl}`
      : 'Account Status: Activated (use your existing Ground Staff password)',
    `Dedicated Ground Staff Login URL: ${loginUrl}`,
    `Staff Workspace URL: ${workspaceUrl}`,
    employeeCode ? `Employee ID: ${employeeCode}` : '',
    `Assigned Event: ${eventTitle}${eventDate ? ` (${eventDate})` : ''}${eventVenue ? ` • ${eventVenue}` : ''}`,
    `Duty & Gate/Counter: ${staffRole} — ${assignedGate}`,
    `Shift Timing: ${shiftStart} - ${shiftEnd}`,
    `Assigned Responsibilities: ${permissionsText}`,
    counterNotes ? `Event Brief: ${counterNotes}` : '',
    '',
    hasActivationLink
      ? 'Instructions: Click the secure activation link above to set your own password, then sign in anytime via the Ground Staff Login URL.'
      : 'Instructions: Sign in through the Ground Staff Login URL above with your registered staff email and password.',
    '',
    '— Eventra India Operations'
  ]
    .filter(Boolean)
    .join('\n');

  const html = wrapBrandEmailTemplate({
    badge: isNewAccount ? 'Ground Staff Invitation' : 'Staff Shift & Portal Access',
    heading: hasActivationLink ? 'Activate Your Ground Staff Account' : `Event Duty Assignment: ${eventTitle}`,
    clientBaseUrl: baseUrl,
    bodyHtml: `
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#18181B;">Hi <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#52525B;">
        <strong>${safeEmployer}</strong> invited you to serve as Ground Staff on Eventra India for <strong>${safeEvent}</strong>.
        ${
          hasActivationLink
            ? 'For security, passwords are never sent by email. Use the one-time activation button below to create your own password.'
            : 'Use the dedicated Ground Staff Login portal below to access your assigned event console.'
        }
      </p>

      ${safeCustomMsg ? `
      <div style="margin:0 0 18px;padding:12px 16px;border-radius:10px;background-color:#FFFBEB;border:1px solid #FDE68A;font-size:13px;line-height:1.5;color:#92400E;">
        <strong>Note from Organiser:</strong> ${safeCustomMsg}
      </div>` : ''}

      <div style="margin:0 0 22px;padding:20px;background-color:#FAF9F6;border:1px solid #E4E4E7;border-radius:12px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#065F46;margin-bottom:12px;">
          Ground Staff Access &amp; Security
        </div>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="font-size:13px;border-collapse:collapse;">
          <tr>
            <td style="padding:7px 0;color:#71717A;border-bottom:1px solid #E4E4E7;">Staff Email</td>
            <td style="padding:7px 0;text-align:right;font-family:Consolas,Monaco,monospace;font-weight:700;color:#18181B;border-bottom:1px solid #E4E4E7;">${safeEmail}</td>
          </tr>
          <tr>
            <td style="padding:7px 0;color:#71717A;border-bottom:1px solid #E4E4E7;">Dedicated Login URL</td>
            <td style="padding:7px 0;text-align:right;font-family:Consolas,Monaco,monospace;font-size:12px;border-bottom:1px solid #E4E4E7;">
              <a href="${safeLoginUrl}" style="color:#065F46;font-weight:600;text-decoration:none;">${safeLoginUrl}</a>
            </td>
          </tr>
          <tr>
            <td style="padding:9px 0 0;color:#71717A;">Password Setup</td>
            <td style="padding:9px 0 0;text-align:right;color:#52525B;">
              ${hasActivationLink ? 'Create your own password via link below (48h expiry)' : 'Use your existing Ground Staff password'}
            </td>
          </tr>
        </table>
        <div style="margin-top:18px;text-align:center;">
          ${hasActivationLink ? `
          <a href="${safeActivationUrl}" style="display:inline-block;padding:12px 24px;background-color:#065F46;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:10px;margin-bottom:8px;">
            Activate Account &amp; Set Password &rarr;
          </a>
          <div style="margin-top:8px;font-size:11px;color:#71717A;">
            Already activated? <a href="${safeLoginUrl}" style="color:#065F46;font-weight:600;text-decoration:none;">Sign In at Ground Staff Portal</a>
          </div>` : `
          <a href="${safeLoginUrl}" style="display:inline-block;padding:12px 24px;background-color:#065F46;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:10px;">
            Sign In to Ground Staff Portal &rarr;
          </a>`}
        </div>
      </div>

      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="font-size:13px;border-collapse:collapse;margin-bottom:16px;">
        <tr>
          <td colspan="2" style="padding:0 0 8px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#71717A;">
            Assigned Event &amp; Responsibilities
          </td>
        </tr>
        ${safeEmployeeCode ? `<tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Employee ID</td><td style="padding:7px 0;text-align:right;font-family:Consolas,Monaco,monospace;font-weight:700;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeEmployeeCode}</td></tr>` : ''}
        <tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Event</td><td style="padding:7px 0;text-align:right;font-weight:600;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeEvent}</td></tr>
        ${safeEventDate ? `<tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Date &amp; Time</td><td style="padding:7px 0;text-align:right;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeEventDate}</td></tr>` : ''}
        ${safeEventVenue ? `<tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Venue</td><td style="padding:7px 0;text-align:right;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeEventVenue}</td></tr>` : ''}
        <tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Duty &amp; Gate / Counter</td><td style="padding:7px 0;text-align:right;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeRole} &bull; ${safeGate}</td></tr>
        <tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Shift Timing</td><td style="padding:7px 0;text-align:right;font-family:Consolas,Monaco,monospace;color:#18181B;border-bottom:1px solid #F4F4F5;">${safeShift}</td></tr>
        <tr><td style="padding:7px 0;color:#71717A;border-bottom:1px solid #F4F4F5;">Permissions</td><td style="padding:7px 0;text-align:right;color:#065F46;font-weight:600;border-bottom:1px solid #F4F4F5;">${escapeHtml(permissionsText)}</td></tr>
        <tr><td style="padding:7px 0;color:#71717A;">Staff Workspace</td><td style="padding:7px 0;text-align:right;"><a href="${safeWorkspaceUrl}" style="color:#065F46;font-weight:600;text-decoration:none;">Open Staff Dashboard</a></td></tr>
      </table>

      ${safeNotes ? `
      <div style="padding:12px 14px;border-radius:10px;background-color:#FAF9F6;border:1px solid #E4E4E7;font-size:12px;line-height:1.5;color:#18181B;">
        <strong>Brief &amp; Instructions:</strong> ${safeNotes}
      </div>` : ''}

      <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#71717A;">
        This invitation link is single-use and private to your account. Keep your login URL and password confidential.
      </p>
    `
  });

  return { subject, text, html, loginUrl, activationUrl, workspaceUrl };
}

export async function sendGroundStaffWelcomeEmail(params) {
  const { subject, text, html } = buildGroundStaffWelcomeEmail(params);
  return sendEmail({ to: params.to, subject, text, html });
}
