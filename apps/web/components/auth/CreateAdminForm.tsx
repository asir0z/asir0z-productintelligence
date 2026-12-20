"use client";

import { useActionState } from "react";
import { createAdminAction, type FormState } from "@/lib/auth/actions";

export function CreateAdminForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(createAdminAction, {});
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" autoComplete="off">
      <div>
        <label htmlFor="admin-email" className="block text-sm text-zinc-300">E-posta</label>
        <input id="admin-email" name="email" type="email" required maxLength={254} autoComplete="off"
          className="mt-2 w-full border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white outline-none focus:border-zinc-400" />
      </div>
      <div>
        <label htmlFor="admin-password" className="block text-sm text-zinc-300">Geçici parola (en az 12 karakter)</label>
        <input id="admin-password" name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password"
          className="mt-2 w-full border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white outline-none focus:border-zinc-400" />
      </div>
      <button type="submit" disabled={pending} className="bg-white px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-zinc-200 disabled:opacity-60">
        {pending ? "Ekleniyor…" : "ADMIN ekle"}
      </button>
      {state.error ? <p role="alert" className="text-sm text-red-300 sm:col-span-3">{state.error}</p> : null}
      {state.ok ? <p role="status" className="text-sm text-emerald-300 sm:col-span-3">{state.ok}</p> : null}
    </form>
  );
}
