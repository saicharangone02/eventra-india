import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Lock, Eye, Ticket, FileCheck2, Mail } from 'lucide-react';
import { GlassCard, StatusBadge } from '../components/ui/GlassUI.jsx';

export function PrivacyPolicyPage() {
  const sections = [
    {
      icon: Ticket,
      title: '1. Information You Share With Us',
      body: 'When you create an account, book event passes, or complete attendee details at checkout, we only collect the information needed to issue your entry pass and support you on event day: your name, email address, phone number, selected seats or pass tier, and optional event preferences (such as meal preference or kit size).'
    },
    {
      icon: Eye,
      title: '2. How Your Details Are Used',
      body: 'Your booking details are used exclusively to generate your QR pass, send important schedule or gate updates from the event organiser you registered with, and handle cancellations or refund requests. We never sell, rent, or trade your personal contact information with third-party advertisers.'
    },
    {
      icon: Lock,
      title: '3. Payment & Financial Safety',
      body: 'Online payments are processed through Razorpay using bank-grade encryption. Eventra does not store your full debit/credit card numbers, CVV, or UPI PINs on our servers. Only your transaction reference ID, payment status, and Tax Invoice receipt details are saved in your account history.'
    },
    {
      icon: FileCheck2,
      title: '4. Partner Documents & Venue Confidentiality',
      body: 'If you register as an Event Organiser or Supplier Vendor, your business KYC documents (such as PAN, GSTIN, trade licenses, and payout bank proofs) are encrypted and accessible only to you and Eventra verification reviewers. Organiser event data, attendee lists, and coupons stay strictly private to each event and organisation.'
    },
    {
      icon: ShieldCheck,
      title: '5. Your Privacy Controls & Retention',
      body: 'You can review and update your profile information anytime from your account settings, download your past receipts, or cancel upcoming bookings before showtime. Verification codes, pass QR records, and billing receipts are kept only as long as needed for ticket validation, refunds, and statutory Indian accounting compliance.'
    },
    {
      icon: Mail,
      title: '6. Questions or Data Requests',
      body: 'If you want a copy of your account information, need a correction, or have any privacy question, please message us directly through our Contact Us page and our India support team will help you promptly.'
    }
  ];

  return (
    <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <GlassCard className="p-6 sm:p-8 space-y-3 bg-gradient-to-br from-white to-[#FAF8F4]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge color="emerald">User Privacy Notice</StatusBadge>
          <span className="text-xs font-mono text-[#71717A]">Effective: December 2026 • Eventra India</span>
        </div>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-[#18181B] font-display">
          Privacy Policy
        </h1>
        <p className="text-sm text-[#71717A] max-w-2xl leading-relaxed">
          Plain, transparent commitments about what information you share on Eventra India, how it helps you attend live events smoothly, and how we keep your personal and payment details safe.
        </p>
      </GlassCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {sections.map((sec) => {
          const Icon = sec.icon;
          return (
            <GlassCard key={sec.title} className="p-6 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#065F46] shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <h2 className="text-base font-bold text-[#18181B] font-display">{sec.title}</h2>
              </div>
              <p className="text-xs sm:text-sm text-[#71717A] leading-relaxed">{sec.body}</p>
            </GlassCard>
          );
        })}
      </div>

      <GlassCard className="p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-[#71717A]">
          Need assistance with your personal information or a booking receipt?
        </span>
        <div className="flex flex-wrap gap-3 font-semibold">
          <Link to="/terms" className="text-[#18181B] hover:text-[#065F46]">Read Terms &amp; Conditions</Link>
          <Link to="/contact" className="text-[#065F46] hover:underline">Contact Support &rarr;</Link>
        </div>
      </GlassCard>
    </div>
  );
}
