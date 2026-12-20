import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const AUTH_COOKIE_NAME = process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME || "sommeil_auth_token";
// Page de connexion centrale du CHU (aucune adresse de repli dans le code).
const AUTH_LOGIN_URL = process.env.NEXT_PUBLIC_LOGIN_URL || "";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const accessToken =
    request.nextUrl.searchParams.get("accessToken") ||
    request.nextUrl.searchParams.get("accesstoken");

  // Le portail SSO redirige le service avec le JWT dans l'URL. On le retire
  // immédiatement de l'URL et le conserve dans un cookie de ce domaine.
  if (accessToken) {
    const destination = request.nextUrl.clone();
    destination.searchParams.delete("accessToken");
    destination.searchParams.delete("accesstoken");
    const response = NextResponse.redirect(destination);
    response.cookies.set(AUTH_COOKIE_NAME, accessToken, {
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
      sameSite: "lax",
      // Cookie « Secure » seulement en HTTPS : au CHU (HTTP en réseau local) le
      // navigateur rejette un cookie Secure et la session ne tient jamais.
      secure: (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "")) === "https",
    });
    return response;
  }

  // Après le choix du service dans le portail SSO, la base URL du service
  // est appelée. La racine de cette application est son tableau de bord.
  // Aucun second saut n'est nécessaire : le jeton est déjà présent dans le
  // cookie posé juste au-dessus.

  if (pathname === "/login" || pathname === "/deconnexion") {
    return NextResponse.next();
  }

  const token =
    request.cookies.get(AUTH_COOKIE_NAME)?.value ||
    request.cookies.get("auth_token")?.value ||
    request.cookies.get("access_token")?.value;
  if (!token) {
    return NextResponse.redirect(new URL(AUTH_LOGIN_URL));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!notification\\.mp3|polices|_next|static|favicon.ico|robots.txt|api).*)"],
};
