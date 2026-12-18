"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Check, Plus, Building, ShieldCheck, Clock } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import api from "@/lib/api";
import { resolveMediaUrl } from "@/lib/config";
import { MyOrgApplicationSummary } from "@/lib/orgApplications";

interface Organization {
  _id: string;
  name: string;
  type: string;
  logoUrl?: string;
  verification?: {
    status?: string;
  };
}

function formatOrgLogo(url?: string | null): string | null {
  return resolveMediaUrl(url);
}

function OrgLogoIcon({
  url,
  name,
  size = 28,
  className = "",
}: {
  url?: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  const [hasError, setHasError] = useState(false);
  const formatted = formatOrgLogo(url);

  if (!formatted || hasError) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0 ${className}`}
      >
        <Building
          style={{ width: Math.max(12, size * 0.5), height: Math.max(12, size * 0.5) }}
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={formatted}
      alt={name || "Org Emblem"}
      style={{ width: size, height: size }}
      className={`rounded-xl object-cover bg-[var(--color-surface)] border border-[var(--color-border)] shrink-0 ${className}`}
      onError={() => setHasError(true)}
    />
  );
}

/**
 * The session payload (`/api/auth/session`) already contains populated memberships with each
 * organization's id, name and logo. Seed the selector from it so it renders instantly instead
 * of showing "Loading..." until `/organizations` responds.
 */
function seedOrgsFromMemberships(
  memberships?: Array<{ organization?: unknown; isActive?: boolean }>
): Organization[] {
  if (!Array.isArray(memberships)) return [];
  const seeded: Organization[] = [];
  for (const m of memberships) {
    if (m?.isActive === false) continue;
    const org = m?.organization;
    if (!org || typeof org !== "object") continue;
    const ref = org as { _id?: string; id?: string; name?: string; type?: string; logoUrl?: string };
    const id = ref._id || ref.id;
    if (!id || !ref.name) continue;
    seeded.push({ _id: id, name: ref.name, type: ref.type || "", logoUrl: ref.logoUrl });
  }
  return seeded;
}

export default function OrgSelector() {
  const { activeOrgId, setActiveOrgId, user } = useAuth();
  const router = useRouter();
  const [orgs, setOrgs] = useState<Organization[]>(() =>
    seedOrgsFromMemberships(user?.memberships)
  );
  const [pendingAppsCount, setPendingAppsCount] = useState<number>(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [loading, setLoading] = useState(() => seedOrgsFromMemberships(user?.memberships).length === 0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const activeOrgIdRef = useRef(activeOrgId);

  useEffect(() => {
    activeOrgIdRef.current = activeOrgId;
  }, [activeOrgId]);

  useEffect(() => {
    let isCancelled = false;

    const loadOrgs = async () => {
      try {
        const [orgsRes, appsRes] = await Promise.allSettled([
          api.get<Organization[]>("/organizations"),
          api.get<MyOrgApplicationSummary[]>("/org-applications/mine"),
        ]);
        if (!isCancelled) {
          if (orgsRes.status === "fulfilled") {
            const organizations = orgsRes.value.data || [];
            setOrgs(organizations);

            if (!activeOrgIdRef.current && organizations.length > 0) {
              setActiveOrgId(organizations[0]._id);
            }
          }
          if (appsRes.status === "fulfilled") {
            const myApps = appsRes.value.data || [];
            setPendingAppsCount(myApps.length);
          }
        }
      } catch (err: unknown) {
        console.error("Failed to fetch organizations:", err);
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void loadOrgs();

    return () => {
      isCancelled = true;
    };
  }, [setActiveOrgId]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const activeOrg = orgs.find((o) => o._id === activeOrgId);

  return (
    <div className="relative w-full select-none" ref={dropdownRef}>
      {/* Selector Trigger */}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={dropdownOpen}
        className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl cursor-pointer transition-colors bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-left"
        onClick={() => setDropdownOpen(!dropdownOpen)}
      >
        <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
          <OrgLogoIcon url={activeOrg?.logoUrl} name={activeOrg?.name} size={30} />
          <div className="overflow-hidden min-w-0">
            <p className="text-[10px] text-[var(--color-text-muted)] font-medium leading-none mb-1">
              Organization
            </p>
            <p className="text-xs font-display font-semibold text-[var(--color-text)] truncate flex items-center gap-1">
              <span className="truncate">
                {loading
                  ? "Loading..."
                  : activeOrg
                  ? activeOrg.name
                  : "Select Organization"}
              </span>
              {activeOrg?.verification?.status === "verified" && (
                <ShieldCheck
                  className="w-3.5 h-3.5 text-[#15803d] dark:text-[#9efc65] shrink-0"
                  aria-hidden="true"
                />
              )}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0 transition-transform ${
            dropdownOpen ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Overtake Dark Forest Popover Menu */}
      {dropdownOpen && (
        <div className="absolute top-full left-0 right-0 mt-2 w-full bg-[#122020] text-white rounded-[20px] shadow-2xl border border-white/10 py-1.5 z-50 animate-fade-in">
          <div className="max-h-52 overflow-y-auto custom-scrollbar p-1.5 space-y-1">
            {orgs.map((org) => {
              const isSelected = activeOrgId === org._id;
              return (
                <button
                  key={org._id}
                  type="button"
                  className={`w-full px-2.5 py-2 text-xs rounded-xl cursor-pointer flex items-center justify-between transition-colors gap-2 text-left ${
                    isSelected
                      ? "bg-[#9efc65] text-[#0b0b0c] font-semibold"
                      : "text-white/80 hover:text-white hover:bg-white/10"
                  }`}
                  onClick={() => {
                    setActiveOrgId(org._id);
                    setDropdownOpen(false);
                  }}
                >
                  <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
                    <OrgLogoIcon url={org.logoUrl} name={org.name} size={22} />
                    <span className="truncate">{org.name}</span>
                    {org.verification?.status === "verified" && (
                      <ShieldCheck
                        className={`w-3 h-3 shrink-0 ${
                          isSelected ? "text-[#0b0b0c]" : "text-[#9efc65]"
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#0b0b0c] shrink-0" />}
                </button>
              );
            })}
            {orgs.length === 0 && !loading && (
              <div className="px-3 py-2 text-xs text-white/50 italic">
                No organizations found
              </div>
            )}
          </div>
          <div className="border-t border-white/10 mt-1 pt-1.5 px-1.5 space-y-1">
            {pendingAppsCount > 0 && (
              <button
                type="button"
                className="w-full px-2.5 py-2 text-xs text-[#fde589] hover:bg-white/10 rounded-xl cursor-pointer flex items-center justify-between font-medium transition-colors"
                onClick={() => {
                  setDropdownOpen(false);
                  router.push("/organizations/new");
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Track applications</span>
                </div>
                <span className="text-[10px] font-bold bg-[#fde589] text-[#0b0b0c] px-1.5 py-0.5 rounded-full font-mono shrink-0">
                  {pendingAppsCount}
                </span>
              </button>
            )}

            <button
              type="button"
              className="w-full px-2.5 py-2 text-xs text-white/85 hover:text-white hover:bg-white/10 rounded-xl cursor-pointer flex items-center gap-2 font-medium transition-colors"
              onClick={() => {
                setDropdownOpen(false);
                router.push("/organizations/new");
              }}
            >
              <span className="w-5 h-5 rounded-full bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <Plus className="w-3 h-3" aria-hidden="true" />
              </span>
              <span className="truncate">Register &amp; verify org</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
