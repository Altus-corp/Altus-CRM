/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  logging: { incomingRequests: false },
  serverExternalPackages: ["@electric-sql/pglite", "drizzle-orm", "pg", "nodemailer", "imapflow"],
  experimental: { cpus: 2 },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        // Only Altus CRM (Marketing KPI) may show this app inside a frame. Set MM_FRAME_ANCESTORS to change the list.
        { key: "Content-Security-Policy", value: `frame-ancestors ${process.env.MM_FRAME_ANCESTORS || "'self' https://crm.altuscorp.in https://altuscrm.vercel.app https://*-altus-corp1.vercel.app"}` },
      ],
    }];
  },
};
export default config;
