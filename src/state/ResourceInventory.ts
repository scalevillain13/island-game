export type ResourceType = "wood" | "stone" | "berries";

/**
 * Player's gathered-resource counters (Phase 2's "inventory" — deliberately
 * NOT a slot-based item inventory yet, just three numbers). Decoupled from
 * both the HUD (which only displays it) and ResourceNode/Camp (which only
 * add to or spend from it) via a tiny observer callback, so none of them
 * need a direct reference to each other.
 */
export class ResourceInventory {
  private counts: Record<ResourceType, number> = { wood: 0, stone: 0, berries: 0 };
  private readonly listeners: Array<() => void> = [];

  public get(type: ResourceType): number {
    return this.counts[type];
  }

  public add(type: ResourceType, amount: number): void {
    this.counts[type] += amount;
    this.notify();
  }

  public has(type: ResourceType, amount: number): boolean {
    return this.counts[type] >= amount;
  }

  /** Atomically checks + deducts a bundle of costs. Returns false (and changes nothing) if any single cost can't be met. */
  public spend(costs: Partial<Record<ResourceType, number>>): boolean {
    for (const [type, amount] of Object.entries(costs) as [ResourceType, number][]) {
      if (this.counts[type] < amount) return false;
    }
    for (const [type, amount] of Object.entries(costs) as [ResourceType, number][]) {
      this.counts[type] -= amount;
    }
    this.notify();
    return true;
  }

  /** Registers a callback fired after every add()/successful spend(). Used by the HUD to refresh its counters. */
  public onChange(callback: () => void): void {
    this.listeners.push(callback);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
