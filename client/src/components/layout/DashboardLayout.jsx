import React from 'react';
import { ChevronRight } from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo.jsx';
import { RoleBadge } from '../ui/GlassUI.jsx';

export function DashboardLayout({
  role,
  title,
  subtitle,
  navItems = [],
  activeTab,
  onTabChange,
  actions,
  children
}) {
  const activeNav = navItems.find((n) => n.id === activeTab);

  return (
    <div className="max-w-[1400px] mx-auto px-3 sm:px-6 py-4 sm:py-6 lg:py-8">
      <div className="flex flex-col lg:flex-row gap-4 sm:gap-6 items-start">
        {/* Clean Editorial Left Sidebar (Desktop) + Sticky Mobile Pill Rail */}
        <aside className="w-full lg:w-64 shrink-0 sticky top-[64px] z-30 lg:top-24 space-y-3">
          <div className="bg-white/95 dark:bg-[#151917]/95 backdrop-blur-md border border-[#E6E2D8] rounded-2xl p-2 sm:p-3 lg:p-4 space-y-0 lg:space-y-4 shadow-xs lg:shadow-none">
            <div className="hidden lg:block px-2 pt-1 pb-3 border-b border-[#EFECE4] space-y-2">
              <BrandLogo size="sm" showTagline={false} />
              {role !== 'attendee' && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <RoleBadge role={role} />
                </div>
              )}
              <p className="text-xs text-[#6B6B73] truncate font-medium">{subtitle}</p>
            </div>

            <nav className="flex lg:flex-col gap-1.5 overflow-x-auto no-scrollbar snap-x py-0.5 lg:py-0">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    className={`snap-start shrink-0 lg:shrink flex items-center justify-between gap-2 px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                        : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#FAF9F6] border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {Icon && <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#065F46]' : 'text-[#71717A]'}`} />}
                      {item.label}
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                          active ? 'bg-[#065F46] text-white' : 'bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <div className="flex-1 min-w-0 w-full space-y-4 sm:space-y-6">
          {/* Top Breadcrumb Header */}
          <div className="bg-white border border-[#E6E2D8] rounded-2xl px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs font-mono text-[#6B6B73]">
                <span>{role === 'attendee' ? 'My Account' : 'Eventra Workspace'}</span>
                {role !== 'attendee' && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    <span className="uppercase">{role?.replace('_', ' ')}</span>
                  </>
                )}
                {activeNav && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-[#065F46] font-semibold truncate">{activeNav.label}</span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-2xl font-bold text-[#18181B] font-display">{title}</h1>
                {role !== 'attendee' && <span className="lg:hidden"><RoleBadge role={role} /></span>}
              </div>
              {subtitle && <p className="lg:hidden text-xs text-[#6B6B73] truncate">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">{actions}</div>}
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}
