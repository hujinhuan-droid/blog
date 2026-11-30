import type { APIRoute } from "astro";
import { env } from "../lib/data";
import { robotsTxt } from "../lib/seo";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => robotsTxt(env.DB, request, env.APP_URL);
