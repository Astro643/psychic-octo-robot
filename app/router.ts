import { createRouter, type RouterContext } from "remix/router"
import { render } from "remix/middleware/render"
import { staticFiles } from "remix/middleware/static"

import controller from "./actions/controller.tsx"
import { assets, isProduction } from "./assets.ts"
import { routes } from "./routes.ts"
import { isCrossSiteWrite } from "./lib/net.ts"

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  // Directives that cannot break the site: no framing, no <base> or form hijacking, no plugins.
  "content-security-policy": "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  ...(isProduction ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {}),
}

export const router = createRouter({
  middleware: [
    async (context, next) => {
      const { pathname } = new URL(context.request.url)
      const res = isCrossSiteWrite(context.request, pathname)
        ? Response.json({ detail: "Cross-site request blocked." }, { status: 403 })
        : await next()

      for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.headers.set(name, value)

      // API responses set their own caching; fingerprinted assets never change; HTML always revalidates.
      if (!pathname.startsWith("/api/")) {
        // Only production URLs are fingerprinted; in development the same URL must be able to change.
        const immutable = isProduction && res.ok && pathname.startsWith("/assets/")
        res.headers.set("cache-control", immutable ? "public, max-age=31536000, s-maxage=31536000, immutable" : "no-cache")
      }
      return res
    },
    staticFiles("./public", { index: false }),
    render({ assets }),
  ],
})

export type AppContext = RouterContext<typeof router>

declare module "remix" {
  interface RouterTypes {
    context: AppContext
  }
}

router.map(routes, controller)
