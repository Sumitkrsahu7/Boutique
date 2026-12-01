"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/frontend/components/ui/ConfirmDialog";

export interface StaffListRow {
  UserId: number;
  Email: string;
  FullName: string;
  EmployeeCode: string;
  TitleEn: string;
  Department: string;
  Roles: string;
  Status: string;
  FailedLoginAttempts?: number;
  MfaEnabled: boolean;
}

const ROLE_OPTIONS = ["SUPER_ADMIN", "MANAGER", "DESIGNER", "TAILOR", "ACCOUNTANT"] as const;

export function StaffSecuritySection({
  currentUserId,
  currentRoles,
  canManageRoles,
  staffList,
  onReloadStaff,
  setBanner,
}: {
  currentUserId: number;
  currentRoles: string[];
  canManageRoles: boolean;
  staffList: StaffListRow[];
  onReloadStaff: () => Promise<void>;
  setBanner: (msg: string | null) => void;
}) {
  const isSuperAdmin = canManageRoles && currentRoles.includes("SUPER_ADMIN");

  // Self-service password rotation
  const [currentPassword, setCurrentPassword] = useState("");
  const [newOwnPassword, setNewOwnPassword] = useState("");

  // Provision staff state
  const [newStaffEmail, setNewStaffEmail] = useState("");
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffCode, setNewStaffCode] = useState("");
  const [newStaffRole, setNewStaffRole] = useState<(typeof ROLE_OPTIONS)[number]>("DESIGNER");
  const [newStaffPass, setNewStaffPass] = useState("");

  // Governance per-row drafts
  const [roleDrafts, setRoleDrafts] = useState<Record<number, (typeof ROLE_OPTIONS)[number]>>({});
  const [pwDrafts, setPwDrafts] = useState<Record<number, string>>({});
  const [pendingStaffConfirm, setPendingStaffConfirm] = useState<{
    kind: "DEACTIVATE" | "REVOKE_SESSIONS" | "RESET_MFA";
    userId: number;
    fullName: string;
  } | null>(null);

  async function handleRotateOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword: newOwnPassword }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Could not change password.");
      return;
    }
    setCurrentPassword("");
    setNewOwnPassword("");
    setBanner("Your password was updated and all other admin sessions were revoked.");
  }

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: newStaffEmail.trim(),
        fullName: newStaffName.trim(),
        employeeCode: newStaffCode.trim(),
        titleEn: newStaffRole,
        department:
          newStaffRole === "DESIGNER"
            ? "DESIGN"
            : newStaffRole === "TAILOR"
              ? "TAILORING"
              : newStaffRole === "ACCOUNTANT"
                ? "ACCOUNTS"
                : newStaffRole === "SUPER_ADMIN" || newStaffRole === "MANAGER"
                  ? "MANAGEMENT"
                  : "OPERATIONS",
        roleCode: newStaffRole,
        temporaryPassword: newStaffPass,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Staff provisioning rejected.");
      return;
    }
    setBanner(`Staff user created (ID ${json.data.userId}).`);
    setNewStaffEmail("");
    setNewStaffName("");
    setNewStaffCode("");
    setNewStaffPass("");
    await onReloadStaff();
  }

  async function handleStaffAction(
    targetUserId: number,
    action: "DEACTIVATE" | "ACTIVATE" | "REVOKE_SESSIONS" | "UPDATE_ROLE" | "RESET_PASSWORD",
    extra?: { roleCode?: (typeof ROLE_OPTIONS)[number]; newPassword?: string },
  ) {
    const res = await fetch("/api/admin/staff", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId, action, ...extra }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      setBanner(json?.error?.message ?? "Staff governance action failed.");
      return;
    }
    setBanner(`Action ${action} applied.`);
    if (action === "RESET_PASSWORD") {
      setPwDrafts({ ...pwDrafts, [targetUserId]: "" });
    }
    await onReloadStaff();
  }

  async function handleResetStaffMfa(targetUserId: number) {
    const res = await fetch("/api/admin/auth/mfa", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId }),
    });
    const json = await res.json().catch(() => null);
    setBanner(
      res.ok
        ? "Staff MFA reset & active sessions revoked."
        : (json?.error?.message ?? "MFA reset failed."),
    );
    await onReloadStaff();
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Self-service password rotation */}
      <form
        onSubmit={handleRotateOwnPassword}
        className="grid gap-3 border border-[#B89A62]/40 bg-white p-4 sm:grid-cols-4"
      >
        <div className="sm:col-span-4">
          <h2 className="font-serif text-lg font-medium text-[#651E35]">
            Rotate My Admin Password
          </h2>
        </div>
        <input
          required
          type="password"
          aria-label="Current admin password"
          placeholder="Current Password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          className="h-11 border px-2"
        />
        <input
          required
          type="password"
          minLength={12}
          aria-label="New admin password (at least 12 characters)"
          placeholder="New Password (12+ chars)"
          value={newOwnPassword}
          onChange={(e) => setNewOwnPassword(e.target.value)}
          className="h-11 border px-2 sm:col-span-2"
        />
        <button
          type="submit"
          className="min-h-11 bg-[#292525] px-4 font-medium text-white uppercase"
        >
          Update Password
        </button>
      </form>

      {isSuperAdmin && (
        <form
          onSubmit={handleCreateStaff}
          className="grid gap-3 border border-[#B89A62]/40 bg-white p-4 sm:grid-cols-3"
        >
          <div className="sm:col-span-3">
            <h2 className="font-serif text-lg font-medium text-[#651E35]">
              Provision New Staff / Admin Account
            </h2>
          </div>
          <input
            required
            type="email"
            placeholder="Staff Email"
            value={newStaffEmail}
            onChange={(e) => setNewStaffEmail(e.target.value)}
            className="h-11 border px-2"
          />
          <input
            required
            placeholder="Full Name"
            value={newStaffName}
            onChange={(e) => setNewStaffName(e.target.value)}
            className="h-11 border px-2"
          />
          <input
            required
            placeholder="Emp Code (e.g. EMP-005)"
            value={newStaffCode}
            onChange={(e) => setNewStaffCode(e.target.value)}
            className="h-11 border px-2"
          />
          <select
            aria-label="New staff role"
            value={newStaffRole}
            onChange={(e) => setNewStaffRole(e.target.value as typeof newStaffRole)}
            className="h-11 border bg-white px-2"
          >
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <input
            required
            type="password"
            minLength={12}
            placeholder="Temp Password (12+ chars)"
            value={newStaffPass}
            onChange={(e) => setNewStaffPass(e.target.value)}
            className="h-11 border px-2"
          />
          <button
            type="submit"
            className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
          >
            Provision Staff
          </button>
        </form>
      )}

      <div className="border border-[#B89A62]/35 bg-white">
        {staffList.map((s) => {
          const isSelf = s.UserId === currentUserId;
          const primaryRole = (s.Roles?.split(",")[0] ??
            "DESIGNER") as (typeof ROLE_OPTIONS)[number];
          const draftRole = roleDrafts[s.UserId] ?? primaryRole;
          const pwDraft = pwDrafts[s.UserId] ?? "";
          const targetIsSuperAdmin = s.Roles?.includes("SUPER_ADMIN");

          return (
            <div key={s.UserId} className="space-y-3 border-b border-[#F2E9DC] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {s.FullName} ({s.EmployeeCode}) · {s.Roles || "UNASSIGNED"}
                    {isSelf ? " (You)" : ""}
                  </p>
                  <p className="text-[#575050]">
                    {s.Email} · Status: {s.Status} · MFA: {s.MfaEnabled ? "ON" : "OFF"}
                    {s.FailedLoginAttempts ? ` · Failed Logins: ${s.FailedLoginAttempts}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isSuperAdmin && !isSelf && s.MfaEnabled && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingStaffConfirm({
                          kind: "RESET_MFA",
                          userId: s.UserId,
                          fullName: s.FullName,
                        })
                      }
                      className="min-h-10 border border-amber-700 px-3 text-amber-800"
                    >
                      Reset MFA
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingStaffConfirm({
                        kind: "REVOKE_SESSIONS",
                        userId: s.UserId,
                        fullName: s.FullName,
                      })
                    }
                    className="min-h-10 border px-3"
                  >
                    Revoke Sessions
                  </button>
                  {!isSelf && (!targetIsSuperAdmin || isSuperAdmin) && (
                    <>
                      {s.Status === "ACTIVE" ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingStaffConfirm({
                              kind: "DEACTIVATE",
                              userId: s.UserId,
                              fullName: s.FullName,
                            })
                          }
                          className="min-h-10 border border-red-800 px-3 text-red-800"
                        >
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStaffAction(s.UserId, "ACTIVATE")}
                          className="min-h-10 bg-[#651E35] px-3 text-white"
                        >
                          Activate
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isSuperAdmin && !isSelf && (
                <div className="flex flex-wrap items-center gap-2 bg-[#FAF7F0] p-2.5">
                  <select
                    aria-label={`Assign role for ${s.FullName}`}
                    value={draftRole}
                    onChange={(e) =>
                      setRoleDrafts({
                        ...roleDrafts,
                        [s.UserId]: e.target.value as (typeof ROLE_OPTIONS)[number],
                      })
                    }
                    className="h-10 border bg-white px-2"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void handleStaffAction(s.UserId, "UPDATE_ROLE", { roleCode: draftRole })
                    }
                    className="min-h-10 border border-[#651E35] px-3 text-[#651E35]"
                  >
                    Apply Role
                  </button>

                  <input
                    type="password"
                    minLength={12}
                    aria-label={`New temporary password for ${s.FullName}`}
                    placeholder="New temp password (12+)"
                    value={pwDraft}
                    onChange={(e) => setPwDrafts({ ...pwDrafts, [s.UserId]: e.target.value })}
                    className="h-10 min-w-[180px] flex-1 border bg-white px-2"
                  />
                  <button
                    type="button"
                    disabled={pwDraft.length < 12}
                    onClick={() =>
                      void handleStaffAction(s.UserId, "RESET_PASSWORD", { newPassword: pwDraft })
                    }
                    className="min-h-10 bg-[#292525] px-3 text-white disabled:opacity-40"
                  >
                    Reset Password
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(pendingStaffConfirm)}
        title={
          pendingStaffConfirm?.kind === "DEACTIVATE"
            ? "Confirm Staff Deactivation"
            : pendingStaffConfirm?.kind === "RESET_MFA"
              ? "Confirm MFA Secret Reset"
              : "Confirm Session Revocation"
        }
        description={
          pendingStaffConfirm
            ? `Are you sure you want to perform ${pendingStaffConfirm.kind.replaceAll("_", " ")} on ${pendingStaffConfirm.fullName}? All active admin sessions for this account will be immediately terminated.`
            : ""
        }
        confirmLabel={
          pendingStaffConfirm?.kind === "DEACTIVATE"
            ? "Deactivate Account"
            : pendingStaffConfirm?.kind === "RESET_MFA"
              ? "Reset MFA"
              : "Revoke Sessions"
        }
        danger={pendingStaffConfirm?.kind !== "REVOKE_SESSIONS"}
        onCancel={() => setPendingStaffConfirm(null)}
        onConfirm={() => {
          if (!pendingStaffConfirm) return;
          const target = pendingStaffConfirm;
          setPendingStaffConfirm(null);
          if (target.kind === "RESET_MFA") {
            void handleResetStaffMfa(target.userId);
          } else {
            void handleStaffAction(target.userId, target.kind);
          }
        }}
      />
    </div>
  );
}
