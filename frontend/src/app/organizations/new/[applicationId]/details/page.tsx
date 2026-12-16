"use client";

import React, { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import toast from "react-hot-toast";
import {
  Building2,
  MapPin,
  FileText,
  ArrowRight,
  Upload,
  X,
} from "lucide-react";
import { useOrgRegistration } from "@/context/OrgRegistrationContext";
import api from "@/lib/api";
import CustomSelect, { CustomSelectOption } from "@/components/CustomSelect";
import {
  getPhilippineRegions,
  getProvincesForRegion,
  getCitiesForProvince,
  findCity,
} from "@/lib/philippineAddresses";

export default function OrganizationDetailsStepPage() {
  const { application, requirements, saveStep } = useOrgRegistration();
  const router = useRouter();

  const b = application?.basics || {};
  const a = application?.address || {};

  const [displayName, setDisplayName] = useState(b.displayName || "");
  const [legalName, setLegalName] = useState(b.legalName || "");
  const [registrationNumber, setRegistrationNumber] = useState(
    b.registrationNumber || ""
  );
  const [yearEstablished, setYearEstablished] = useState<string>(
    b.yearEstablished ? String(b.yearEstablished) : String(new Date().getFullYear())
  );
  const [mission, setMission] = useState(b.mission || "");
  const [intendedUse, setIntendedUse] = useState(b.intendedUse || "");
  const [logoUrl, setLogoUrl] = useState(b.logoUrl || "");
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [region, setRegion] = useState(a.region || "");
  const [province, setProvince] = useState(a.province || "");
  const [city, setCity] = useState(a.city || "");
  const [barangay, setBarangay] = useState(a.barangay || "");
  const [street, setStreet] = useState(a.street || "");
  const [postalCode, setPostalCode] = useState(a.postalCode || "");

  const [extras, setExtras] = useState<Record<string, string>>(b.extras || {});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Philippine Cascading Address State
  const [manualBarangay, setManualBarangay] = useState(false);

  const regionOptions: CustomSelectOption[] = useMemo(() => {
    return getPhilippineRegions().map((r) => ({
      value: r.name,
      label: r.name,
      hint: r.code !== r.name && !r.name.startsWith(r.code) ? r.code : undefined,
    }));
  }, []);

  const provinceOptions: CustomSelectOption[] = useMemo(() => {
    if (!region) return [];
    return getProvincesForRegion(region).map((p) => ({
      value: p.name,
      label: p.name,
    }));
  }, [region]);

  const cityOptions: CustomSelectOption[] = useMemo(() => {
    if (!region || !province) return [];
    return getCitiesForProvince(region, province).map((c) => ({
      value: c.name,
      label: c.name,
      hint: c.postalCode ? `ZIP ${c.postalCode}` : undefined,
    }));
  }, [region, province]);

  const selectedCityData = useMemo(() => {
    if (!region || !province || !city) return undefined;
    return findCity(region, province, city);
  }, [region, province, city]);

  const barangayOptions: CustomSelectOption[] = useMemo(() => {
    const list = selectedCityData?.barangays || [];
    return list.map((brgy) => ({
      value: brgy,
      label: brgy,
    }));
  }, [selectedCityData]);

  const handleRegionChange = (newRegion: string) => {
    setRegion(newRegion);
    const provinces = getProvincesForRegion(newRegion);
    if (provinces.length === 1) {
      setProvince(provinces[0].name);
    } else {
      setProvince("");
    }
    setCity("");
    setBarangay("");
  };

  const handleProvinceChange = (newProvince: string) => {
    setProvince(newProvince);
    setCity("");
    setBarangay("");
  };

  const handleCityChange = (newCity: string) => {
    setCity(newCity);
    setBarangay("");
    const cityData = findCity(region, province, newCity);
    if (cityData?.postalCode && !postalCode) {
      setPostalCode(cityData.postalCode);
    }
  };

  if (!application || !requirements) return null;

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.post<{ documentUrl?: string }>("/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (res.data?.documentUrl) {
        setLogoUrl(res.data.documentUrl);
        toast.success("Organization emblem uploaded.");
      }
    } catch {
      // Fallback to local data URL if under 1.5MB
      if (file.size <= 1.5 * 1024 * 1024) {
        const reader = new FileReader();
        reader.onload = (ev) => {
          if (typeof ev.target?.result === "string") {
            setLogoUrl(ev.target.result);
          }
        };
        reader.readAsDataURL(file);
      } else {
        toast.error("Failed to upload logo image (max 1.5MB).");
      }
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (displayName.trim().length < 2 || displayName.trim().length > 100) {
      errors.displayName = "Display name must be between 2 and 100 characters.";
    }
    if (legalName.trim().length < 2 || legalName.trim().length > 150) {
      errors.legalName = "Legal registered name must be between 2 and 150 characters.";
    }
    if (requirements.details.registrationRequired && !registrationNumber.trim()) {
      errors.registrationNumber = `${requirements.details.registrationLabel} is required for this organization type.`;
    }
    const year = Number(yearEstablished);
    const currentYear = new Date().getFullYear();
    if (isNaN(year) || year < 1900 || year > currentYear) {
      errors.yearEstablished = `Please enter a valid establishment year between 1900 and ${currentYear}.`;
    }
    if (mission.trim().length < (requirements.details.missionMinLength || 30)) {
      errors.mission = `Mission statement must be at least ${requirements.details.missionMinLength || 30} characters.`;
    }
    if (intendedUse.trim().length < 5) {
      errors.intendedUse = "Please describe the intended use of treasury funds (at least 5 characters).";
    }

    // Validate extraFields
    requirements.details.extraFields?.forEach((f) => {
      const val = (extras[f.key] || "").trim();
      if (f.required && !val) {
        errors[`extras.${f.key}`] = `${f.label} is required.`;
      } else if (f.type === "email" && val && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val)) {
        errors[`extras.${f.key}`] = `${f.label} must be a valid email address.`;
      }
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      toast.error("Please resolve the highlighted validation errors.");
      return;
    }

    setSaving(true);
    setFieldErrors({});

    const res = await saveStep("details", {
      displayName: displayName.trim(),
      legalName: legalName.trim(),
      registrationNumber: registrationNumber.trim(),
      yearEstablished: Number(yearEstablished),
      mission: mission.trim(),
      intendedUse: intendedUse.trim(),
      logoUrl,
      extras,
      address: {
        region: region.trim(),
        province: province.trim(),
        city: city.trim(),
        barangay: barangay.trim(),
        street: street.trim(),
        postalCode: postalCode.trim(),
      },
    });

    setSaving(false);

    if (!res.ok) {
      setFieldErrors(res.fields || {});
      toast.error(res.errorMessage || "Please check the highlighted fields.");
      return;
    }

    toast.success("Step 1 saved successfully.");
    router.push(`/organizations/new/${application.id}/representative`);
  };

  const err = (key: string) =>
    fieldErrors[key] ? (
      <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{fieldErrors[key]}</p>
    ) : null;

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Legal Identity Card */}
      <div className="ot-card rounded-3xl p-6 space-y-5">
        <div className="flex items-center gap-3 border-b border-[var(--color-border)] pb-4">
          <div className="w-10 h-10 rounded-xl bg-[#122020] flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[var(--color-text-primary)] tracking-tight">
              Step 1 · Legal Identity & Purpose
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Official registration details for your {requirements.label}.
            </p>
          </div>
        </div>

        {/* Emblem / Logo */}
        <div>
          <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-2">
            Organization Emblem / Logo (Optional)
          </label>
          <div className="flex items-center gap-4">
            {logoUrl ? (
              <div className="relative w-14 h-14 rounded-2xl border border-[var(--color-border)] overflow-hidden bg-[var(--color-surface)] shrink-0">
                <Image
                  src={logoUrl}
                  alt="Org logo"
                  width={56}
                  height={56}
                  unoptimized
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setLogoUrl("")}
                  aria-label="Remove logo"
                  className="absolute top-0 right-0 bg-[#0b0b0c]/80 text-white p-0.5 rounded-bl cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-[var(--color-surface)] border border-dashed border-[var(--color-border)] flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
              </div>
            )}
            <div className="flex-1">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                disabled={uploadingLogo}
                className="block w-full text-xs text-[var(--color-text-secondary)] file:mr-3 file:py-1.5 file:px-3.5 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-[#122020] file:text-[#9efc65] hover:file:bg-[#1e2b2b] dark:file:bg-[#9efc65] dark:file:text-[#0b0b0c] cursor-pointer"
              />
              <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                {uploadingLogo ? "Uploading emblem..." : "PNG, JPG, or WebP up to 2 MB."}
              </p>
              {err("logoUrl")}
            </div>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              Display / Common Name *
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. CCIS Student Council"
              className="ot-input w-full text-sm"
            />
            {err("displayName")}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              Registered / Legal Name *
            </label>
            <input
              type="text"
              required
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              placeholder="Full name on registration certificate"
              className="ot-input w-full text-sm"
            />
            {err("legalName")}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              {requirements.details.registrationLabel}{" "}
              {requirements.details.registrationRequired ? "*" : "(Optional)"}
            </label>
            <input
              type="text"
              required={requirements.details.registrationRequired}
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="e.g. CN2024-00192"
              className="ot-input w-full text-sm"
            />
            {err("registrationNumber")}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              Year Established *
            </label>
            <input
              type="number"
              required
              min={1900}
              max={new Date().getFullYear()}
              value={yearEstablished}
              onChange={(e) => setYearEstablished(e.target.value)}
              className="ot-input w-full text-sm"
            />
            {err("yearEstablished")}
          </div>
        </div>

        {/* Dynamic Type-Specific Extra Fields */}
        {requirements.details.extraFields.length > 0 && (
          <div className="pt-4 border-t border-[var(--color-border)] grid sm:grid-cols-2 gap-4">
            {requirements.details.extraFields.map((f) => (
              <div key={f.key}>
                <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
                  {f.label} {f.required ? "*" : ""}
                </label>
                <input
                  type={f.type}
                  required={f.required}
                  value={extras[f.key] || ""}
                  onChange={(e) =>
                    setExtras((prev) => ({ ...prev, [f.key]: e.target.value }))
                  }
                  className="ot-input w-full text-sm"
                />
                {err(`extras.${f.key}`)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mission & Intended Use Card */}
      <div className="ot-card rounded-3xl p-6 space-y-4">
        <div className="flex items-center gap-3 border-b border-[var(--color-border)] pb-4">
          <div className="w-10 h-10 rounded-xl bg-[#122020] flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4 text-[#fde589]" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[var(--color-text-primary)] tracking-tight">
              Mission & Fund Purpose
            </h3>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Explain what your organization does and how treasury funds will be managed.
            </p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-[var(--color-text-primary)]">
              Mission Statement * (min {requirements.details.missionMinLength} characters)
            </label>
            <span
              className={`text-[11px] font-mono font-semibold ${
                mission.trim().length >= requirements.details.missionMinLength
                  ? "text-emerald-700 dark:text-[#9efc65]"
                  : "text-[var(--color-text-muted)]"
              }`}
            >
              {mission.trim().length} / {requirements.details.missionMinLength}+ chars
            </span>
          </div>
          <textarea
            rows={3}
            required
            value={mission}
            onChange={(e) => setMission(e.target.value)}
            placeholder="Describe your organization's mandate, constituents, and public mission..."
            className="ot-input w-full text-sm"
          />
          {err("mission")}
        </div>

        <div>
          <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
            Intended Use of Treasury Funds *
          </label>
          <input
            type="text"
            required
            value={intendedUse}
            onChange={(e) => setIntendedUse(e.target.value)}
            placeholder="e.g. Student events, operational disbursements, and vendor escrow payments"
            className="ot-input w-full text-sm"
          />
          {err("intendedUse")}
        </div>
      </div>

      {/* Philippine Address Card */}
      <div className="ot-card rounded-3xl p-6 space-y-4">
        <div className="flex items-center gap-3 border-b border-[var(--color-border)] pb-4">
          <div className="w-10 h-10 rounded-xl bg-[#122020] flex items-center justify-center shrink-0">
            <MapPin className="w-4 h-4 text-[#ffbcfc]" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[var(--color-text-primary)] tracking-tight">
              Principal Office / Location
            </h3>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Physical address or headquarters of the organization.
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              Region *
            </label>
            <CustomSelect
              value={region}
              onChange={handleRegionChange}
              options={regionOptions}
              placeholder="Select Philippine Region"
              searchable={true}
            />
            {err("address.region")}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              Province *
            </label>
            <CustomSelect
              value={province}
              onChange={handleProvinceChange}
              options={provinceOptions}
              placeholder={region ? "Select Province" : "Select Region first"}
              disabled={!region || provinceOptions.length === 0}
              searchable={true}
            />
            {err("address.province")}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
              City / Municipality *
            </label>
            <CustomSelect
              value={city}
              onChange={handleCityChange}
              options={cityOptions}
              placeholder={province ? "Select City / Municipality" : "Select Province first"}
              disabled={!province || cityOptions.length === 0}
              searchable={true}
            />
            {err("address.city")}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[var(--color-text-primary)]">
                Barangay *
              </label>
              {barangayOptions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setManualBarangay((prev) => !prev)}
                  className="text-[11px] font-semibold text-[var(--color-text-primary)] underline underline-offset-2 hover:opacity-80 transition-opacity cursor-pointer"
                >
                  {manualBarangay ? "Choose from list" : "Type manually"}
                </button>
              )}
            </div>

            {barangayOptions.length > 0 && !manualBarangay ? (
              <CustomSelect
                value={barangay}
                onChange={(val) => setBarangay(val)}
                options={barangayOptions}
                placeholder={city ? "Select Barangay" : "Select City first"}
                disabled={!city}
                searchable={true}
              />
            ) : (
              <input
                type="text"
                required
                value={barangay}
                onChange={(e) => setBarangay(e.target.value)}
                placeholder={city ? "e.g. Barangay Loyola Heights" : "Enter Barangay name"}
                className="ot-input w-full text-sm"
              />
            )}
            {err("address.barangay")}
          </div>

          <div className="sm:col-span-2 grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
                Street / Building Address *
              </label>
              <input
                type="text"
                required
                value={street}
                onChange={(e) => setStreet(e.target.value)}
                placeholder="Building, room, or street number"
                className="ot-input w-full text-sm"
              />
              {err("address.street")}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
                Postal Code (4 digits)
              </label>
              <input
                type="text"
                maxLength={4}
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="e.g. 1108"
                className="ot-input w-full text-sm"
              />
              {err("address.postalCode")}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Actions */}
      <div className="flex items-center justify-end gap-3">
        <button
          type="submit"
          disabled={saving}
          className="ot-btn-primary px-6 py-3 text-sm inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <span>{saving ? "Saving..." : "Save & Continue to Representative"}</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
