import React from 'react';
import { Link } from 'react-router-dom';
import { FileText, Ticket, RotateCcw, CreditCard, ShieldCheck, Building2 } from 'lucide-react';
import { GlassCard, StatusBadge } from '../components/ui/GlassUI.jsx';

export function TermsPage() {
  const sections = [
    {
      icon: Ticket,
      title: '1. In-Person Event Bookings & Entry Rules',
      body: 'All shows listed on Eventra India are in-person venue events. You may reserve up to 4 seats or passes per user account for any single event. Online booking closes automatically when the event starts, and each confirmed guest receives a unique digital QR pass required for gate admission.'
    },
    {
      icon: RotateCcw,
      title: '2. Cancellations & Refunds',
      body: 'If your plans change before the event start time, you can cancel a confirmed booking from your My Passes dashboard. Cancelled seats are released immediately and eligible refunds are initiated back to your original payment method, typically settling within 5 to 7 business days.'
    },
    {
      icon: CreditCard,
      title: '3. Indian Payment Guidelines & Pricing',
      body: 'All ticket and booking prices are shown clearly in Indian Rupees (INR) alongside applicable GST and booking charges before payment. In line with RBI digital payment norms, single UPI and Card checkout transactions are capped at ₹1,00,000; NetBanking is available for higher-value bookings. Event promo codes apply only to the specific event where they were issued.'
    },
    {
      icon: ShieldCheck,
      title: '4. Fair Conduct & Event Safety',
      body: 'Digital QR passes are personal and checked at venue entry gates; duplicate, tampered, or already checked-in passes cannot be admitted twice. Attendees agree to follow the host venue safety guidelines, seating assignments, and local municipal regulations during live events.'
    },
    {
      icon: FileText,
      title: '5. Event Organiser Responsibilities',
      body: 'Event Organisers are responsible for accurate venue details, pricing, schedules, and honouring valid passes once an event is published. Published events are locked from post-publication changes so attendees receive exactly what they booked.'
    },
    {
      icon: Building2,
      title: '6. Vendor Collaboration & Payout Terms',
      body: 'Approved Vendors join Eventra with ₹0 subscription fees. Proposals on open tenders can only be submitted by Vendors and accepted by Organisers inside the Organiser-defined proposal window. Organisers fund agreed contract values for services rendered, with payouts released after deliverable verification net of applicable platform commission and statutory taxes.'
    }
  ];

  return (
    <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <GlassCard className="p-6 sm:p-8 space-y-3 bg-gradient-to-br from-white to-[#FAF8F4]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge color="amber">Platform Guidelines</StatusBadge>
          <span className="text-xs font-mono text-[#71717A]">Updated: December 2026 • Governed under Indian Law</span>
        </div>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-[#18181B] font-display">
          Terms &amp; Conditions
        </h1>
        <p className="text-sm text-[#71717A] max-w-2xl leading-relaxed">
          Clear guidelines covering pass bookings, cancellations, Indian payment norms, live venue entry, and partner commitments across Eventra India.
        </p>
      </GlassCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {sections.map((sec) => {
          const Icon = sec.icon;
          return (
            <GlassCard key={sec.title} className="p-6 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center text-[#B45309] shrink-0">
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
          Have a question about an upcoming booking, cancellation, or partner agreement?
        </span>
        <div className="flex flex-wrap gap-3 font-semibold">
          <Link to="/privacy-policy" className="text-[#18181B] hover:text-[#065F46]">Privacy Policy</Link>
          <Link to="/contact" className="text-[#065F46] hover:underline">Contact Support &rarr;</Link>
        </div>
      </GlassCard>
    </div>
  );
}
