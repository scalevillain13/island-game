import { Game } from "./core/Game";

async function bootstrap(): Promise<void> {
  const mountEl = document.getElementById("app");
  if (!mountEl) {
    throw new Error('Missing #app element in index.html');
  }

  const game = new Game();
  await game.init(mountEl);
}

bootstrap().catch((err) => {
  console.error("Failed to start game:", err);
});
