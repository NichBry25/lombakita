import { NextResponse, type NextRequest } from "next/server";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  isEnglishAddress,
  isPublicFamilyAddress,
  LANGUAGE_MARK_HEADER,
  toEnglishAddress,
  toPlainAddress,
} from "@/lib/language/english-address";
import { areEnglishAddressesOpen } from "@/lib/language/english-address-gate";
import {
  appLanguageOf,
  LANGUAGE_COOKIE_NAME,
  languageCookieTextOf,
} from "@/lib/language/language-cookie";

export const config = {
  matcher: ["/((?!api(?:/|$)|_next(?:/|$)|.*\\.[^/]+$).*)"],
};

export function proxy(request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(LANGUAGE_MARK_HEADER);

  if (!areEnglishAddressesOpen()) return answerWhileEnglishIsClosed(request, requestHeaders);
  if (isEnglishAddress(request.nextUrl.pathname)) {
    return answerEnglishAddress(request, requestHeaders);
  }
  return answerPlainAddress(request, requestHeaders);
}

function answerWhileEnglishIsClosed(request: NextRequest, requestHeaders: Headers): NextResponse {
  const path = request.nextUrl.pathname;
  if (!isEnglishAddress(path)) return passOn(requestHeaders);

  return redirectOrNull(request, toPlainAddress(path)) ?? passOn(requestHeaders);
}

function answerEnglishAddress(request: NextRequest, requestHeaders: Headers): NextResponse {
  const plainPath = toPlainAddress(request.nextUrl.pathname);
  if (!isPublicFamilyAddress(plainPath)) {
    return redirectOrNull(request, plainPath) ?? passOn(requestHeaders);
  }

  const choseIndonesian = cookieLanguageOf(request) === "id";
  const redirect = choseIndonesian ? redirectOrNull(request, plainPath) : null;
  return redirect ?? showPlainPageInEnglish(request, requestHeaders, plainPath);
}

function answerPlainAddress(request: NextRequest, requestHeaders: Headers): NextResponse {
  const path = request.nextUrl.pathname;
  if (!isPublicFamilyAddress(path)) return passOn(requestHeaders);

  const choseEnglish = cookieLanguageOf(request) === "en";
  const redirect = choseEnglish ? redirectOrNull(request, toEnglishAddress(path)) : null;
  return redirect ?? passOnMarked(requestHeaders, "id");
}

// Undefined when the request brought no language cookie.
function cookieLanguageOf(request: NextRequest): AppLanguage | undefined {
  const languageCookie = request.cookies.get(LANGUAGE_COOKIE_NAME);
  return languageCookie ? appLanguageOf(languageCookie.value) : undefined;
}

// A temporary redirect to the path on the same site, or null when this request is not redirected.
function redirectOrNull(request: NextRequest, path: string): NextResponse | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  // The framework hands a target that starts with two slashes to the browser as another host.
  if (path.startsWith("//")) return null;

  const target = new URL(request.url);
  target.pathname = path;
  return NextResponse.redirect(target, 307);
}

function passOn(requestHeaders: Headers): NextResponse {
  return NextResponse.next({ request: { headers: requestHeaders } });
}

function passOnMarked(requestHeaders: Headers, language: AppLanguage): NextResponse {
  requestHeaders.set(LANGUAGE_MARK_HEADER, language);
  return passOn(requestHeaders);
}

function showPlainPageInEnglish(
  request: NextRequest,
  requestHeaders: Headers,
  plainPath: string,
): NextResponse {
  requestHeaders.set(LANGUAGE_MARK_HEADER, "en");
  const target = new URL(request.url);
  target.pathname = plainPath;
  const response = NextResponse.rewrite(target, { request: { headers: requestHeaders } });

  if (cookieLanguageOf(request) === undefined) {
    response.headers.append("set-cookie", languageCookieTextOf("en"));
  }
  return response;
}
