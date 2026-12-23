import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../utils/api';
import { useToast } from '../components/Toast';

// Loads `path` and reloads when it changes. A null path loads nothing.
export function useApi(path) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState(null);
  const latest = useRef(0);

  const refetch = useCallback(async () => {
    const request = ++latest.current;
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await api.get(path);
      if (request === latest.current) setData(result);
    } catch (err) {
      if (request === latest.current) setError(err.message);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    refetch();
    return () => { latest.current++; };
  }, [refetch]);

  return { data, loading, error, refetch };
}

// Runs a button's request: tracks which one is busy and reports the outcome.
export function useAction() {
  const [busy, setBusy] = useState(null);
  const toast = useToast();

  const run = async (key, request, success) => {
    setBusy(key);
    try {
      const result = await request();
      const message = typeof success === 'function' ? success(result) : success;
      if (message) toast(message);
      return result ?? true;
    } catch (err) {
      toast(err.message, 'error');
      return null;
    } finally {
      setBusy(null);
    }
  };

  return { busy, run };
}

export function useAuth() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!api.token) {
      setLoading(false);
      return;
    }
    api.get('/auth/me')
      .then(data => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = async (email, password) => {
    const data = await api.post('/auth/login', { email, password });
    api.setToken(data.token);
    setUser(data.user);
  };

  const logout = () => {
    api.setToken(null);
    setUser(null);
  };

  return { user, loading, login, logout };
}
