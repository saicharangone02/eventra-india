import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, getStoredTokens, setStoredTokens, clearStoredTokens } from '../services/api.js';
import { useToast } from './ToastContext.jsx';

const AuthContext = createContext(null);

const PORTAL_LOGIN_ENDPOINTS = {
  user: '/auth/login/user',
  attendee: '/auth/login/user',
  organizer: '/auth/login/organizer',
  vendor: '/auth/login/vendor',
  staff: '/auth/login/staff',
  admin: '/auth/login/admin',
  super_admin: '/auth/login/admin'
};

export function getRoleDashboardPath(role) {
  if (role === 'organizer') return '/organizer/dashboard';
  if (role === 'vendor') return '/vendor/dashboard';
  if (role === 'staff') return '/staff/dashboard';
  if (role === 'super_admin') return '/admin/dashboard';
  return '/dashboard';
}

export function getRoleLoginPath(role) {
  if (role === 'organizer') return '/organizer/login';
  if (role === 'vendor') return '/vendor/login';
  if (role === 'staff') return '/staff-portal/login';
  if (role === 'super_admin') return '/system-control/login';
  return '/auth';
}

export function AuthProvider({ children }) {
  const toastCtx = useToast();
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest('/auth/me');
      setUser(data.user);
      setPermissions(data.permissions || []);
    } catch {
      clearStoredTokens();
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const login = async (email, password, portal = 'user') => {
    const endpoint = PORTAL_LOGIN_ENDPOINTS[portal] || '/auth/login/user';
    const data = await apiRequest(endpoint, {
      method: 'POST',
      body: { email, password }
    });
    setStoredTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setPermissions(data.permissions || []);
    return data.user;
  };

  const register = async (payload) => {
    const data = await apiRequest('/auth/register', {
      method: 'POST',
      body: payload
    });
    setStoredTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setPermissions(data.permissions || []);
    return data.user;
  };

  const partnerRegister = async (payload) => {
    const data = await apiRequest('/auth/partner-register', {
      method: 'POST',
      body: payload
    });
    setStoredTokens(data.accessToken, data.refreshToken);
    setUser(data.user);
    setPermissions(data.permissions || []);
    return data.user;
  };

  const logout = async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: { refreshToken } });
    } catch {
      // Ignore network errors on logout
    }
    clearStoredTokens();
    setUser(null);
    setPermissions([]);
    toastCtx?.toast?.('Signed out successfully.', 'success');
  };

  const updateProfile = async (updates) => {
    const data = await apiRequest('/auth/profile', {
      method: 'PATCH',
      body: updates
    });
    setUser(data.user);
    return data.user;
  };

  const hasPermission = (perm) => permissions.includes(perm);

  return (
    <AuthContext.Provider
      value={{
        user,
        permissions,
        loading,
        isAuthenticated: !!user,
        login,
        register,
        partnerRegister,
        logout,
        updateProfile,
        refreshUser: loadMe,
        hasPermission
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
