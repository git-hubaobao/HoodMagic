import { useState, type ReactNode } from "react";
import { ObjectTreePanel } from "../../editor/panels/ObjectTreePanel";
import { RightPanel } from "../../editor/panels/RightPanel";
import { useDirectorStore } from "../../editor/store/directorStore";

export function DirectorDeskShell({ children }: { children: ReactNode }) {
  const viewportPanelsCollapsed = useDirectorStore((state) => state.viewportPanelsCollapsed);

  const [side,open] = useState<'left'|'right'>()
  return (
    <div
      className={`director-shell director-shell-fullbleed${viewportPanelsCollapsed ? " is-sidebars-collapsed" : ""}`}
    >
      <div className="desk-drawers">
        <button type="button" aria-expanded={side==='left'} onClick={()=>open(side==='left'?undefined:'left')}>场景</button>
        <button type="button" aria-expanded={side==='right'} onClick={()=>open(side==='right'?undefined:'right')}>属性</button>
      </div>
      <section className="viewport-column"  aria-label="3D视口">
        {children}
      </section>
      <aside
        data-open={side==="left"} className="left-sidebar director-sidebar"
        aria-hidden={viewportPanelsCollapsed ? "true" : undefined}
        aria-label="场景"
      >
        <ObjectTreePanel />
      </aside>
      <aside
        data-open={side==="right"} className="right-sidebar director-sidebar"
        aria-hidden={viewportPanelsCollapsed ? "true" : undefined}
        aria-label="属性"
      >
        <RightPanel />
      </aside>
    </div>
  );
}
