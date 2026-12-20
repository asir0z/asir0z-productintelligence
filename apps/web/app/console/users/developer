import type { Metadata } from "next";
import { ConsoleHeader } from "@/components/auth/ConsoleHeader";
import { CreateAdminForm } from "@/components/auth/CreateAdminForm";
import { revokeSessionsAction, setUserActiveAction } from "@/lib/auth/actions";
import { OWNER_ONLY, requirePageUser } from "@/lib/auth/dal";
import { openAuthDb } from "@/lib/auth/db";
import { listUsers } from "@/lib/auth/users";

export const metadata: Metadata = { title: "Kullanıcılar — Lagrange", robots: { index: false } };

// OWNER only. The actions used here re-check the OWNER role themselves.
export default async function UsersPage() {
  const user = await requirePageUser(OWNER_ONLY, "/console/users");
  const users = listUsers(openAuthDb());
  return (
    <>
      <ConsoleHeader user={user} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Kullanıcılar</h1>
        <p className="mt-2 text-sm text-zinc-400">Açık kayıt yok. ADMIN hesaplarını yalnızca OWNER ekler; OWNER hesabı bootstrap betiğiyle oluşturulur.</p>

        <section className="mt-8 border border-zinc-800 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-zinc-400">ADMIN ekle</h2>
          <div className="mt-4"><CreateAdminForm /></div>
        </section>

        <section className="mt-8 overflow-x-auto border border-zinc-800">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="bg-zinc-900 text-zinc-400">
              <tr><th className="px-4 py-3 font-medium">E-posta</th><th className="px-4 py-3 font-medium">Rol</th><th className="px-4 py-3 font-medium">Durum</th><th className="px-4 py-3 font-medium">İşlemler</th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-t border-zinc-800">
                  <td className="px-4 py-3 text-zinc-100">{u.email}</td>
                  <td className="px-4 py-3 text-zinc-300">{u.role}</td>
                  <td className="px-4 py-3">{u.active === 1 ? <span className="text-emerald-300">Etkin</span> : <span className="text-zinc-500">Devre dışı</span>}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      {u.role !== "OWNER" ? (
                        <form action={setUserActiveAction}>
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="active" value={u.active === 1 ? "0" : "1"} />
                          <button type="submit" className="border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-400">
                            {u.active === 1 ? "Devre dışı bırak" : "Etkinleştir"}
                          </button>
                        </form>
                      ) : null}
                      <form action={revokeSessionsAction}>
                        <input type="hidden" name="userId" value={u.id} />
                        <button type="submit" className="border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-400">Oturumları kapat</button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
