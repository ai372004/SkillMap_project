import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from '../api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // No token means there is nothing to restore, so the app is ready at once.
  const [ready, setReady] = useState(() => !getToken());
  // Why the saved session could not be checked: no connection, a server that is starting...
  const [error, setError] = useState(null);

  // Who is using the site is known from here on (nobody, when it is null).
  const settle = useCallback((person) => {
    setUser(person);
    setError(null);
    setReady(true);
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    settle(null);
  }, [settle]);

  const checkSession = useCallback(() => {
    const token = getToken();
    const same = () => getToken() === token; // not signed out, nor in as somebody else, in the meantime
    return api('/auth/me')
      .then((d) => same() && settle(d.user))
      .catch((err) => same() && setError(err));
  }, [settle]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (getToken()) checkSession();
  }, [logout, checkSession]);

  const restore = useCallback(() => {
    setError(null);
    return checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (!error) return undefined;
    window.addEventListener('online', restore);
    return () => window.removeEventListener('online', restore);
  }, [error, restore]);

  const login = useCallback(
    async (email, password) => {
      const d = await api('/auth/login', { method: 'POST', body: { email, password } });
      setToken(d.token);
      settle(d.user);
      return d.user;
    },
    [settle]
  );

  const register = useCallback(
    async (form) => {
      const d = await api('/auth/register', { method: 'POST', body: form });
      setToken(d.token);
      settle(d.user);
      return d.user;
    },
    [settle]
  );

  const value = useMemo(
    () => ({ user, ready, error, restore, login, register, logout, setUser }),
    [user, ready, error, restore, login, register, logout]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
