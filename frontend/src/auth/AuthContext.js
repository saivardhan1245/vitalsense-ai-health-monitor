import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api';

const AuthContext = createContext(null);
const TOKEN_KEY = 'vitalsense.token';

function readStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch (_error) {
    return null;
  }
}

function saveStoredToken(token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch (_error) {
    // The app still works for the current tab if storage is unavailable.
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(readStoredToken);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(() => !readStoredToken());

  useEffect(() => {
    const initialToken = readStoredToken();
    if (!initialToken) {
      setReady(true);
      return undefined;
    }

    let active = true;
    api.auth.me()
      .then((response) => {
        if (active) setUser(response.user || null);
      })
      .catch(() => {
        if (active) {
          saveStoredToken(null);
          setToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });

    return () => { active = false; };
  }, []);

  const acceptSession = useCallback((response) => {
    saveStoredToken(response.token);
    setToken(response.token);
    setUser(response.user || null);
    setReady(true);
    return response.user;
  }, []);

  const login = useCallback(async (credentials) => acceptSession(await api.auth.login(credentials)), [acceptSession]);
  const register = useCallback(async (patient) => acceptSession(await api.auth.register(patient)), [acceptSession]);
  const logout = useCallback(() => {
    saveStoredToken(null);
    setToken(null);
    setUser(null);
    setReady(true);
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => logout();
    window.addEventListener('vitalsense:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('vitalsense:unauthorized', handleUnauthorized);
  }, [logout]);

  const value = useMemo(() => ({
    token,
    user,
    ready,
    login,
    register,
    logout,
    setUser,
  }), [token, user, ready, login, register, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider.');
  return context;
}

export { TOKEN_KEY };
