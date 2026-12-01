"use client";

import { useCallback, useEffect, useState } from "react";
import { formatInr, parseInrToPaise } from "@/shared/utils/money";
import { ConfirmDialog } from "@/frontend/components/ui/ConfirmDialog";

export interface AdminOrderRow {
  OrderId: number;
  OrderNumber: string;
  OrderChannel: string;
  Status: string;
  TotalAmount: number;
  PaidAmount: number;
  RemainingBalance: number;
  CustomerName: string;
  PickupReference: string | null;
}

interface ProductionAssignmentRow {
  ProductionAssignmentId: number;
  OrderId: number;
  OrderNumber: string;
  OrderStatus: string;
  CustomerName: string;
  AssignedStaffId: number;
  AssignedStaffName: string;
  AssignedEmployeeCode: string;
  AssignedDepartment: string;
  Stage: string;
  Status: string;
  DueDate: string | null;
  Notes: string | null;
  ItemTitle: string | null;
}

interface AssignableStaffRow {
  StaffProfileId: number;
  EmployeeCode: string;
  FullName: string;
  Department: string;
  TitleEn: string;
}

interface AssignableOrderRow {
  OrderId: number;
  OrderNumber: string;
  Status: string;
  CustomerName: string;
}

const ORDER_STATUSES = [
  "ORDER_RECEIVED",
  "AWAITING_APPROVAL",
  "AWAITING_ADVANCE",
  "PAYMENT_VERIFICATION",
  "DESIGN_REVIEW",
  "DESIGN_APPROVED",
  "MATERIAL_PREPARATION",
  "STITCHING_IN_PROGRESS",
  "QUALITY_CHECK",
  "READY_FOR_PICKUP",
  "ON_HOLD",
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED",
] as const;

const PRODUCTION_STAGES = [
  "DESIGN_REVIEW",
  "MATERIAL_PREP",
  "CUTTING",
  "STITCHING",
  "EMBROIDERY",
  "FINISHING",
  "QUALITY_CHECK",
] as const;

const ASSIGNMENT_STATUSES = ["ASSIGNED", "IN_PROGRESS", "BLOCKED", "COMPLETED"] as const;

