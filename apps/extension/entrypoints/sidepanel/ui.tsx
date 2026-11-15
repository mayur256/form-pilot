import type { ReactNode } from "react";

export const inputCls = "w-full rounded border border-neutral-300 px-2 py-1";
export const btnCls = "rounded bg-neutral-900 px-3 py-1 text-white disabled:opacity-40";
export const btn2Cls = "rounded border border-neutral-300 px-3 py-1 disabled:opacity-40";

export function Field({
  label,
  children,
  id,
}: {
  label: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <label className="block space-y-1" htmlFor={id}>
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

export function Notice({ kind, children }: { kind: "error" | "ok"; children: ReactNode }) {
  const cls =
    kind === "error"
      ? "border-red-300 bg-red-50 text-red-800"
      : "border-green-300 bg-green-50 text-green-800";
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded border px-2 py-1 ${cls}`}>
      {children}
    </p>
  );
}
