import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Sign-in gate for the /lms/* tree, adapted from the LMS's own src/proxy.ts. Next.js only
// allows one proxy.ts for the whole app, so this lives here rather than as a second file -
// it only takes effect on /lms/* paths; every existing CRM path's behavior is unchanged.
const LMS_PUBLIC_PAGES = new Set(["/lms/login", "/lms/forgot-password", "/lms/suspended"]);
const LMS_PUBLIC_PREFIXES = ["/lms/auth/", "/lms/w/", "/api/lms/", "/lms/reset-password"];
const LMS_AUTH_PAGES = new Set(["/lms/login", "/lms/forgot-password"]);

function isLmsPublicPath(pathname: string): boolean {
    return LMS_PUBLIC_PAGES.has(pathname) || LMS_PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

export async function proxy(request: NextRequest) {
    let response = NextResponse.next({ request });

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll();
                },

                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => {
                        request.cookies.set(name, value);
                    });

                    response = NextResponse.next({ request });

                    cookiesToSet.forEach(({ name, value, options }) => {
                        response.cookies.set(name, value, options);
                    });
                },
            },
        },
    );

    // Verifies and refreshes the session when needed.
    const { data } = await supabase.auth.getClaims();

    const { pathname } = request.nextUrl;
    if (pathname.startsWith("/lms")) {
        const signedIn = typeof data?.claims?.sub === "string";
        const publicPath = isLmsPublicPath(pathname);

        if (!publicPath && !signedIn) {
            const login = request.nextUrl.clone();
            login.pathname = "/lms/login";
            login.search =
                pathname === "/lms" || pathname === "/lms/dashboard"
                    ? ""
                    : `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
            return NextResponse.redirect(login);
        }
        if (signedIn && LMS_AUTH_PAGES.has(pathname)) {
            const home = request.nextUrl.clone();
            home.pathname = "/lms/dashboard";
            home.search = "";
            const redirect = NextResponse.redirect(home);
            for (const c of response.cookies.getAll()) redirect.cookies.set(c);
            return redirect;
        }
    }

    return response;
}

export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};