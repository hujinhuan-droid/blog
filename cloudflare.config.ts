import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "ai-agent-blog",
		compatibilityDate: "2024-09-23",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "src/worker.ts",
		assets: {
			htmlHandling: "none",
			notFoundHandling: "single-page-application",
			runWorkerFirst: true,
		},
		env: {
			APP_URL: bindings.text("https://hujinhuan.cc.cd"),
			DB: bindings.d1({
				name: "ai-agent-blog",
				id: "52993bdf-7465-41ae-9522-67da70599d75",
			}),
			BUCKET: bindings.r2({
				name: "ai-agent-blog-images",
			}),
			VECTORIZE: bindings.vectorize({
				name: "blog-embeddings",
			}),
			AI: bindings.ai({}),
			ASSETS: bindings.assets(),
		},
	},
});
