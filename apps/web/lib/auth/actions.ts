"use server";

// Server Actions for sign-in, sign-out and owner user management. Every
// action re-checks authorization itself; Next additionally rejects actions
// whose Origin does not match the host (built-in CSRF protection).
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionCookieName } from "./config.ts";
import { OWNER_ONLY, requireActionUser } from "./dal.ts";
import { openAuthDb } from "./db.ts";
import { attemptLogin } from "./login.ts";
import { clientIp, safeNextPath } from "./request.ts";
import { invalidateSession, invalidateUserSessions, sessionCookieOptions } from "./session.ts";
import { createUser, setUserActive, UserError } from "./users.ts";

export type FormState = { error?: string; ok?: string };

const GENERIC_LOGIN_ERROR = "E-posta veya parola hatalı.";
const LOCKED_LOGIN_ERROR = "Çok fazla başarısız deneme. Lütfen 15 dakika sonra tekrar deneyin.";

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const ip = clientIp(await headers());
  const result = await attemptLogin(openAuthDb(), {
    email: formData.get("email"),
    password: formData.get("password"),
    ip,
  });
  if (!result.ok) return { error: result.reason === "LOCKED" ? LOCKED_LOGIN_ERROR : GENERIC_LOGIN_ERROR };
  (await cookies()).set(sessionCookieName(), result.token, sessionCookieOptions(result.expiresAt));
  redirect(safeNextPath(formData.get("next")));
}

export async function logoutAction(): Promise<void> {
  const store = await cookies();
  const name = sessionCookieName();
  invalidateSession(openAuthDb(), store.get(name)?.value);
  // Same attributes as when set, so the browser replaces (expires) it.
  store.set(name, "", { ...sessionCookieOptions(0), maxAge: 0 });
  redirect("/login?cikis=1");
}

export async function createAdminAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireActionUser(OWNER_ONLY);
  try {
    const user = await createUser(openAuthDb(), {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      role: "ADMIN",
    });
    revalidatePath("/console/users");
    return { ok: `${user.email} ADMIN olarak eklendi.` };
  } catch (err) {
    if (err instanceof UserError) return { error: err.message };
    return { error: "Hesap oluşturulamadı." };
  }
}

export async function setUserActiveAction(formData: FormData): Promise<void> {
  await requireActionUser(OWNER_ONLY);
  const userId = String(formData.get("userId") ?? "");
  const active = formData.get("active") === "1";
  try {
    setUserActive(openAuthDb(), userId, active);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
  }
  revalidatePath("/console/users");
}

export async function revokeSessionsAction(formData: FormData): Promise<void> {
  await requireActionUser(OWNER_ONLY);
  invalidateUserSessions(openAuthDb(), String(formData.get("userId") ?? ""));
  revalidatePath("/console/users");
}
