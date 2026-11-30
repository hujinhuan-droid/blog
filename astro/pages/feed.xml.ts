import type { APIRoute } from "astro";
import { env } from "../lib/data";
import { handleFeed } from "../lib/seo";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => handleFeed(env.DB, request, env.APP_URL);
