import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../auth/AuthContext';

const DEFAULT_REALTIME = {
  socketStatus: 'offline',
  unreadCount: 0,
  setUnreadCount: () => {},
  toasts: [],
  dismissToast: () => {},
  lastAlert: null,
};
const RealtimeContext = createContext(DEFAULT_REALTIME);

export function RealtimeProvider({ children }) {
  const { token } = useAuth();
  const [socketStatus, setSocketStatus] = useState(token ? 'connecting' : 'offline');
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [lastAlert, setLastAlert] = useState(null);
  const timers = useRef(new Map());

  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  useEffect(() => {
    if (!token) {
      setSocketStatus('offline');
      setUnreadCount(0);
      setToasts([]);
      setLastAlert(null);
      return undefined;
    }

    setSocketStatus('connecting');
    // The browser connects to the app's own origin. The CRA dev proxy forwards
    // this Socket.IO path to the existing authenticated backend gateway.
    const socket = io(window.location.origin, {
      path: '/socket.io',
      auth: { token },
      // Start with HTTP polling so the CRA proxy registers its WebSocket
      // upgrade handler before Socket.IO attempts the transport upgrade.
      transports: ['polling', 'websocket'],
      reconnectionAttempts: 5,
      reconnectionDelay: 1200,
      timeout: 10000,
    });

    socket.on('connect', () => setSocketStatus('connected'));
    socket.on('disconnect', () => setSocketStatus('offline'));
    socket.on('connect_error', () => setSocketStatus('offline'));
    socket.on('health_alert', (alert) => {
      const id = String(alert?._id || `${Date.now()}-${Math.random()}`);
      setLastAlert({ ...alert, _liveId: id });
      setUnreadCount((current) => current + 1);
      setToasts((current) => [{ id, alert }, ...current].slice(0, 3));
      const timer = window.setTimeout(() => dismissToast(id), 6500);
      timers.current.set(id, timer);
    });

    return () => {
      socket.disconnect();
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current.clear();
    };
  }, [token, dismissToast]);

  const value = useMemo(() => ({
    socketStatus,
    unreadCount,
    setUnreadCount,
    toasts,
    dismissToast,
    lastAlert,
  }), [socketStatus, unreadCount, toasts, dismissToast, lastAlert]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
