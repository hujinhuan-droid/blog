import { defineConfig, sessionDrivers } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  output: "server",
  // 前台全部按需渲染，D1 为唯一数据源；不启用 Content Collections 文件源。
  adapter: cloudflare({ imageService: "passthrough" }),
  // 博客不使用会话，显式关闭适配器默认的 Cloudflare KV 绑定注入。
  session: { driver: sessionDrivers.memory() },
  srcDir: "./astro",
  // 静态资源继续由 wrangler assets 直出，Astro 只负责文档渲染。
  publicDir: "./public",
  outDir: "./dist",
  build: { assets: "_astro" },
});
