/**
 * Anything the player can walk up to and press the interact key on —
 * resource nodes, the camp, and later NPCs/chests/doors/notes/crafting
 * stations. Kept independent of any concrete entity class so the
 * InteractionManager never needs to know what kind of object it's looking
 * at, just where it is and what it currently offers.
 */
export interface Interactable {
  /** World-space position of the interaction point (usually the object's ground/base position). */
  readonly worldX: number;
  readonly worldY: number;

  /** How close (world px) the player must be for this to become the active interaction target. */
  readonly interactionRadius: number;

  /**
   * Label to show in the "[E] <label>" prompt (e.g. "Gather", "Camp"), or
   * `null` if this object currently offers no interaction (e.g. a depleted
   * resource node waiting to respawn) — in that state it's skipped entirely
   * when picking the nearest target.
   */
  getPromptLabel(): string | null;

  /** Called once when the player presses the interact key while this is the active target. */
  interact(): void;
}
