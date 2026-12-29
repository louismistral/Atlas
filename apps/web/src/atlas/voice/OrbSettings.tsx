// [Atlas] A39 : le style de l'orbe, dans Réglages › Voice.
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { cn } from "../../lib/utils";
import { ORB_LOOKS } from "./orb/looks";
import { useOrbLook, VoiceOrb } from "./orb/VoiceOrb";

export function AtlasOrbSettings() {
  const [chosen, choose] = useOrbLook();
  return (
    <SettingsSection title="Voice orb" data-atlas="A39">
      <SettingsRow
        title="Look"
        description="The orb that moves with your voice and with Claude's."
        control={
          <div role="radiogroup" aria-label="Voice orb look" className="flex gap-2">
            {ORB_LOOKS.map(({ id, name }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === chosen}
                onClick={() => choose(id)}
                className={cn(
                  "flex w-24 flex-col items-center gap-1.5 rounded-xl p-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  id === chosen
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50",
                )}
              >
                <VoiceOrb look={id} state="think" className="size-16" />
                {name}
              </button>
            ))}
          </div>
        }
      />
    </SettingsSection>
  );
}
