import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Sparkles } from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo.jsx';

export function Footer() {
  return (
    <footer className="mt-16 border-t border-[#E6E2D8] bg-white no-print">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 md:grid-cols-4 gap-8 text-sm">
        <div className="md:col-span-2 space-y-3">
          <BrandLogo size="sm" tagline="Live Stages & Venue Experiences" />
          <p className="text-xs text-[#6B6B73] max-w-md leading-relaxed">
            Discover arena concerts, founders conclaves, and flagship summits across India with exact seat selection,
            verified digital QR passes, and real-time showtime engagement.
          </p>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs font-mono uppercase tracking-wider text-[#6B6B73]">Explore</p>
          <ul className="space-y-1.5 text-xs text-[#141413]">
            <li><Link to="/explore" className="hover:text-[#065F46] transition-colors">Upcoming Shows &amp; Summits</Link></li>
            <li><Link to="/guide" className="hover:text-[#065F46] transition-colors">How Eventra Works (Guide)</Link></li>
            <li><Link to="/dashboard" className="hover:text-[#065F46] transition-colors">My Passes &amp; Workspace</Link></li>
            <li><Link to="/auth" className="hover:text-[#065F46] transition-colors">Customer Sign In</Link></li>
            <li>
              <Link to="/partner-program" className="inline-flex items-center gap-1 text-[#065F46] font-semibold hover:underline">
                <Sparkles className="w-3 h-3 text-[#D97706]" /> Partner With Eventra
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs font-mono uppercase tracking-wider text-[#6B6B73]">Support &amp; Policies</p>
          <ul className="space-y-1.5 text-xs text-[#141413]">
            <li><Link to="/contact" className="hover:text-[#065F46] transition-colors">Contact Us</Link></li>
            <li><Link to="/privacy-policy" className="hover:text-[#065F46] transition-colors">Privacy Policy</Link></li>
            <li><Link to="/terms" className="hover:text-[#065F46] transition-colors">Terms &amp; Conditions</Link></li>
          </ul>
          <p className="text-[11px] text-[#6B6B73] flex items-start gap-1.5 leading-relaxed pt-1">
            <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
            Mumbai • Bengaluru • Delhi NCR • Hyderabad
          </p>
        </div>
      </div>

      <div className="border-t border-[#EFECE4] bg-[#FAF8F4]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B6B73]">
          <span>&copy; {new Date().getFullYear()} Eventra India. Curated Live Venues &amp; Ticketing.</span>
        </div>
      </div>
    </footer>
  );
}
