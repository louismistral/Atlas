// [Atlas] A35 : la ligne du graphe dans la barre latérale ; elle l'ouvre dans la zone active, comme une session.
import { useNavigate } from "@tanstack/react-router";
import { WaypointsIcon } from "lucide-react";

import { SidebarMenuButton, useSidebarMobile } from "../../components/ui/sidebar";
import { useRouteGraph } from "./graphRoute";
import { useFolderToOpen } from "./graphStore";

export function GraphSidebarRow() {
  const shown = useRouteGraph() !== null;
  const folder = useFolderToOpen();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (
    <SidebarMenuButton
      data-atlas="A35"
      isActive={shown}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        if (!shown) void navigate({ to: "/graph", search: { folder } });
      }}
    >
      <WaypointsIcon />
      <span>Graph</span>
    </SidebarMenuButton>
  );
}
