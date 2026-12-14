import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, MapPin, Clock, Send, CheckCircle2, PhoneCall, HelpCircle } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';

export function ContactUsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
    topic: 'Ticket Booking & Refunds',
    reference: '',
    message: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [submittedRef, setSubmittedRef] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest('/auth/contact', {
        method: 'POST',
        body: form
      });
      setSubmittedRef(res.referenceId || 'SENT');
      toast(res.message || 'Your message has been sent to our support desk.', 'success');
      setForm((prev) => ({ ...prev, reference: '', message: '' }));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-7">
      <GlassCard className="p-6 sm:p-8 space-y-3 bg-gradient-to-br from-white to-[#FAF8F4]">
        <StatusBadge color="emerald">Help Desk &amp; Support</StatusBadge>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-[#18181B] font-display">
          Contact Eventra India
        </h1>
        <p className="text-sm text-[#71717A] max-w-2xl leading-relaxed">
          Whether you need help with a booking pass, refund update, event listing, or partner verification, send us a message below and our team will get back to you.
        </p>
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <GlassCard className="lg:col-span-7 p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="text-xl font-bold text-[#18181B] font-display">Send Us a Message</h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Include your booking code or event title if your question is about an upcoming show.
            </p>
          </div>

          {submittedRef && (
            <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Message Logged Successfully — Reference {submittedRef}</p>
                <p className="mt-0.5 text-[#18181B]">
                  Thank you for writing in. Our support desk has recorded your inquiry and typically replies within 1 business day.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Your Full Name *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Aarav Nair"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Email Address *</label>
                <input
                  required
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="you@example.in"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Topic *</label>
                <select
                  value={form.topic}
                  onChange={(e) => setForm({ ...form, topic: e.target.value })}
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                >
                  <option value="Ticket Booking & Refunds">Ticket Booking &amp; Refunds</option>
                  <option value="QR Pass & Gate Entry">QR Pass &amp; Gate Entry</option>
                  <option value="Organiser Support">Organiser Support</option>
                  <option value="Vendor & Payout Support">Vendor &amp; Payout Support</option>
                  <option value="Privacy & Data Request">Privacy &amp; Data Request</option>
                  <option value="General Feedback">General Feedback</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Booking / Event Code (Optional)</label>
                <input
                  value={form.reference}
                  onChange={(e) => setForm({ ...form, reference: e.target.value })}
                  placeholder="e.g. EVT-90412 or Event Name"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1.5">How Can We Help? *</label>
              <textarea
                required
                rows={4}
                minLength={10}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder="Tell us clearly what happened or what you need help with..."
                className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
              />
            </div>

            <NeonButton type="submit" variant="emerald" size="lg" className="w-full sm:w-auto" disabled={submitting}>
              <Send className="w-4 h-4" />
              {submitting ? 'Sending Message...' : 'Send Message'}
            </NeonButton>
          </form>
        </GlassCard>

        <div className="lg:col-span-5 space-y-5">
          <GlassCard className="p-6 space-y-4">
            <h3 className="text-base font-bold text-[#18181B] font-display">Direct Support Channels</h3>
            <div className="space-y-3 text-xs text-[#71717A]">
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-[#065F46] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-[#18181B]">Email Support</p>
                  <p className="font-mono text-[#065F46]">support@eventra.in</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-[#18181B]">Support Hours (IST)</p>
                  <p>Monday – Sunday, 09:00 AM – 09:00 PM IST</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <PhoneCall className="w-4 h-4 text-[#065F46] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-[#18181B]">Venue Day Assistance</p>
                  <p>Available on active show dates via your organiser &amp; gate desk.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-[#18181B]">Operations Hubs</p>
                  <p>Bengaluru • Mumbai • New Delhi NCR • Hyderabad</p>
                </div>
              </div>
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-3">
            <h3 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-[#065F46]" /> Quick Self-Service Links
            </h3>
            <ul className="space-y-2 text-xs font-medium">
              <li>
                <Link to="/dashboard" className="text-[#065F46] hover:underline">
                  View My QR Passes &amp; Refund Tracker &rarr;
                </Link>
              </li>
              <li>
                <Link to="/partner-program" className="text-[#065F46] hover:underline">
                  Host an Event or Join as a Vendor &rarr;
                </Link>
              </li>
              <li>
                <Link to="/privacy-policy" className="text-[#18181B] hover:text-[#065F46]">
                  Privacy Policy &rarr;
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-[#18181B] hover:text-[#065F46]">
                  Terms &amp; Conditions &rarr;
                </Link>
              </li>
            </ul>
          </GlassCard>
        </div>
      </div>
    </div>
  );
}
