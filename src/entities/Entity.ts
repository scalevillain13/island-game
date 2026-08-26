import { Container } from "pixi.js";

/**
 * Base class for anything that lives in the world and needs a per-frame
 * update (player, later: NPCs, enemies, resource nodes with animations...).
 *
 * `view` is the container subclasses attach their sprite(s) to. Keeping it
 * as a Container (rather than requiring a single Sprite) lets subclasses
 * layer multiple visuals (e.g. shadow + body) without changing this base.
 */
export abstract class Entity {
  public readonly view = new Container();

  public get x(): number {
    return this.view.x;
  }
  public set x(value: number) {
    this.view.x = value;
  }

  public get y(): number {
    return this.view.y;
  }
  public set y(value: number) {
    this.view.y = value;
  }

  /** Called once per frame by Game's ticker. `deltaMS` is elapsed time since last frame. */
  public abstract update(deltaMS: number): void;

  /** Override to clean up listeners/resources when the entity is removed. */
  public destroy(): void {
    this.view.destroy({ children: true });
  }
}
