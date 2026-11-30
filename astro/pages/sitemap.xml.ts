import type { APIRoute } from "astro";
import { env } from "../lib/data";
import { handleSitemap } from "../lib/seo";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => handleSitemap(env.DB, request, env.APP_URL);
