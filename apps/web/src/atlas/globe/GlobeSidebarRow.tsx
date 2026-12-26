// [Atlas] A36 : la ligne du globe dans la barre latérale, sous celle du graphe. Cachée en mode normal, comme les quotas.
import { useNavigate } from "@tanstack/react-router";
import { GlobeIcon } from "lucide-react";

import { SidebarMenuButton, useSidebarMobile } from "../../components/ui/sidebar";
import { useAtlasNormalMode } from "../modes/AtlasModes";
import { useRouteGlobe } from "./globeRoute";

export function GlobeSidebarRow() {
  const shown = useRouteGlobe();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  if (useAtlasNormalMode()) return null;
  return (
    <SidebarMenuButton
      data-atlas="A36"
      isActive={shown}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        if (!shown) void navigate({ to: "/globe" });
      }}
    >
      <GlobeIcon />
      <span>Globe</span>
    </SidebarMenuButton>
  );
}
