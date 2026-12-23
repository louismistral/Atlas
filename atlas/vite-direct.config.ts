// [Atlas] A0 : « mode rapide », voir ATLAS.md. La fenêtre se recharge quand on le demande, jamais à chaud :
// `ChatView` et `ui/sidebar` s'importent en boucle dans T3, et un remplacement à chaud y casse la barre latérale.
import type { ConfigEnv, UserConfig } from "vite-plus";

import webConfig from "../apps/web/vite.config.ts";

export default async (env: ConfigEnv): Promise<UserConfig> => {
  const config = await (webConfig as (env: ConfigEnv) => UserConfig | Promise<UserConfig>)(env);
  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      { name: "atlas-direct", hotUpdate: { order: "post", handler: () => [] } },
    ],
  };
};
