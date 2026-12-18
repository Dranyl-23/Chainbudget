/**
 * SocketContext.tsx
 *
 * Provides real-time WebSocket state and event dispatching across the app.
 * Automatically synchronizes with the user's login state.
 */

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { Socket } from 'socket.io-client';
import { getSocket, disconnectSocket } from '../lib/socket';
import { useAuth } from './AuthContext';

type SocketContextType = {
  socket: Socket | null;
  isConnected: boolean;
  on: (event: string, callback: (...args: any[]) => void) => () => void;
  emit: (event: string, ...args: any[]) => void;
};

const SocketContext = createContext<SocketContextType>({
  socket: null,
  isConnected: false,
  on: () => () => {},
  emit: () => {},
});

export function useSocket() {
  return useContext(SocketContext);
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [socketInstance, setSocketInstance] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    let isMounted = true;
    let cleanupFn: (() => void) | null = null;

    if (userId) {
      getSocket()
        .then((s) => {
          if (!isMounted || !s) return;
          setSocketInstance(s);
          setIsConnected(s.connected);

          const onConnect = () => { if (isMounted) setIsConnected(true); };
          const onDisconnect = () => { if (isMounted) setIsConnected(false); };

          s.on('connect', onConnect);
          s.on('disconnect', onDisconnect);

          cleanupFn = () => {
            s.off('connect', onConnect);
            s.off('disconnect', onDisconnect);
          };
        })
        .catch(() => {
          if (isMounted) setIsConnected(false);
        });
    } else {
      disconnectSocket();
      setSocketInstance(null);
      setIsConnected(false);
    }

    return () => {
      isMounted = false;
      cleanupFn?.();
    };
  }, [userId]);

  /**
   * Helper to subscribe to socket events with automatic cleanup (guards async unmount race)
   */
  const on = useCallback((event: string, callback: (...args: any[]) => void) => {
    let activeSocket: Socket | null = socketInstance;
    let cancelled = false;

    if (activeSocket) {
      activeSocket.on(event, callback);
    } else {
      getSocket()
        .then((s) => {
          if (!cancelled && s) {
            activeSocket = s;
            s.on(event, callback);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      if (activeSocket) {
        activeSocket.off(event, callback);
      } else {
        getSocket()
          .then((s) => {
            s?.off(event, callback);
          })
          .catch(() => {});
      }
    };
  }, [socketInstance]);

  /**
   * Helper to emit socket events reliably
   */
  const emit = useCallback((event: string, ...args: any[]) => {
    if (socketInstance && socketInstance.connected) {
      socketInstance.emit(event, ...args);
    } else {
      getSocket()
        .then((s) => {
          if (s && s.connected) {
            s.emit(event, ...args);
          }
        })
        .catch(() => {});
    }
  }, [socketInstance]);

  const contextValue = useMemo<SocketContextType>(
    () => ({
      socket: socketInstance,
      isConnected,
      on,
      emit,
    }),
    [socketInstance, isConnected, on, emit]
  );

  return (
    <SocketContext.Provider value={contextValue}>
      {children}
    </SocketContext.Provider>
  );
}
