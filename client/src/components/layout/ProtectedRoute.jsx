import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth, getRoleDashboardPath } from '../../context/AuthContext.jsx';

export function ProtectedRoute({ children, allowedRoles, loginPath = '/auth' }) {
  const { user, loading, isAuthenticated } = useAuth();

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="bg-white border border-[#E4E4E7] px-6 py-4 rounded-2xl flex items-center gap-3 shadow-sm">
          <div className="w-5 h-5 rounded-full border-2 border-[#065F46] border-t-transparent animate-spin" />
          <span className="text-sm font-medium text-[#71717A]">Verifying secure session...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to={loginPath} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={getRoleDashboardPath(user.role)} replace />;
  }

  return children;
}
