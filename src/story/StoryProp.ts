import { Container } from "pixi.js";
import { Interactable } from "../world/Interactable";

/**
 * Generic E-only story object. Hidden when `enabled` is false so it never
 * steals the interaction prompt from trees/camp.
 */
export class StoryProp implements Interactable {
  public readonly view = new Container();
  public interactionRadius: number;
  private prompt: string;
  private enabled = true;
  private promptOn = true;
  private readonly onUse: () => void;

  constructor(
    worldX: number,
    worldY: number,
    prompt: string,
    onUse: () => void,
    radius = 20,
  ) {
    this.view.x = worldX;
    this.view.y = worldY;
    this.view.zIndex = worldY;
    this.prompt = prompt;
    this.onUse = onUse;
    this.interactionRadius = radius;
  }

  public get worldX(): number {
    return this.view.x;
  }
  public get worldY(): number {
    return this.view.y;
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
  }

  public setVisible(on: boolean): void {
    this.view.visible = on;
  }

  public setDimmed(on: boolean): void {
    this.view.alpha = on ? 0.5 : 1;
  }

  public setPromptEnabled(on: boolean): void {
    this.promptOn = on;
  }

  public getPromptLabel(): string | null {
    if (!this.enabled || !this.view.visible || !this.promptOn) return null;
    return this.prompt;
  }

  public interact(): void {
    if (!this.enabled) return;
    this.onUse();
  }
}
