
import type { CharacterRigState } from "../schema/directorProject";
import { PrimitiveMannequin } from "./PrimitiveMannequin";

import type { CharacterBodyType } from "./mannequin/bodyTypes";

interface CharacterModelProps {
  bodyType?: CharacterBodyType | undefined;
  color?: string | undefined;
  onLabelAnchorYChange?: ((anchorY: number) => void) | undefined;
  rigState?: CharacterRigState | undefined;
}

export function CharacterModel({ bodyType, color, rigState }: CharacterModelProps) {
  return <PrimitiveMannequin bodyType={bodyType} color={color} rigState={rigState} />;
}
