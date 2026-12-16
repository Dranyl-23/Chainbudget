"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import {
  Bell,
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
  Check,
  Box,
  Info,
  Clock,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import type { Socket } from "socket.io-client";
import api from "@/lib/api";
import toast from "react-hot-toast";
import { createAuthenticatedSocket } from "@/lib/socket";

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: "urgent" | "blockchain" | "system" | "info" | "approval";
  timestamp: string;
  isRead: boolean;
  orgId?: string | null;
  orgName?: string;
}

interface NewNotificationPayload {
  id?: string;
  _id?: string;
  title: string;
  message: string;
  type?: "urgent" | "blockchain" | "system" | "info" | "approval";
  timestamp?: string;
  createdAt?: string;
  orgId?: string;
  organizationId?: string;
  orgName?: string;
}

interface NotificationsResponse {
  notifications?: NotificationItem[];
}

function timeAgo(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);

  if (seconds < 60) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export default function NotificationsPage() {
  const { activeOrgId, isConnected } = useAuth();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<"all" | "unread" | "urgent" | "blockchain" | "system">(
    "all"
  );
  const [orgScope, setOrgScope] = useState<"current" | "all">("current");
  const socketRef = useRef<Socket | null>(null);

  const handleManualRefresh = async () => {
    if (!isConnected || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const scopeOrgId = orgScope === "all" ? "all" : activeOrgId || "all";
      const res = await api.get<NotificationsResponse>(`/notifications?orgId=${scopeOrgId}`);
      if (res.data?.notifications) {
        setNotifications(res.data.notifications);
        toast.success("Notifications refreshed");
      }
    } catch (err: unknown) {
      console.error("Failed to load notifications:", err);
      toast.error("Failed to load notifications");
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    let isCancelled = false;

    const loadNotifications = async () => {
      try {
        if (isConnected) {
          const scopeOrgId = orgScope === "all" ? "all" : activeOrgId || "all";
          const res = await api.get<NotificationsResponse>(`/notifications?orgId=${scopeOrgId}`);
          if (!isCancelled && res.data?.notifications) {
            setNotifications(res.data.notifications);
          }
        }
      } catch (err: unknown) {
        console.error("Failed to load notifications:", err);
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadNotifications();

    return () => {
      isCancelled = true;
    };
  }, [isConnected, activeOrgId, orgScope]);

  // Real-time Socket.IO listener (H-05: short-lived ticket auth)
  useEffect(() => {
    if (!isConnected) return;

    const socket = createAuthenticatedSocket();
    socketRef.current = socket;

    socket.on("connect", () => {
      if (activeOrgId) {
        socket.emit("join_org", activeOrgId);
      }
    });

    const handleNewNotification = (data: NewNotificationPayload) => {
      const targetOrg = data.orgId || data.organizationId;
      if (orgScope === "all" || !targetOrg || targetOrg === activeOrgId) {
        const notifId = String(data.id || data._id || `${data.title}-${data.timestamp || Date.now()}`);
        const newNotif: NotificationItem = {
          id: notifId,
          title: data.title,
          message: data.message,
          type: data.type || "info",
          timestamp: data.timestamp || data.createdAt || new Date().toISOString(),
          isRead: false,
          orgId: targetOrg || null,
          orgName: data.orgName || "Organization",
        };

        let isDuplicate = false;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === notifId)) {
            isDuplicate = true;
            return prev;
          }
          return [newNotif, ...prev];
        });
        if (!isDuplicate) {
          toast(newNotif.title);
        }
      }
    };

    socket.on("new_notification", handleNewNotification);
    socket.on("notification", handleNewNotification);

    return () => {
      socket.off("new_notification", handleNewNotification);
      socket.off("notification", handleNewNotification);
      socket.disconnect();
    };
  }, [isConnected, activeOrgId, orgScope]);

  const handleMarkAsRead = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    try {
      await api.post(`/notifications/${id}/read`);
    } catch (err) {
      console.error("Failed to mark as read:", err);
    }
  };

  const handleMarkAllAsRead = async () => {
    const scopeOrgId = orgScope === "all" ? "all" : activeOrgId || "all";
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    try {
      await api.post("/notifications/read-all", { orgId: scopeOrgId });
      toast.success("All notifications marked as read");
    } catch (err) {
      console.error("Failed to mark all read:", err);
      toast.error("Failed to mark all as read");
    }
  };

  const filteredNotifications = useMemo(() => {
    return notifications.filter((notif) => {
      if (activeTab === "unread") return !notif.isRead;
      if (activeTab === "urgent") return notif.type === "urgent" || notif.type === "approval";
      if (activeTab === "blockchain") return notif.type === "blockchain";
      if (activeTab === "system") return notif.type === "system" || notif.type === "info";
      return true;
    });
  }, [notifications, activeTab]);

  const unreadCount = useMemo(() => {
    return notifications.filter((n) => !n.isRead).length;
  }, [notifications]);

  const getActionLink = (notif: NotificationItem) => {
    const lower = `${notif.title} ${notif.message}`.toLowerCase();
    if (lower.includes("approval") || lower.includes("multi-sig") || lower.includes("sign")) {
      return { href: "/dashboard/approvals", label: "Review multi-sig" };
    }
    if (
      lower.includes("transaction") ||
      lower.includes("disbursed") ||
      lower.includes("expense") ||
      lower.includes("receipt")
    ) {
      return { href: "/dashboard/transactions", label: "View ledger" };
    }
    if (lower.includes("budget") || lower.includes("cap") || lower.includes("envelope")) {
      return { href: "/dashboard/budget", label: "Inspect budget" };
    }
    if (lower.includes("dao") || lower.includes("proposal") || lower.includes("vote")) {
      return { href: "/dashboard/dao", label: "View proposal" };
    }
    if (lower.includes("chat") || lower.includes("message")) {
      return { href: "/chat", label: "Open chat" };
    }
    return null;
  };

  const getNotificationIcon = (type: NotificationItem["type"]) => {
    switch (type) {
      case "urgent":
      case "approval":
        return (
          <div className="w-9 h-9 rounded-xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          </div>
        );
      case "blockchain":
        return (
          <div className="w-9 h-9 rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
            <Box className="w-4 h-4" aria-hidden="true" />
          </div>
        );
      case "system":
        return (
          <div className="w-9 h-9 rounded-xl bg-[#ffbcfc] text-[#0b0b0c] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" aria-hidden="true" />
          </div>
        );
      default:
        return (
          <div className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
            <Info className="w-4 h-4" aria-hidden="true" />
          </div>
        );
    }
  };

  return (
    <div className="space-y-6 pb-16 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-[11px] font-mono font-semibold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full">
              System activity
            </span>
            {unreadCount > 0 && (
              <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#fde589] text-[#0b0b0c]">
                {unreadCount} unread
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
            Notifications
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] max-w-2xl mt-1">
            Monitor real-time institutional fund dispatches, multi-sig signoff queues, cryptographic audit entries, and governance alerts.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="w-10 h-10 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text)] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Refresh notifications"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          </button>

          {unreadCount > 0 && (
            <button type="button" onClick={handleMarkAllAsRead} className="ot-btn-primary">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs & Scope */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter notifications"
          className="flex items-center gap-1 p-1.5 bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-full overflow-x-auto no-scrollbar"
        >
          {(
            [
              { id: "all", label: `All (${notifications.length})` },
              { id: "unread", label: "Unread", count: unreadCount },
              { id: "urgent", label: "Approvals & urgent" },
              { id: "blockchain", label: "Blockchain" },
              { id: "system", label: "System" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-display font-semibold transition-all whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]"
                }`}
              >
                <span>{tab.label}</span>
                {"count" in tab && tab.count > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-[#9efc65] text-[#0b0b0c]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-full p-1 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setOrgScope("current")}
            className={`px-3 py-1.5 text-xs font-display font-semibold rounded-full transition-all cursor-pointer ${
              orgScope === "current"
                ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            Current org
          </button>
          <button
            type="button"
            onClick={() => setOrgScope("all")}
            className={`px-3 py-1.5 text-xs font-display font-semibold rounded-full transition-all cursor-pointer ${
              orgScope === "all"
                ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            All organizations
          </button>
        </div>
      </div>

      {/* Notifications Stream */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="ot-card p-4 animate-pulse flex items-start gap-3.5">
                <div className="w-9 h-9 rounded-xl bg-[var(--color-surface)] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="w-1/3 h-4 bg-[var(--color-surface)] rounded-full" />
                  <div className="w-2/3 h-3 bg-[var(--color-surface)] rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredNotifications.length === 0 ? (
          <div className="ot-card py-16 text-center p-8 flex flex-col items-center justify-center">
            <div className="w-12 h-12 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center mb-3">
              <Bell className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="font-display text-base font-semibold text-[var(--color-text)] mb-1">
              All caught up!
            </h3>
            <p className="text-xs text-[var(--color-text-muted)] max-w-sm">
              {activeTab === "unread"
                ? "You have no unread notifications right now."
                : "There are no notifications matching the selected filter criteria."}
            </p>
          </div>
        ) : (
          filteredNotifications.map((notif) => {
            const action = getActionLink(notif);
            return (
              <div
                key={notif.id}
                onClick={() => {
                  if (!notif.isRead) {
                    void handleMarkAsRead(notif.id);
                  }
                }}
                className={`ot-card p-4 sm:p-5 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  !notif.isRead ? "border-[var(--color-border-strong)] shadow-xs" : "opacity-85"
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  {getNotificationIcon(notif.type)}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className="font-display text-sm font-semibold text-[var(--color-text)]">
                        {notif.title}
                      </span>

                      {!notif.isRead && (
                        <span
                          className="w-2 h-2 rounded-full bg-[#15803d] dark:bg-[#9efc65] shrink-0"
                          title="Unread"
                        />
                      )}

                      {notif.orgName && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-muted)]">
                          {notif.orgName}
                        </span>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm text-[var(--color-text-muted)] leading-relaxed">
                      {notif.message}
                    </p>

                    <div className="flex items-center gap-2.5 mt-2 text-[11px] font-mono text-[var(--color-text-subtle)]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        {timeAgo(notif.timestamp)}
                      </span>
                      <span>·</span>
                      <span>
                        {new Date(notif.timestamp).toLocaleString([], {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center pt-3 sm:pt-0 border-t sm:border-t-0 border-[var(--color-border)] w-full sm:w-auto justify-end">
                  {action && (
                    <Link
                      href={action.href}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!notif.isRead) void handleMarkAsRead(notif.id);
                      }}
                      className="ot-btn-secondary py-1.5 px-3.5 text-xs"
                    >
                      <span>{action.label}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  )}

                  {!notif.isRead && (
                    <button
                      type="button"
                      onClick={(e) => void handleMarkAsRead(notif.id, e)}
                      className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[var(--color-surface)] hover:bg-[#9efc65] text-[var(--color-text-muted)] hover:text-[#0b0b0c] transition-colors cursor-pointer"
                      aria-label="Mark as read"
                    >
                      <Check className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
