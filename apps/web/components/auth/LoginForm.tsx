"use client";

import { useActionState } from "react";
import { loginAction, type FormState } from "@/lib/auth/actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, {});
  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-zinc-300">E-posta</label>
        <input
          id="email" name="email" type="email" autoComplete="username" required maxLength={254}
          className="mt-2 w-full border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white outline-none focus:border-zinc-400"
        />
      </div>
      <div>
        <label htmlFor="password" className="block text-sm font-medium text-zinc-300">Parola</label>
        <input
          id="password" name="password" type="password" autoComplete="current-password" required maxLength={256}
          className="mt-2 w-full border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white outline-none focus:border-zinc-400"
        />
      </div>
      {state.error ? (
        <p role="alert" className="border-l-4 border-red-600 bg-red-950/40 px-3 py-2 text-sm text-red-200">{state.error}</p>
      ) : null}
      <button
        type="submit" disabled={pending}
        className="w-full bg-white px-4 py-2.5 text-sm font-medium text-zinc-950 hover:bg-zinc-200 disabled:opacity-60"
      >
        {pending ? "Giriş yapılıyor…" : "Giriş yap"}
      </button>
    </form>
  );
}