export function OrdersProductionSection({
  orders,
  orderSearch,
  orderStatusFilter,
  setOrderSearch,
  setOrderStatusFilter,
  onReloadOrders,
  canUpdateStatus,
  canAssignProduction,
  setBanner,
}: {
  orders: AdminOrderRow[];
  orderSearch: string;
  orderStatusFilter: string;
  setOrderSearch: (val: string) => void;
  setOrderStatusFilter: (val: string) => void;
  onReloadOrders: () => Promise<void>;
  canUpdateStatus: boolean;
  canAssignProduction: boolean;
  setBanner: (msg: string | null) => void;
}) {
  const [statusUpdates, setStatusUpdates] = useState<Record<number, string>>({});
  const [assignments, setAssignments] = useState<ProductionAssignmentRow[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<AssignableStaffRow[]>([]);
  const [assignableOrders, setAssignableOrders] = useState<AssignableOrderRow[]>([]);
  const [loadingProd, setLoadingProd] = useState(true);

  const [newOrderId, setNewOrderId] = useState<string>("");
  const [newStaffId, setNewStaffId] = useState<string>("");
  const [newStage, setNewStage] = useState<(typeof PRODUCTION_STAGES)[number]>("CUTTING");
  const [newDueDate, setNewDueDate] = useState("");
  const [newNotes, setNewNotes] = useState("");

  const [assignmentDrafts, setAssignmentDrafts] = useState<
    Record<number, { stage: string; status: string; notes: string }>
  >({});
  const [pendingStatusConfirm, setPendingStatusConfirm] = useState<{
    orderId: number;
    orderNumber: string;
    toStatus: string;
  } | null>(null);

  const loadProduction = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/production");
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setAssignments(json.data.assignments ?? []);
        setAssignableStaff(json.data.assignableStaff ?? []);
        setAssignableOrders(json.data.assignableOrders ?? []);
      }
    } catch {
      setBanner("Could not load production assignments.");
    } finally {
      setLoadingProd(false);
    }
  }, [setBanner]);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/production")
      .then((res) =>
        res
          .json()
          .then((json) => ({ ok: res.ok, json }))
          .catch(() => null),
      )
      .then((result) => {
        if (!active || !result?.ok || !result.json?.ok) return;
        setAssignments(result.json.data.assignments ?? []);
        setAssignableStaff(result.json.data.assignableStaff ?? []);
        setAssignableOrders(result.json.data.assignableOrders ?? []);
      })
      .catch(() => {
        if (active) setBanner("Could not load production assignments.");
      })
      .finally(() => {
        if (active) setLoadingProd(false);
      });
    return () => {
      active = false;
    };
  }, [setBanner]);

  async function handleOrderStatusSave(orderId: number) {
    const toStatus = statusUpdates[orderId];
    if (!toStatus) return;
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toStatus }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner(json?.error?.message ?? "Status update failed.");
        return;
      }
      setBanner(
        json.data.pickupReference
          ? `Order ready! Pickup Reference generated: ${json.data.pickupReference}`
          : `Order updated to ${toStatus}.`,
      );
      await onReloadOrders();
    } catch {
      setBanner("Network error while updating order status.");
    }
  }

  async function handleCreateAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!newOrderId || !newStaffId) {
      setBanner("Select both an order and an assigned artisan or designer.");
      return;
    }
    try {
      const res = await fetch("/api/admin/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: Number(newOrderId),
          assignedStaffId: Number(newStaffId),
          stage: newStage,
          dueDate: newDueDate || null,
          notes: newNotes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner(json?.error?.message ?? "Could not assign production stage.");
        return;
      }
      setBanner("Production stage assigned.");
      setNewNotes("");
      setNewDueDate("");
      await loadProduction();
    } catch {
      setBanner("Network error while assigning production stage.");
    }
  }

  async function handleSaveAssignment(row: ProductionAssignmentRow) {
    const draft = assignmentDrafts[row.ProductionAssignmentId];
    try {
      const res = await fetch("/api/admin/production", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productionAssignmentId: row.ProductionAssignmentId,
          stage: draft?.stage ?? row.Stage,
          status: draft?.status ?? row.Status,
          notes: draft?.notes ?? row.Notes ?? "",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setBanner(json?.error?.message ?? "Could not update production assignment.");
        return;
      }
      setBanner(`Assignment #${row.ProductionAssignmentId} updated.`);
      await loadProduction();
    } catch {
      setBanner("Network error while updating production assignment.");
    }
  }

  return (
    <div className="space-y-6 text-xs">
      <div className="flex flex-wrap gap-3 border border-[#B89A62]/30 bg-white p-4">
        <input
          aria-label="Search order number or client name"
          value={orderSearch}
          onChange={(e) => setOrderSearch(e.target.value)}
          placeholder="Search order # or client name..."
          className="h-11 min-w-[200px] flex-1 border border-[#B89A62]/50 px-3"
        />
        <select
          aria-label="Filter orders by status"
          value={orderStatusFilter}
          onChange={(e) => setOrderStatusFilter(e.target.value)}
          className="h-11 border border-[#B89A62]/50 bg-white px-2"
        >
          <option value="">All Statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void onReloadOrders()}
          className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
        >
          Search
        </button>
      </div>

      <div className="overflow-x-auto border border-[#B89A62]/35 bg-white">
        <table className="w-full text-left">
          <caption className="sr-only">Orders and status transitions</caption>
          <thead className="border-b border-[#B89A62]/30 bg-[#F2E9DC]/60 uppercase">
            <tr>
              <th scope="col" className="p-3">
                Order
              </th>
              <th scope="col" className="p-3">
                Client
              </th>
              <th scope="col" className="p-3">
                Total / Paid / Due
              </th>
              <th scope="col" className="p-3">
                Status
              </th>
              <th scope="col" className="p-3">
                Transition
              </th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4 text-center text-[#575050]">
                  No orders matched your filter.
                </td>
              </tr>
            ) : (
              orders.map((o) => (
                <tr key={o.OrderId} className="border-b border-[#F2E9DC]">
                  <td className="p-3 font-mono font-semibold text-[#651E35]">
                    {o.OrderNumber}
                    {o.PickupReference && (
                      <div className="text-[10px] text-[#292525]">Ref: {o.PickupReference}</div>
                    )}
                  </td>
                  <td className="p-3">{o.CustomerName}</td>
                  <td className="p-3">
                    {formatInr(parseInrToPaise(o.TotalAmount), "en")} / Paid{" "}
                    {formatInr(parseInrToPaise(o.PaidAmount), "en")} / Due{" "}
                    {formatInr(parseInrToPaise(o.RemainingBalance), "en")}
                  </td>
                  <td className="p-3 font-semibold">{o.Status}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Next status for ${o.OrderNumber}`}
                        value={statusUpdates[o.OrderId] ?? o.Status}
                        onChange={(e) =>
                          setStatusUpdates({ ...statusUpdates, [o.OrderId]: e.target.value })
                        }
                        className="h-11 border border-[#B89A62]/50 bg-white px-2"
                      >
                        {ORDER_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {canUpdateStatus && (
                        <button
                          type="button"
                          disabled={
                            !statusUpdates[o.OrderId] || statusUpdates[o.OrderId] === o.Status
                          }
                          onClick={() => {
                            const nextStatus = statusUpdates[o.OrderId];
                            if (!nextStatus) return;
                            if (nextStatus === "CANCELLED" || nextStatus === "REFUNDED") {
                              setPendingStatusConfirm({
                                orderId: o.OrderId,
                                orderNumber: o.OrderNumber,
                                toStatus: nextStatus,
                              });
                              return;
                            }
                            void handleOrderStatusSave(o.OrderId);
                          }}
                          className="min-h-11 bg-[#651E35] px-3 font-medium text-white disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Update
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="space-y-4 border border-[#B89A62]/35 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-xl font-medium text-[#651E35]">
            Production Workflow & Tailor Assignments
          </h2>
          <button
            type="button"
            onClick={() => void loadProduction()}
            className="min-h-10 border border-[#B89A62]/60 px-3 text-[11px] uppercase hover:bg-[#FAF7F0]"
          >
            Refresh Queue
          </button>
        </div>

        {canAssignProduction && (
          <form
            onSubmit={handleCreateAssignment}
            className="grid gap-3 border border-[#F2E9DC] bg-[#FAF7F0] p-4 sm:grid-cols-5"
          >
            <select
              aria-label="Order to assign"
              value={newOrderId}
              onChange={(e) => setNewOrderId(e.target.value)}
              className="h-11 border bg-white px-2"
              required
            >
              <option value="">Select Order...</option>
              {assignableOrders.map((o) => (
                <option key={o.OrderId} value={o.OrderId}>
                  {o.OrderNumber} · {o.CustomerName}
                </option>
              ))}
            </select>
            <select
              aria-label="Assign staff member"
              value={newStaffId}
              onChange={(e) => setNewStaffId(e.target.value)}
              className="h-11 border bg-white px-2"
              required
            >
              <option value="">Select Artisan / Staff...</option>
              {assignableStaff.map((s) => (
                <option key={s.StaffProfileId} value={s.StaffProfileId}>
                  {s.FullName} ({s.Department})
                </option>
              ))}
            </select>
            <select
              aria-label="Production stage"
              value={newStage}
              onChange={(e) => setNewStage(e.target.value as (typeof PRODUCTION_STAGES)[number])}
              className="h-11 border bg-white px-2"
            >
              {PRODUCTION_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Due date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
              className="h-11 border bg-white px-2"
            />
            <button
              type="submit"
              className="min-h-11 bg-[#651E35] px-4 font-medium text-white uppercase"
            >
              Assign Stage
            </button>
            <input
              aria-label="Production instructions or notes"
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="Atelier tailoring or embroidery instructions..."
              className="h-11 border bg-white px-3 sm:col-span-5"
            />
          </form>
        )}

        {loadingProd ? (
          <p className="text-[#575050]">Loading atelier production queue...</p>
        ) : assignments.length === 0 ? (
          <p className="text-[#575050]">No active production assignments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-[#B89A62]/30 bg-[#F2E9DC]/60 uppercase">
                <tr>
                  <th className="p-2.5">Order / Item</th>
                  <th className="p-2.5">Assigned To</th>
                  <th className="p-2.5">Stage</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Notes & Save</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((a) => {
                  const draft = assignmentDrafts[a.ProductionAssignmentId] ?? {
                    stage: a.Stage,
                    status: a.Status,
                    notes: a.Notes ?? "",
                  };
                  return (
                    <tr key={a.ProductionAssignmentId} className="border-b border-[#F2E9DC]">
                      <td className="p-2.5">
                        <p className="font-mono font-semibold text-[#651E35]">{a.OrderNumber}</p>
                        <p className="text-[#292525]/70">
                          {a.CustomerName}
                          {a.ItemTitle ? ` · ${a.ItemTitle}` : ""}
                        </p>
                        {a.DueDate && (
                          <p className="text-[11px] text-[#575050]">Due: {a.DueDate}</p>
                        )}
                      </td>
                      <td className="p-2.5">
                        <p className="font-medium">{a.AssignedStaffName}</p>
                        <p className="text-[11px] text-[#575050]">
                          {a.AssignedEmployeeCode} · {a.AssignedDepartment}
                        </p>
                      </td>
                      <td className="p-2.5">
                        <select
                          aria-label={`Stage for assignment ${a.ProductionAssignmentId}`}
                          value={draft.stage}
                          onChange={(e) =>
                            setAssignmentDrafts({
                              ...assignmentDrafts,
                              [a.ProductionAssignmentId]: { ...draft, stage: e.target.value },
                            })
                          }
                          className="h-10 border bg-white px-2"
                        >
                          {PRODUCTION_STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2.5">
                        <select
                          aria-label={`Status for assignment ${a.ProductionAssignmentId}`}
                          value={draft.status}
                          onChange={(e) =>
                            setAssignmentDrafts({
                              ...assignmentDrafts,
                              [a.ProductionAssignmentId]: { ...draft, status: e.target.value },
                            })
                          }
                          className="h-10 border bg-white px-2"
                        >
                          {ASSIGNMENT_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            aria-label={`Notes for assignment ${a.ProductionAssignmentId}`}
                            value={draft.notes}
                            onChange={(e) =>
                              setAssignmentDrafts({
                                ...assignmentDrafts,
                                [a.ProductionAssignmentId]: { ...draft, notes: e.target.value },
                              })
                            }
                            placeholder="Work log note"
                            className="h-10 min-w-[140px] flex-1 border px-2"
                          />
                          {canUpdateStatus && (
                            <button
                              type="button"
                              onClick={() => void handleSaveAssignment(a)}
                              className="min-h-10 bg-[#651E35] px-3 font-medium text-white"
                            >
                              Save
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingStatusConfirm)}
        title="Confirm Destructive Order Transition"
        description={
          pendingStatusConfirm
            ? `Are you sure you want to transition order ${pendingStatusConfirm.orderNumber} to ${pendingStatusConfirm.toStatus}? This releases reserved stock or initiates final closure.`
            : ""
        }
        confirmLabel={`Confirm ${pendingStatusConfirm?.toStatus ?? ""}`}
        danger
        onCancel={() => setPendingStatusConfirm(null)}
        onConfirm={() => {
          if (!pendingStatusConfirm) return;
          const orderId = pendingStatusConfirm.orderId;
          setPendingStatusConfirm(null);
          void handleOrderStatusSave(orderId);
        }}
      />
    </div>
  );
}
