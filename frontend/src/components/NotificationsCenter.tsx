"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Bell, AlertCircle, CheckCircle2, Link as LinkIcon, ArrowUpRight } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import type { Socket } from "socket.io-client";
import api from "@/lib/api";
import { createAuthenticatedSocket } from "@/lib/socket";

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: "urgent" | "blockchain" | "system" | "info";
  timestamp: string;
  isRead: boolean;
}

interface NewNotificationPayload {
  id?: string;
  _id?: string;
  title: string;
  message: string;
  type?: "urgent" | "blockchain" | "system" | "info";
  timestamp?: string;
  createdAt?: string;
  orgId?: string;
  organizationId?: string;
}

interface NotificationsResponse {
  notifications?: NotificationItem[];
}

export default function NotificationsCenter() {
  const { activeOrgId, isConnected } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isConnected || !activeOrgId) return;

    let isCancelled = false;

    const fetchNotifications = async () => {
      try {
        const res = await api.get<NotificationsResponse>(`/notifications?orgId=${activeOrgId}`);
        if (!isCancelled && res.data.notifications) {
          setNotifications(res.data.notifications);
        }
      } catch (error: unknown) {
        console.error("Failed to fetch notifications:", error);
      }
    };

    void fetchNotifications();

    return () => {
      isCancelled = true;
    };
  }, [isConnected, activeOrgId]);

  useEffect(() => {
    if (!isConnected || !activeOrgId) return;

    let socket: Socket | null = null;
    let handlerAttached = false;

    const handleNewNotification = (data: NewNotificationPayload) => {
      const targetOrg = data.orgId || data.organizationId;
      if (!targetOrg || targetOrg === activeOrgId) {
        const newNotif: NotificationItem = {
          id: data.id || data._id || String(Date.now()),
          title: data.title,
          message: data.message,
          type: data.type || "info",
          timestamp: data.timestamp || data.createdAt || new Date().toISOString(),
          isRead: false,
        };

        setNotifications((prev) => [newNotif, ...prev]);
      }
    };

    // Defer the real-time socket (ticket request + WebSocket handshake) until the dashboard has
    // painted so it never competes with the critical post-login data requests.
    const startTimer = setTimeout(() => {
      socket = createAuthenticatedSocket();
      socketRef.current = socket;

      socket.on("connect", () => {
        socket?.emit("join_org", activeOrgId);
      });
      socket.on("new_notification", handleNewNotification);
      handlerAttached = true;
    }, 1500);

    return () => {
      clearTimeout(startTimer);
      if (socket) {
        if (handlerAttached) socket.off("new_notification", handleNewNotification);
        socket.disconnect();
      }
      socketRef.current = null;
    };
  }, [isConnected, activeOrgId]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markAllAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    try {
      await api.post("/notifications/read-all", { orgId: activeOrgId });
    } catch (err: unknown) {
      console.error("Failed to mark all as read:", err);
    }
  };

  const getIconForType = (type: string) => {
    switch (type) {
      case "urgent":
        return (
          <span className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center shrink-0">
            <AlertCircle className="w-4 h-4" aria-hidden="true" />
          </span>
        );
      case "blockchain":
        return (
          <span className="w-8 h-8 rounded-xl bg-[#122020] text-[#9efc65] inline-flex items-center justify-center shrink-0">
            <LinkIcon className="w-4 h-4" aria-hidden="true" />
          </span>
        );
      case "system":
        return (
          <span className="w-8 h-8 rounded-xl bg-[#9efc65]/30 text-[#15803d] dark:text-[#9efc65] inline-flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          </span>
        );
      default:
        return (
          <span className="w-8 h-8 rounded-xl bg-[var(--color-surface)] text-[var(--color-text-muted)] inline-flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" aria-hidden="true" />
          </span>
        );
    }
  };

  if (!isConnected) return null;

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Notifications"
        aria-expanded={isOpen}
        className={`relative w-9 h-9 rounded-full inline-flex items-center justify-center transition-colors border cursor-pointer ${
          isOpen
            ? "bg-[#122020] border-[#122020] text-[#9efc65]"
            : "bg-[var(--color-surface)] border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-[var(--color-text)]"
        }`}
      >
        <Bell className="w-4 h-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-[#9efc65] rounded-full ring-2 ring-[#122020]" />
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2.5 w-80 sm:w-96 bg-[var(--color-surface-card)] rounded-[24px] border border-[var(--color-border)] shadow-2xl overflow-hidden z-50 animate-fade-in origin-top-right">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-[var(--color-border)] bg-[var(--color-surface)]/70">
            <h3 className="font-display font-semibold text-sm text-[var(--color-text)] flex items-center gap-2">
              <span>Notifications</span>
              {unreadCount > 0 && (
                <span className="bg-[#9efc65] text-[#0b0b0c] text-[10px] font-mono font-bold px-2 py-0.5 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </h3>
            {notifications.length > 0 && (
              <button
                type="button"
                onClick={markAllAsRead}
                className="text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
              >
                Mark all read
              </button>
            )}
          </div>

          {/* Body */}
          <div className="max-h-[350px] overflow-y-auto custom-scrollbar">
            {notifications.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center justify-center text-[var(--color-text-muted)]">
                <Bell className="w-7 h-7 mb-2 opacity-35" aria-hidden="true" />
                <p className="text-xs">No recent notifications</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border)]">
                {notifications.map((notif) => (
                  <button
                    key={notif.id}
                    type="button"
                    className={`w-full text-left p-3.5 flex gap-3 hover:bg-[var(--color-surface)]/65 transition-colors cursor-pointer ${
                      !notif.isRead ? "bg-[var(--color-surface)]/35" : ""
                    }`}
                    onClick={async () => {
                      if (!notif.isRead) {
                        setNotifications((prev) =>
                          prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n))
                        );
                        try {
                          await api.post(`/notifications/${notif.id}/read`);
                        } catch (err: unknown) {
                          console.error("Failed to mark notification as read:", err);
                        }
                      }
                    }}
                  >
                    {getIconForType(notif.type)}
                    <div className="flex-1 min-w-0">
                      <p
                        className={`text-xs font-semibold truncate ${
                          !notif.isRead
                            ? "text-[var(--color-text)]"
                            : "text-[var(--color-text-muted)]"
                        }`}
                      >
                        {notif.title}
                      </p>
                      <p className="text-xs text-[var(--color-text-muted)] mt-0.5 line-clamp-2 leading-relaxed">
                        {notif.message}
                      </p>
                      <p className="text-[10px] text-[var(--color-text-subtle)] mt-1.5 font-mono">
                        {new Date(notif.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    {!notif.isRead && (
                      <div className="shrink-0 flex items-center justify-center w-2">
                        <div className="w-2 h-2 bg-[#15803d] dark:bg-[#9efc65] rounded-full" />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Footer View All Link */}
          <div className="p-2.5 border-t border-[var(--color-border)] bg-[var(--color-surface)]/50">
            <Link
              href="/dashboard/notifications"
              onClick={() => setIsOpen(false)}
              className="w-full py-2 px-3 rounded-full text-xs font-display font-semibold text-[var(--color-text)] bg-[var(--color-surface-card)] hover:bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>View all notifications</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
