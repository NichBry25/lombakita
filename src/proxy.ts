import { NextResponse, type NextRequest } from "next/server";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  hasRepeatedEnglishPrefix,
  isEnglishAddress,
  isPublicFamilyAddress,
  LANGUAGE_MARK_HEADER,
  toEnglishAddress,
  toPlainAddress,
} from "@/lib/language/english-address";
import {
  knownAppLanguageOf,
  LANGUAGE_COOKIE_NAME,
  languageCookieTextOf,
} from "@/lib/language/language-cookie";

export const config = {
  // A file extension is looked for from each dot only as far as the next one, so that the cost of
  // the pattern grows in a straight line with the length of the address. One closing dot may follow.
  matcher: ["/((?!api(?:/|$)|_next(?:/|$)|.*\\.[^/.]+\\.?$).*)"],
};

export function proxy(request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(LANGUAGE_MARK_HEADER);

  const response = isEnglishAddress(request.nextUrl.pathname)
    ? answerEnglishAddress(request, requestHeaders)
    : answerPlainAddress(request, requestHeaders);
  appendRenewedLanguageCookie(request, response);
  return response;
}

// Safari drops a cookie written by a script after 7 days, so the server writes the choice again.
// Only a whole page renews it, because a background request can end after the reader pressed the
// switch and would put the old choice back. A slow whole page in a second tab can do that too, and
// the site lives with that rare case.
function appendRenewedLanguageCookie(request: NextRequest, response: NextResponse): void {
  const chosenLanguage = cookieLanguageOf(request);
  if (chosenLanguage === undefined || !isWholePageGet(request)) return;

  response.headers.append("set-cookie", languageCookieTextOf(chosenLanguage));
}

function isWholePageGet(request: NextRequest): boolean {
  return request.method === "GET" && request.headers.get("sec-fetch-dest") === "document";
}

function answerEnglishAddress(request: NextRequest, requestHeaders: Headers): NextResponse {
  const plainPath = toPlainAddress(request.nextUrl.pathname);
  if (!isPublicFamilyAddress(plainPath)) {
    return redirectOrNull(request, plainPath) ?? passOn(requestHeaders);
  }

  const chosenLanguage = cookieLanguageOf(request);
  const redirect = chosenLanguage === "id" ? redirectOrNull(request, plainPath) : null;
  if (redirect) return redirect;

  // A repeated prefix would give the English page a second address.
  const shortenedRedirect = hasRepeatedEnglishPrefix(request.nextUrl.pathname)
    ? redirectOrNull(request, toEnglishAddress(plainPath))
    : null;
  if (shortenedRedirect) return shortenedRedirect;

  const response = showPlainPageInEnglish(request, requestHeaders, plainPath);
  // A POST from another site leaves the cookie out, so only a read request may set it.
  if (chosenLanguage === undefined && isReadRequest(request)) {
    response.headers.append("set-cookie", languageCookieTextOf("en"));
  }
  return response;
}

function answerPlainAddress(request: NextRequest, requestHeaders: Headers): NextResponse {
  const path = request.nextUrl.pathname;
  if (!isPublicFamilyAddress(path)) return passOn(requestHeaders);

  const choseEnglish = cookieLanguageOf(request) === "en";
  const redirect = choseEnglish ? redirectOrNull(request, toEnglishAddress(path)) : null;
  return redirect ?? passOnMarked(requestHeaders, "id");
}

// Undefined when the request brought no language cookie that names a known language.
function cookieLanguageOf(request: NextRequest): AppLanguage | undefined {
  return knownAppLanguageOf(request.cookies.get(LANGUAGE_COOKIE_NAME)?.value);
}

function isReadRequest(request: NextRequest): boolean {
  return request.method === "GET" || request.method === "HEAD";
}

// A temporary redirect to the path on the same site, or null when this request is not redirected.
function redirectOrNull(request: NextRequest, path: string): NextResponse | null {
  if (!isReadRequest(request)) return null;
  // The framework hands a target that starts with two slashes to the browser as another host.
  // The return address of sign-in relies on this check.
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
  return NextResponse.rewrite(target, { request: { headers: requestHeaders } });
}
