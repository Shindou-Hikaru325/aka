import Matter from 'matter-js';

export function initPhysics(width: number, height: number) {
  const engine = Matter.Engine.create();
  engine.world.gravity.y = 2.5; // Make them fall much faster
  const world = engine.world;

  // Add walls (only left and right, no bottom so they can fall off screen)
  const wallOptions = { isStatic: true, render: { visible: false } };
  Matter.World.add(world, [
    Matter.Bodies.rectangle(-50, height / 2, 100, height * 2, wallOptions), // Left
    Matter.Bodies.rectangle(width + 50, height / 2, 100, height * 2, wallOptions), // Right
  ]);

  return { engine, world };
}

export const EMOJIS = ['😀', '😂', '🥰', '😎', '🤔', '🥳', '😭', '😡', '👻', '👽', '🤖', '💩'];

export function createEmoji(x: number, y: number, radius: number = 20) {
  const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  // Use a rectangle (square) so they stack perfectly and don't roll down slopes
  const size = radius * 1.6;
  const body = Matter.Bodies.rectangle(x, y, size, size, {
    restitution: 0, // No bounce, stick like mud
    friction: 1.0,    // Max dynamic friction
    frictionStatic: 1000, // Extreme static friction to stick to sloped shoulders
    frictionAir: 0.005, // Slight air resistance
    density: 0.01, // Heavier
    chamfer: { radius: 4 } // Slightly rounded corners
  });
  (body as any).emoji = emoji; // Store emoji character in body
  (body as any).radius = radius;
  return body;
}
