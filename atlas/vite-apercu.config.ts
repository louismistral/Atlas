// [Atlas] A0 : l'interface compilée vite, pour `atlas/apercu.sh`. Sans ce qui ne se voit pas à l'écran : licences,
// clés de traduction calculées d'avance (l'app les calcule elle-même, comme en dev), fichiers réduits et leurs plans.
import type { ConfigEnv, PluginOption, UserConfig } from "vite-plus";

import webConfig from "../apps/web/vite.config.ts";

const SKIPPED = /third-party-licenses|GT_PLUGIN/;
const kept = (plugin: PluginOption) =>
  !(plugin && "name" in plugin && typeof plugin.name === "string" && SKIPPED.test(plugin.name));

export default async (env: ConfigEnv): Promise<UserConfig> => {
  const config = await (webConfig as (env: ConfigEnv) => UserConfig | Promise<UserConfig>)(env);
  return {
    ...config,
    plugins: config.plugins?.filter(kept),
    build: { ...config.build, minify: false, sourcemap: false, reportCompressedSize: false },
  };
};
