// const API_BASE = '/api';
// function buildApiUrl(path) {
//   const cleanPath = String(path || '').startsWith('/api/')
//     ? String(path).slice(4) // strips leading '/api'
//     : String(path || '').startsWith('/')
//       ? path
//       : `/${path}`;
//   return `${API_BASE}${cleanPath}`;
// }

// const STORAGE_KEYS = {
//   ACCESS: 'aetheria_access_token',
//   REFRESH: 'aetheria_refresh_token'
// };

// export function getStoredTokens() {
//   return {
//     accessToken: localStorage.getItem(STORAGE_KEYS.ACCESS),
//     refreshToken: localStorage.getItem(STORAGE_KEYS.REFRESH)
//   };
// }

// export function setStoredTokens(accessToken, refreshToken) {
//   if (accessToken) localStorage.setItem(STORAGE_KEYS.ACCESS, accessToken);
//   if (refreshToken) localStorage.setItem(STORAGE_KEYS.REFRESH, refreshToken);
// }

// export function clearStoredTokens() {
//   localStorage.removeItem(STORAGE_KEYS.ACCESS);
//   localStorage.removeItem(STORAGE_KEYS.REFRESH);
// }

// let refreshingPromise = null;

// async function refreshAccessToken() {
//   const { refreshToken } = getStoredTokens();
//   if (!refreshToken) return null;

//   if (!refreshingPromise) {
//     refreshingPromise = fetch(`${API_BASE}/auth/refresh`, {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({ refreshToken })
//     })
//       .then(async (res) => {
//         if (!res.ok) throw new Error('Refresh failed');
//         const data = await res.json();
//         setStoredTokens(data.accessToken, data.refreshToken);
//         return data.accessToken;
//       })
//       .catch(() => {
//         clearStoredTokens();
//         return null;
//       })
//       .finally(() => {
//         refreshingPromise = null;
//       });
//   }
//   return refreshingPromise;
// }

// export async function apiRequest(path, options = {}) {
//   const { method = 'GET', body, headers = {}, retry = true } = options;
//   const { accessToken } = getStoredTokens();

//   const reqHeaders = {
//     'Content-Type': 'application/json',
//     ...headers
//   };
//   if (accessToken) {
//     reqHeaders.Authorization = `Bearer ${accessToken}`;
//   }

//   // const res = await fetch(`${API_BASE}${path}`, {
//   //   method,
//   //   headers: reqHeaders,
//   //   body: body !== undefined ? JSON.stringify(body) : undefined
//   // });
//   const res = await fetch(buildApiUrl(path), {
//     method,
//     headers: reqHeaders,
//     body: body !== undefined ? JSON.stringify(body) : undefined
//   });

//   if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
//     const newToken = await refreshAccessToken();
//     if (newToken) {
//       return apiRequest(path, { ...options, retry: false });
//     }
//   }

//   const data = await res.json().catch(() => ({}));
//   if (!res.ok) {
//     if (res.status >= 500 && !data.message) {
//       throw new Error('Backend API server on port 5050 is offline or restarting. Start npm run dev and retry.');
//     }
//     throw new Error(data.message || `Request failed (${res.status})`);
//   }
//   return data;
// }

// export async function downloadProtectedFile(path, fallbackFilename = 'document.pdf') {
//   const { accessToken } = getStoredTokens();
//   // const res = await fetch(`${API_BASE}${path}`, {
//   //   headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
//   // });
//   const res = await fetch(buildApiUrl(path), {
//     headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
//   });
//   if (!res.ok) {
//     const err = await res.json().catch(() => ({}));
//     throw new Error(err.message || `Download failed (${res.status})`);
//   }
//   const blob = await res.blob();
//   const disp = res.headers.get('Content-Disposition') || '';
//   const match = disp.match(/filename="?([^"]+)"?/i);
//   const finalName = match?.[1] || fallbackFilename;
//   const url = URL.createObjectURL(blob);
//   const a = document.createElement('a');
//   a.href = url;
//   a.download = finalName;
//   a.click();
//   URL.revokeObjectURL(url);
// }


const API_BASE = '/api';

function buildApiUrl(path) {
  const raw = String(path || '').trim();
  if (!raw || raw === '/') return API_BASE;
  if (raw === '/api') return API_BASE;
  const cleanPath = raw.startsWith('/api/')
    ? raw.slice(4)
    : raw.startsWith('/')
      ? raw
      : `/${raw}`;
  return `${API_BASE}${cleanPath}`;
}

const STORAGE_KEYS = {
  ACCESS: 'aetheria_access_token',
  REFRESH: 'aetheria_refresh_token'
};

export function getStoredTokens() {
  return {
    accessToken: localStorage.getItem(STORAGE_KEYS.ACCESS),
    refreshToken: localStorage.getItem(STORAGE_KEYS.REFRESH)
  };
}

export function setStoredTokens(accessToken, refreshToken) {
  if (accessToken) localStorage.setItem(STORAGE_KEYS.ACCESS, accessToken);
  if (refreshToken) localStorage.setItem(STORAGE_KEYS.REFRESH, refreshToken);
}

export function clearStoredTokens() {
  localStorage.removeItem(STORAGE_KEYS.ACCESS);
  localStorage.removeItem(STORAGE_KEYS.REFRESH);
}

let refreshingPromise = null;

async function refreshAccessToken() {
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return null;

  if (!refreshingPromise) {
    refreshingPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken })
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Refresh failed');
        const data = await res.json();
        setStoredTokens(data.accessToken, data.refreshToken);
        return data.accessToken;
      })
      .catch(() => {
        clearStoredTokens();
        return null;
      })
      .finally(() => {
        refreshingPromise = null;
      });
  }
  return refreshingPromise;
}

export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers = {}, retry = true } = options;
  const { accessToken } = getStoredTokens();

  const reqHeaders = {
    'Content-Type': 'application/json',
    ...headers
  };
  if (accessToken) {
    reqHeaders.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(buildApiUrl(path), {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return apiRequest(path, { ...options, retry: false });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status >= 500 && !data.message) {
      throw new Error('Server error while processing your request. Please try again.');
    }
    throw new Error(data.message || `Request failed (${res.status})`);
  }
  return data;
}

export async function downloadProtectedFile(path, fallbackFilename = 'document.pdf', retry = true) {
  const { accessToken } = getStoredTokens();
  const res = await fetch(buildApiUrl(path), {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
  });

  if (res.status === 401 && retry) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return downloadProtectedFile(path, fallbackFilename, false);
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const finalName = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  a.click();
  URL.revokeObjectURL(url);
}